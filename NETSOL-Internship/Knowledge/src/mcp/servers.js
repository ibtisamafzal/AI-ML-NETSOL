const { canAccessResource, maskPII } = require('../security/rbac');
const { embedText, cosineSimilarity, bm25Score, tokenize } = require('../utils/vectors');

const MCP_CATALOG = [
  {
    id: 'knowledge-mcp',
    name: 'Knowledge MCP',
    stage: 'MVP + V2',
    description: 'Searches permission-filtered Vector DB chunks, retrieves full documents, and reads LLM Wiki curated pages.',
    tools: [
      {
        name: 'search_knowledge',
        description: 'Hybrid (Vector + BM25) search across document chunks with pre-retrieval RBAC/ABAC filtering.',
        inputSchema: { query: 'string', department: 'string (optional)', topK: 'number (default 4)' }
      },
      {
        name: 'get_document',
        description: 'Fetches a full source document if the caller passes document-level permission checks.',
        inputSchema: { sourceId: 'string' }
      },
      {
        name: 'read_llm_wiki',
        description: 'Retrieves pre-synthesized LLM Wiki pages for rapid, low-token retrieval.',
        inputSchema: { query: 'string' }
      }
    ]
  },
  {
    id: 'graph-mcp',
    name: 'Graph MCP',
    stage: 'V2 + V3',
    description: 'Queries Ontology definitions, traverses multi-hop Knowledge Graph triplets, Context signals, and Trust Graph PROV-O lineage.',
    tools: [
      {
        name: 'get_ontology_definition',
        description: 'Returns entity types and valid relationship rules from the Ontology Graph.',
        inputSchema: { entityType: 'string (optional)' }
      },
      {
        name: 'search_entities',
        description: 'Finds canonical Knowledge Graph entities matching a name or type (permission-filtered).',
        inputSchema: { query: 'string' }
      },
      {
        name: 'query_knowledge_graph',
        description: 'Traverses 1-2 hop relationships around matching entities, enriched with Context & Trust Graph metadata.',
        inputSchema: { entityName: 'string' }
      },
      {
        name: 'get_trust_provenance',
        description: 'Fetches W3C PROV-O lineage, freshness score, and approver chain for a source document.',
        inputSchema: { sourceId: 'string' }
      }
    ]
  },
  {
    id: 'database-mcp',
    name: 'Database MCP',
    stage: 'MVP',
    description: 'Executes row-level-security-enforced queries on structured enterprise SQL tables (HR, Finance, IT, Ops).',
    tools: [
      {
        name: 'retrieve_department_context',
        description: 'Queries structured SQL records (hr_employees, finance_budgets, it_incidents, ops_vendors) filtered by caller permissions.',
        inputSchema: { domain: 'hr | finance | it | ops', filter: 'string (optional)' }
      }
    ]
  },
  {
    id: 'workflow-mcp',
    name: 'Workflow MCP',
    stage: 'Future / V3',
    description: 'Executes permission-checked enterprise actions (e.g., vendor renewal hold, PTO request, access escalation).',
    tools: [
      {
        name: 'execute_governed_action',
        description: 'Performs a policy-checked action and records a Trust/Context signal plus audit log.',
        inputSchema: { actionType: 'string', targetId: 'string', note: 'string' }
      }
    ]
  }
];

function logAudit(db, persona, { action, mcpServer, toolName, targetResource, decision, reason }) {
  db.prepare(`
    INSERT INTO audit_logs (timestamp, persona_id, persona_role, department, action, mcp_server, tool_name, target_resource, decision, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    new Date().toISOString(),
    persona.id,
    persona.role,
    persona.department,
    action,
    mcpServer,
    toolName,
    targetResource || '-',
    decision,
    reason
  );
}

function invokeMcpTool(db, persona, { server, tool, args = {} }) {
  const startedAt = Date.now();
  const rpcId = `rpc_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

  const respond = (authorized, result, blockedRecords = [], reason = 'OK') => ({
    jsonrpc: '2.0',
    id: rpcId,
    server,
    tool,
    identity: {
      id: persona.id,
      name: persona.name,
      role: persona.role,
      department: persona.department
    },
    authorized,
    reason,
    blockedCount: blockedRecords.length,
    blockedRecords,
    latencyMs: Date.now() - startedAt,
    result
  });

  // --- KNOWLEDGE MCP ---
  if (server === 'knowledge-mcp' && tool === 'search_knowledge') {
    const query = String(args.query || '');
    const deptFilter = args.department ? String(args.department).toLowerCase() : null;
    const topK = Number(args.topK || 4);
    const qVec = embedText(query);
    const qTokens = tokenize(query);

    const rows = db.prepare(`
      SELECT c.*, s.title AS source_title, s.owner, s.source_type, s.updated_at
      FROM chunks c
      JOIN sources s ON s.id = c.source_id
    `).all();

    const allowedHits = [];
    const blockedRecords = [];

    for (const row of rows) {
      if (deptFilter && row.department.toLowerCase() !== deptFilter) continue;
      const access = canAccessResource(persona, row);
      if (!access.allowed) {
        blockedRecords.push({
          source_id: row.source_id,
          title: row.source_title,
          department: row.department,
          sensitivity: row.sensitivity,
          reason: access.reason
        });
        continue;
      }
      const vec = JSON.parse(row.embedding_json);
      const semantic = cosineSimilarity(qVec, vec);
      const lexical = bm25Score(qTokens, `${row.source_title} ${row.section_title} ${row.content}`);
      const hybridScore = Number((0.62 * semantic + 0.38 * lexical).toFixed(4));
      allowedHits.push({
        chunk_id: row.id,
        source_id: row.source_id,
        source_title: row.source_title,
        section_title: row.section_title,
        department: row.department,
        sensitivity: row.sensitivity,
        content: maskPII(row.content, persona),
        token_count: row.token_count,
        semantic_score: Number(semantic.toFixed(4)),
        lexical_score: Number(lexical.toFixed(4)),
        hybrid_score: hybridScore
      });
    }

    allowedHits.sort((a, b) => b.hybrid_score - a.hybrid_score);
    const topResults = allowedHits.slice(0, topK);

    logAudit(db, persona, {
      action: 'MCP_TOOL_CALL',
      mcpServer: server,
      toolName: tool,
      targetResource: `query="${query.slice(0, 60)}"`,
      decision: 'ALLOWED',
      reason: `Returned ${topResults.length} authorized chunks (${blockedRecords.length} blocked by ACL)`
    });

    return respond(true, { hits: topResults, totalAuthorizedMatches: allowedHits.length }, blockedRecords);
  }

  if (server === 'knowledge-mcp' && tool === 'get_document') {
    const doc = db.prepare('SELECT * FROM sources WHERE id = ?').get(String(args.sourceId || ''));
    if (!doc) {
      return respond(true, { error: 'Document not found' }, [], 'Not found');
    }
    const access = canAccessResource(persona, doc);
    if (!access.allowed) {
      logAudit(db, persona, {
        action: 'MCP_TOOL_CALL',
        mcpServer: server,
        toolName: tool,
        targetResource: doc.title,
        decision: 'DENIED',
        reason: access.reason
      });
      return respond(false, { error: 'Access Denied by Document-Level ACL', reason: access.reason }, [{
        source_id: doc.id,
        title: doc.title,
        department: doc.department,
        sensitivity: doc.sensitivity,
        reason: access.reason
      }], access.reason);
    }
    logAudit(db, persona, {
      action: 'MCP_TOOL_CALL',
      mcpServer: server,
      toolName: tool,
      targetResource: doc.title,
      decision: 'ALLOWED',
      reason: access.reason
    });
    return respond(true, {
      id: doc.id,
      title: doc.title,
      department: doc.department,
      sensitivity: doc.sensitivity,
      owner: doc.owner,
      content: maskPII(doc.raw_content, persona)
    });
  }

  if (server === 'knowledge-mcp' && tool === 'read_llm_wiki') {
    const query = String(args.query || '');
    const qVec = embedText(query);
    const qTokens = tokenize(query);
    const pages = db.prepare('SELECT * FROM llm_wiki_pages').all();
    const matches = [];
    const blocked = [];

    for (const p of pages) {
      const access = canAccessResource(persona, p);
      if (!access.allowed) {
        blocked.push({ id: p.id, title: p.title, reason: access.reason });
        continue;
      }
      const sim = cosineSimilarity(qVec, embedText(`${p.title} ${p.summary_md}`));
      const lex = bm25Score(qTokens, `${p.title} ${p.summary_md}`);
      const score = Number((0.55 * sim + 0.45 * lex).toFixed(4));
      matches.push({
        id: p.id,
        title: p.title,
        department: p.department,
        summary_md: p.summary_md,
        source_doc_ids: JSON.parse(p.source_doc_ids_json),
        token_count: p.token_count,
        raw_source_tokens: p.raw_source_tokens,
        token_savings_pct: Math.round((1 - p.token_count / Math.max(1, p.raw_source_tokens)) * 100),
        score
      });
    }
    matches.sort((a, b) => b.score - a.score);
    logAudit(db, persona, {
      action: 'MCP_TOOL_CALL',
      mcpServer: server,
      toolName: tool,
      targetResource: `wiki="${query.slice(0, 50)}"`,
      decision: 'ALLOWED',
      reason: `Matched ${matches.length} LLM Wiki pages`
    });
    return respond(true, { pages: matches }, blocked);
  }

  // --- GRAPH MCP ---
  if (server === 'graph-mcp' && tool === 'get_ontology_definition') {
    const types = db.prepare('SELECT * FROM ontology_types').all();
    const rules = db.prepare('SELECT * FROM ontology_rules').all();
    logAudit(db, persona, {
      action: 'MCP_TOOL_CALL',
      mcpServer: server,
      toolName: tool,
      targetResource: 'ontology_schema',
      decision: 'ALLOWED',
      reason: 'Schema metadata read'
    });
    return respond(true, { entityTypes: types, relationshipRules: rules });
  }

  if (server === 'graph-mcp' && tool === 'search_entities') {
    const q = String(args.query || '').toLowerCase();
    const entities = db.prepare('SELECT * FROM kg_entities').all();
    const allowed = [];
    const blocked = [];
    for (const e of entities) {
      const access = canAccessResource(persona, e);
      if (!access.allowed) {
        blocked.push({ id: e.id, name: e.name, reason: access.reason });
        continue;
      }
      if (!q || e.name.toLowerCase().includes(q) || e.entity_type.toLowerCase().includes(q)) {
        allowed.push(e);
      }
    }
    logAudit(db, persona, {
      action: 'MCP_TOOL_CALL',
      mcpServer: server,
      toolName: tool,
      targetResource: `entity="${q}"`,
      decision: 'ALLOWED',
      reason: `Returned ${allowed.length} entities`
    });
    return respond(true, { entities: allowed }, blocked);
  }

  if (server === 'graph-mcp' && tool === 'query_knowledge_graph') {
    const entityQuery = String(args.entityName || '').toLowerCase();
    const tokens = tokenize(entityQuery);
    const allEntities = db.prepare('SELECT * FROM kg_entities').all();
    const matchedSeeds = allEntities.filter((e) => {
      const lower = e.name.toLowerCase();
      return lower.includes(entityQuery) || tokens.some((t) => lower.includes(t));
    });

    const seedIds = new Set(matchedSeeds.map((e) => e.id));
    const allEdges = db.prepare(`
      SELECT e.*, f.name AS from_name, f.entity_type AS from_type,
             t.name AS to_name, t.entity_type AS to_type
      FROM kg_edges e
      JOIN kg_entities f ON f.id = e.from_entity_id
      JOIN kg_entities t ON t.id = e.to_entity_id
    `).all();

    const visibleEdges = [];
    const blocked = [];
    for (const edge of allEdges) {
      if (seedIds.size > 0 && !seedIds.has(edge.from_entity_id) && !seedIds.has(edge.to_entity_id)) {
        continue;
      }
      const access = canAccessResource(persona, edge);
      if (!access.allowed) {
        blocked.push({ edge_id: edge.id, relation: edge.relation, department: edge.department, reason: access.reason });
        continue;
      }
      visibleEdges.push({
        id: edge.id,
        from: `${edge.from_name} (${edge.from_type})`,
        relation: edge.relation,
        to: `${edge.to_name} (${edge.to_type})`,
        source_doc_id: edge.source_doc_id,
        confidence: edge.confidence
      });
    }

    // Attach Context Graph signals (situational relevance)
    const contextSignals = db.prepare('SELECT * FROM context_signals LIMIT 8').all().filter((sig) =>
      tokens.some((t) => `${sig.target_id} ${sig.co_used_with} ${sig.workflow_context}`.toLowerCase().includes(t))
    );

    logAudit(db, persona, {
      action: 'MCP_TOOL_CALL',
      mcpServer: server,
      toolName: tool,
      targetResource: `graph="${entityQuery}"`,
      decision: 'ALLOWED',
      reason: `Traversed ${visibleEdges.length} edges (${blocked.length} edges hidden by ACL)`
    });

    return respond(true, {
      matchedEntities: matchedSeeds.filter((e) => canAccessResource(persona, e).allowed),
      edges: visibleEdges,
      contextSignals
    }, blocked);
  }

  if (server === 'graph-mcp' && tool === 'get_trust_provenance') {
    const sourceId = String(args.sourceId || '');
    const doc = db.prepare('SELECT * FROM sources WHERE id = ?').get(sourceId);
    if (doc) {
      const access = canAccessResource(persona, doc);
      if (!access.allowed) {
        logAudit(db, persona, {
          action: 'MCP_TOOL_CALL',
          mcpServer: server,
          toolName: tool,
          targetResource: sourceId,
          decision: 'DENIED',
          reason: access.reason
        });
        return respond(false, { error: access.reason }, [{ source_id: sourceId, reason: access.reason }], access.reason);
      }
    }
    const provs = sourceId
      ? db.prepare('SELECT * FROM trust_provenance WHERE source_doc_id = ?').all(sourceId)
      : db.prepare('SELECT * FROM trust_provenance').all();

    logAudit(db, persona, {
      action: 'MCP_TOOL_CALL',
      mcpServer: server,
      toolName: tool,
      targetResource: sourceId || 'all_provenance',
      decision: 'ALLOWED',
      reason: `Returned ${provs.length} PROV-O lineage records`
    });
    return respond(true, {
      provenance: provs.map((p) => ({ ...p, prov_chain: JSON.parse(p.prov_chain_json) }))
    });
  }

  // --- DATABASE MCP (Row-Level Security!) ---
  if (server === 'database-mcp' && tool === 'retrieve_department_context') {
    const domain = String(args.domain || 'it').toLowerCase();
    const tableMap = {
      hr: 'hr_employees',
      finance: 'finance_budgets',
      it: 'it_incidents',
      ops: 'ops_vendors'
    };
    const table = tableMap[domain];
    if (!table) {
      return respond(false, { error: `Unknown domain '${domain}'. Use hr | finance | it | ops.` }, [], 'Invalid domain');
    }

    const rows = db.prepare(`SELECT * FROM ${table}`).all();
    const allowedRows = [];
    const blockedRows = [];

    for (const r of rows) {
      // Row-level security check per record!
      const rowResource = {
        department: domain === 'hr' ? 'hr' : r.department || domain,
        sensitivity: r.sensitivity || 'internal'
      };
      // Special self-service rule: an employee can see their OWN PTO row without salary exposure?
      // To mirror strict enterprise RLS from Miro Zone C, HR Manager / Super Admin see full HR table; others blocked!
      const access = canAccessResource(persona, rowResource);
      if (!access.allowed) {
        blockedRows.push({
          table,
          record_id: r.emp_id || r.budget_id || r.ticket_id || r.vendor_id,
          department: rowResource.department,
          sensitivity: rowResource.sensitivity,
          reason: access.reason
        });
        continue;
      }
      allowedRows.push(r);
    }

    const decision = allowedRows.length > 0 ? 'ALLOWED' : 'DENIED';
    logAudit(db, persona, {
      action: 'MCP_TOOL_CALL',
      mcpServer: server,
      toolName: tool,
      targetResource: `sql:${table}`,
      decision,
      reason: `RLS returned ${allowedRows.length} rows, blocked ${blockedRows.length} rows`
    });

    return respond(allowedRows.length > 0 || blockedRows.length === 0, {
      table,
      rows: allowedRows
    }, blockedRows, allowedRows.length === 0 && blockedRows.length > 0 ? blockedRows[0].reason : 'OK');
  }

  // --- WORKFLOW MCP ---
  if (server === 'workflow-mcp' && tool === 'execute_governed_action') {
    const actionType = String(args.actionType || 'approval_request');
    const targetId = String(args.targetId || 'unknown');
    const note = String(args.note || '');

    if (!persona.canApproveWorkflows && actionType.includes('approve')) {
      const reason = `Workflow execution denied: ${persona.role} lacks approval privilege`;
      logAudit(db, persona, {
        action: 'WORKFLOW_ACTION',
        mcpServer: server,
        toolName: tool,
        targetResource: `${actionType}:${targetId}`,
        decision: 'DENIED',
        reason
      });
      return respond(false, { error: reason }, [{ targetId, reason }], reason);
    }

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO context_signals (actor_role, department, action_type, target_type, target_id, co_used_with, workflow_context, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(persona.role, persona.department, actionType, 'WorkflowTarget', targetId, 'Workflow MCP', note || 'Governed workflow execution', now);

    logAudit(db, persona, {
      action: 'WORKFLOW_ACTION',
      mcpServer: server,
      toolName: tool,
      targetResource: `${actionType}:${targetId}`,
      decision: 'ALLOWED',
      reason: `Executed ${actionType} on ${targetId}`
    });

    return respond(true, {
      status: 'executed',
      actionType,
      targetId,
      executedBy: persona.name,
      timestamp: now
    });
  }

  return respond(false, { error: `Unknown MCP server/tool: ${server}.${tool}` }, [], 'Unknown tool');
}

module.exports = {
  MCP_CATALOG,
  invokeMcpTool
};
