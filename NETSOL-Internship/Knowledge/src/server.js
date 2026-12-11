const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const { getDb } = require('./db/database');
const { seedDatabase } = require('./db/seed');
const { getPersona, listPersonas, canAccessResource } = require('./security/rbac');
const { runIngestionPipeline } = require('./pipeline/ingestion');
const { MCP_CATALOG, invokeMcpTool } = require('./mcp/servers');
const { runAgentQuery, SPECIALIZED_AGENTS } = require('./agents/orchestrator');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function buildPlatformState(db, personaId) {
  const persona = getPersona(personaId);
  const sources = db.prepare('SELECT id, title, source_type, format, owner, department, sensitivity, allowed_roles, integration_method, checksum, updated_at FROM sources ORDER BY created_at DESC').all();
  const ontologyTypes = db.prepare('SELECT * FROM ontology_types').all();
  const ontologyRules = db.prepare('SELECT * FROM ontology_rules').all();
  const allEntities = db.prepare('SELECT * FROM kg_entities').all();
  const allEdges = db.prepare(`
    SELECT e.*, f.name AS from_name, f.entity_type AS from_type,
           t.name AS to_name, t.entity_type AS to_type
    FROM kg_edges e
    JOIN kg_entities f ON f.id = e.from_entity_id
    JOIN kg_entities t ON t.id = e.to_entity_id
  `).all();
  const wikiPages = db.prepare('SELECT * FROM llm_wiki_pages').all();
  const contextSignals = db.prepare('SELECT * FROM context_signals ORDER BY id DESC LIMIT 15').all();
  const trustProvenance = db.prepare('SELECT * FROM trust_provenance ORDER BY verified_at DESC').all();
  const cacheStats = db.prepare('SELECT COUNT(*) AS entries, COALESCE(SUM(hit_count), 0) AS total_hits FROM semantic_cache').get();
  const chunkCount = db.prepare('SELECT COUNT(*) AS cnt FROM chunks').get().cnt;

  const auditLogs = persona.canViewAuditLogs
    ? db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 30').all()
    : db.prepare('SELECT * FROM audit_logs WHERE persona_id = ? ORDER BY id DESC LIMIT 20').all(persona.id);

  // Annotate visibility per current persona so the UI can visually highlight governed vs locked data
  const annotatedSources = sources.map((s) => ({
    ...s,
    access: canAccessResource(persona, s)
  }));

  const visibleEntities = allEntities.filter((e) => canAccessResource(persona, e).allowed);
  const visibleEntityIds = new Set(visibleEntities.map((e) => e.id));
  const visibleEdges = allEdges.filter(
    (e) => canAccessResource(persona, e).allowed && visibleEntityIds.has(e.from_entity_id) && visibleEntityIds.has(e.to_entity_id)
  );

  return {
    currentPersona: persona,
    personas: listPersonas(),
    agents: Object.values(SPECIALIZED_AGENTS),
    mcpCatalog: MCP_CATALOG,
    stats: {
      sourcesCount: sources.length,
      accessibleSourcesCount: annotatedSources.filter((s) => s.access.allowed).length,
      chunksCount: chunkCount,
      entitiesCount: visibleEntities.length,
      edgesCount: visibleEdges.length,
      wikiCount: wikiPages.filter((w) => canAccessResource(persona, w).allowed).length,
      cacheEntries: cacheStats.entries,
      cacheHits: cacheStats.total_hits
    },
    sources: annotatedSources,
    ontology: { types: ontologyTypes, rules: ontologyRules },
    knowledgeGraph: { entities: visibleEntities, edges: visibleEdges },
    llmWiki: wikiPages.filter((w) => canAccessResource(persona, w).allowed).map((w) => ({
      ...w,
      source_doc_ids: JSON.parse(w.source_doc_ids_json)
    })),
    contextGraph: contextSignals,
    trustGraph: trustProvenance
      .filter((t) => {
        const doc = sources.find((s) => s.id === t.source_doc_id);
        return !doc || canAccessResource(persona, doc).allowed;
      })
      .map((t) => ({ ...t, prov_chain: JSON.parse(t.prov_chain_json) })),
    auditLogs
  };
}

function createAppServer(dbOverride = null) {
  const db = dbOverride || getDb();
  seedDatabase(db);

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, service: 'KnowledgeOS Demo', timestamp: new Date().toISOString() });
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        const personaId = reqUrl.searchParams.get('personaId') || 'emp_eng';
        return sendJson(res, 200, buildPlatformState(db, personaId));
      }

      if (req.method === 'POST' && pathname === '/api/query') {
        const body = await readJsonBody(req);
        const persona = getPersona(body.personaId || 'emp_eng');
        const result = runAgentQuery(db, persona, {
          query: body.query,
          useCache: body.useCache !== false
        });
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/ingest') {
        const body = await readJsonBody(req);
        const persona = getPersona(body.personaId || 'hr_mgr');
        if (!persona.canIngestDocs && persona.role !== 'Super Admin') {
          db.prepare(`
            INSERT INTO audit_logs (timestamp, persona_id, persona_role, department, action, mcp_server, tool_name, target_resource, decision, reason)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            new Date().toISOString(), persona.id, persona.role, persona.department,
            'INGEST_DOCUMENT', 'pipeline', 'runIngestionPipeline', body.title || 'upload',
            'DENIED', `${persona.role} does not have Knowledge Manager upload privileges`
          );
          return sendJson(res, 403, {
            error: `Permission Denied: ${persona.role} cannot ingest knowledge sources. Switch to HR Manager, Finance Analyst, IT Support, or Super Admin.`
          });
        }
        const trace = runIngestionPipeline(db, {
          ...body,
          owner: body.owner || persona.name
        });
        db.prepare(`
          INSERT INTO audit_logs (timestamp, persona_id, persona_role, department, action, mcp_server, tool_name, target_resource, decision, reason)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          new Date().toISOString(), persona.id, persona.role, persona.department,
          'INGEST_DOCUMENT', 'pipeline', 'runIngestionPipeline', trace.title,
          'ALLOWED', `14-stage pipeline completed (${trace.chunksCreated || 0} chunks, deduplicated=${trace.deduplicated})`
        );
        return sendJson(res, 200, trace);
      }

      if (req.method === 'POST' && pathname === '/api/mcp/call') {
        const body = await readJsonBody(req);
        const persona = getPersona(body.personaId || 'emp_eng');
        const rpcResponse = invokeMcpTool(db, persona, {
          server: body.server,
          tool: body.tool,
          args: body.args || {}
        });
        return sendJson(res, 200, rpcResponse);
      }

      if (req.method === 'POST' && pathname === '/api/reset') {
        seedDatabase(db, { force: true });
        return sendJson(res, 200, { ok: true, message: 'Database reset to clean seeded enterprise state.' });
      }

      // Serve Static Frontend
      if (req.method === 'GET') {
        let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const safePath = path.normalize(path.join(PUBLIC_DIR, relPath));
        if (!safePath.startsWith(PUBLIC_DIR)) {
          res.writeHead(403);
          return res.end('Forbidden');
        }
        if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
          const ext = path.extname(safePath);
          res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
          return fs.createReadStream(safePath).pipe(res);
        }
      }

      res.writeHead(404);
      res.end('Not Found');
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
  });

  return server;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT || 3456);
  const server = createAppServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`KnowledgeOS Enterprise Demo running at http://127.0.0.1:${PORT}`);
  });
}

module.exports = {
  createAppServer,
  buildPlatformState
};
