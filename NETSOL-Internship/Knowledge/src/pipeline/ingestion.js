const crypto = require('crypto');
const { embedText, estimateTokens } = require('../utils/vectors');

const KNOWN_ENTITIES = [
  { pattern: /\b(Okta(?:\s+SSO)?)\b/gi, canonical: 'Okta SSO', type: 'System', aliases: ['okta', 'sso'] },
  { pattern: /\b(Acme\s+Cloud|Acme)\b/gi, canonical: 'Acme Cloud', type: 'Vendor', aliases: ['acme'] },
  { pattern: /\b(Snowflake(?:\s+DW)?)\b/gi, canonical: 'Snowflake DW', type: 'System', aliases: ['snowflake'] },
  { pattern: /\b(Workday(?:\s+HRMS)?)\b/gi, canonical: 'Workday HRMS', type: 'System', aliases: ['workday'] },
  { pattern: /\b(NetSuite(?:\s+ERP)?)\b/gi, canonical: 'NetSuite ERP', type: 'System', aliases: ['netsuite'] },
  { pattern: /\b(VPN\s+Gateway|WireGuard\s+VPN)\b/gi, canonical: 'VPN Gateway', type: 'System', aliases: ['vpn'] },
  { pattern: /\b(INC-\d{3,4})\b/gi, canonical: null, type: 'Incident', aliases: [] },
  { pattern: /\b(Maya\s+Lin)\b/gi, canonical: 'Maya Lin', type: 'Employee', aliases: [] },
  { pattern: /\b(Jordan\s+Patel)\b/gi, canonical: 'Jordan Patel', type: 'Employee', aliases: [] },
  { pattern: /\b(Samira\s+Chen)\b/gi, canonical: 'Samira Chen', type: 'Employee', aliases: [] },
  { pattern: /\b(Alex\s+Rivera)\b/gi, canonical: 'Alex Rivera', type: 'Employee', aliases: [] },
  { pattern: /\b(Human\s+Resources|HR\s+Department)\b/gi, canonical: 'HR Department', type: 'Department', aliases: ['hr'] },
  { pattern: /\b(Finance\s+Department|Finance)\b/gi, canonical: 'Finance Department', type: 'Department', aliases: ['finance'] },
  { pattern: /\b(IT\s+Support|IT\s+Department)\b/gi, canonical: 'IT Department', type: 'Department', aliases: ['it'] },
  { pattern: /\b(Operations\s+Department|Operations|Ops)\b/gi, canonical: 'Operations Department', type: 'Department', aliases: ['ops'] }
];

function parseContentByFormat(rawContent, format) {
  const fmt = (format || 'markdown').toLowerCase();
  if (fmt === 'json') {
    try {
      const parsed = JSON.parse(rawContent);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const sections = items.map((item, idx) => ({
        title: item.title || item.ticket_id || item.contract_id || `JSON Record #${idx + 1}`,
        text: Object.entries(item)
          .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`)
          .join('\n')
      }));
      return { format: 'json', sections, structuredRecords: items.length };
    } catch {
      return { format: 'text-fallback', sections: [{ title: 'Raw JSON Text', text: rawContent }], structuredRecords: 0 };
    }
  }

  if (fmt === 'csv') {
    const lines = rawContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length >= 2) {
      const headers = lines[0].split(',').map((h) => h.trim());
      const sections = lines.slice(1).map((line, idx) => {
        const cols = line.split(',').map((c) => c.trim());
        const pairs = headers.map((h, i) => `${h}: ${cols[i] ?? ''}`).join(' | ');
        return { title: `CSV Row #${idx + 1}`, text: pairs };
      });
      return { format: 'csv', sections, structuredRecords: sections.length };
    }
  }

  // Markdown / PDF / SOP section-aware chunking (RAGFlow-inspired layout preservation)
  const lines = String(rawContent).split(/\r?\n/);
  const sections = [];
  let currentTitle = 'Overview';
  let buffer = [];

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      if (buffer.join('\n').trim()) {
        sections.push({ title: currentTitle, text: buffer.join('\n').trim() });
      }
      currentTitle = headingMatch[1].trim();
      buffer = [];
    } else {
      buffer.push(line);
    }
  }
  if (buffer.join('\n').trim()) {
    sections.push({ title: currentTitle, text: buffer.join('\n').trim() });
  }
  if (sections.length === 0) {
    sections.push({ title: 'Document Body', text: String(rawContent).trim() });
  }
  return { format: fmt, sections, structuredRecords: 0 };
}

function cleanText(text) {
  return String(text || '')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractEntitiesFromText(text, docTitle, department) {
  const found = new Map();

  // Always represent the Policy/Document itself if it looks like a Policy/SOP/Runbook
  if (/policy|sop|runbook|guide|forecast|postmortem|contract/i.test(docTitle)) {
    const docNodeName = docTitle.replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ');
    found.set(`Policy:${docNodeName}`, { name: docNodeName, type: 'Policy', rawMatch: docTitle });
  }

  // Always include owning department
  const deptMap = {
    hr: 'HR Department',
    finance: 'Finance Department',
    it: 'IT Department',
    ops: 'Operations Department',
    general: 'General'
  };
  const deptName = deptMap[department.toLowerCase()] || 'Operations Department';
  found.set(`Department:${deptName}`, { name: deptName, type: 'Department', rawMatch: department });

  for (const spec of KNOWN_ENTITIES) {
    const matches = text.match(spec.pattern);
    if (matches) {
      for (const m of matches) {
        const canonical = spec.canonical || m.toUpperCase();
        found.set(`${spec.type}:${canonical}`, {
          name: canonical,
          type: spec.type,
          rawMatch: m
        });
      }
    }
  }

  return Array.from(found.values());
}

/**
 * Executes the 14-Stage Knowledge Processing Pipeline and returns a detailed
 * trace of every stage for transparency & mentorship learning.
 */
function runIngestionPipeline(db, input, options = {}) {
  const startedAt = Date.now();
  const stages = [];
  const now = new Date().toISOString();

  const sourceId = input.id || `doc_${crypto.randomBytes(4).toString('hex')}`;
  const title = (input.title || 'Untitled_Knowledge_Source.md').trim();
  const sourceType = input.source_type || 'unstructured';
  const format = input.format || 'markdown';
  const owner = input.owner || 'Knowledge Manager';
  const department = (input.department || 'general').toLowerCase();
  const sensitivity = (input.sensitivity || 'internal').toLowerCase();
  const allowedRoles = input.allowed_roles || '*';
  const updateFrequency = input.update_frequency || 'daily';
  const integrationMethod = input.integration_method || 'upload';
  const approvedBy = input.approved_by || owner;
  const rawContent = String(input.raw_content || '');

  // Stage 1: Source Connectors
  stages.push({
    stage: 1,
    name: 'Source Connectors',
    status: 'completed',
    detail: `Connected via [${integrationMethod}] (${sourceType}/${format})`
  });

  // Stage 2: Ingestion
  const checksum = crypto.createHash('sha256').update(`${title}::${rawContent}`).digest('hex').slice(0, 16);
  stages.push({
    stage: 2,
    name: 'Ingestion',
    status: 'completed',
    detail: `Ingested ${rawContent.length} chars (~${estimateTokens(rawContent)} tokens), SHA=${checksum}`
  });

  // Stage 3: Parsing / OCR
  const parsed = parseContentByFormat(rawContent, format);
  stages.push({
    stage: 3,
    name: 'Parsing / OCR',
    status: 'completed',
    detail: `Layout-aware parser extracted ${parsed.sections.length} semantic section(s) from ${parsed.format}`
  });

  // Stage 4: Cleaning / Normalization
  const cleanedSections = parsed.sections.map((s) => ({
    title: cleanText(s.title),
    text: cleanText(s.text)
  })).filter((s) => s.text.length > 0);
  stages.push({
    stage: 4,
    name: 'Cleaning / Normalization',
    status: 'completed',
    detail: `Normalized whitespace & headings across ${cleanedSections.length} clean block(s)`
  });

  // Stage 5: Deduplication
  const existing = db.prepare('SELECT id, checksum FROM sources WHERE id = ? OR checksum = ?').get(sourceId, checksum);
  const isDuplicate = Boolean(existing && existing.checksum === checksum && !options.forceReindex);
  stages.push({
    stage: 5,
    name: 'Deduplication',
    status: isDuplicate ? 'skipped_unchanged' : 'completed',
    detail: isDuplicate
      ? `Checksum ${checksum} matched existing source (${existing.id}) — skipped re-embedding to save cost!`
      : `Unique content verified (${checksum}); proceeding to indexing`
  });

  if (isDuplicate) {
    return {
      sourceId: existing.id,
      title,
      deduplicated: true,
      stages,
      durationMs: Date.now() - startedAt
    };
  }

  // Stage 6: Metadata Extraction
  const metadataEnvelope = {
    source_id: sourceId,
    owner,
    department,
    sensitivity,
    allowed_roles: allowedRoles,
    update_frequency: updateFrequency,
    integration_method: integrationMethod
  };
  stages.push({
    stage: 6,
    name: 'Metadata Extraction',
    status: 'completed',
    detail: `Tagged governance envelope: dept=${department}, sensitivity=${sensitivity}, owner=${owner}`
  });

  // Stage 7: Entity Extraction
  const combinedText = `${title}\n${cleanedSections.map((s) => `${s.title}: ${s.text}`).join('\n')}`;
  const rawEntities = extractEntitiesFromText(combinedText, title, department);
  stages.push({
    stage: 7,
    name: 'Entity Extraction',
    status: 'completed',
    detail: `Extracted ${rawEntities.length} candidate entities: ${rawEntities.map((e) => `${e.name} (${e.type})`).join(', ')}`
  });

  // Stage 8: Entity Resolution
  const resolvedEntities = rawEntities.map((ent) => {
    const existingEnt = db
      .prepare('SELECT id, name, entity_type FROM kg_entities WHERE lower(name) = lower(?) AND entity_type = ?')
      .get(ent.name, ent.type);
    const id = existingEnt ? existingEnt.id : `ent_${ent.type.toLowerCase()}_${ent.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    return {
      ...ent,
      id,
      mergedWithExisting: Boolean(existingEnt)
    };
  });
  stages.push({
    stage: 8,
    name: 'Entity Resolution',
    status: 'completed',
    detail: `Resolved ${resolvedEntities.filter((e) => e.mergedWithExisting).length} existing + ${resolvedEntities.filter((e) => !e.mergedWithExisting).length} new canonical entity nodes`
  });

  // Stage 9: Ontology Mapping
  const validTypes = new Set(db.prepare('SELECT name FROM ontology_types').all().map((r) => r.name));
  const ontologyRules = db.prepare('SELECT source_type, relation, target_type FROM ontology_rules').all();
  const mappedEntities = resolvedEntities.filter((e) => validTypes.has(e.type));
  stages.push({
    stage: 9,
    name: 'Ontology Mapping',
    status: 'completed',
    detail: `Validated ${mappedEntities.length}/${resolvedEntities.length} entities against ${validTypes.size} Ontology types & ${ontologyRules.length} schema rules`
  });

  // Stage 10: Relationship Extraction (guided by Ontology rules!)
  const candidateEdges = [];
  for (const rule of ontologyRules) {
    const fromNodes = mappedEntities.filter((e) => e.type === rule.source_type);
    const toNodes = mappedEntities.filter((e) => e.type === rule.target_type);
    for (const f of fromNodes) {
      for (const t of toNodes) {
        if (f.id !== t.id) {
          candidateEdges.push({
            id: `edge_${crypto.createHash('md5').update(`${f.id}:${rule.relation}:${t.id}:${sourceId}`).digest('hex').slice(0, 10)}`,
            from: f,
            relation: rule.relation,
            to: t
          });
        }
      }
    }
  }
  stages.push({
    stage: 10,
    name: 'Relationship Extraction',
    status: 'completed',
    detail: `Derived ${candidateEdges.length} ontology-compliant graph edge(s)`
  });

  // Stage 11: Embedding
  const embeddedChunks = cleanedSections.map((sec, idx) => {
    const chunkText = `[${title} | ${sec.title}] ${sec.text}`;
    return {
      id: `${sourceId}_chk_${idx}`,
      chunkIndex: idx,
      sectionTitle: sec.title,
      content: sec.text,
      embedding: embedText(chunkText),
      tokenCount: estimateTokens(chunkText)
    };
  });
  stages.push({
    stage: 11,
    name: 'Embedding',
    status: 'completed',
    detail: `Generated ${embeddedChunks.length} 96-dim semantic vector(s) (${embeddedChunks.reduce((a, b) => a + b.tokenCount, 0)} total tokens)`
  });

  // Stage 12 & 13: Indexing & Storage (transactional SQLite persistence)
  db.prepare(`
    INSERT OR REPLACE INTO sources
      (id, title, source_type, format, owner, department, sensitivity, allowed_roles, update_frequency, integration_method, checksum, raw_content, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM sources WHERE id = ?), ?), ?)
  `).run(
    sourceId, title, sourceType, format, owner, department, sensitivity, allowedRoles,
    updateFrequency, integrationMethod, checksum, rawContent, sourceId, now, now
  );

  db.prepare('DELETE FROM chunks WHERE source_id = ?').run(sourceId);
  const insertChunk = db.prepare(`
    INSERT INTO chunks (id, source_id, chunk_index, section_title, content, embedding_json, department, sensitivity, allowed_roles, token_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const chk of embeddedChunks) {
    insertChunk.run(
      chk.id, sourceId, chk.chunkIndex, chk.sectionTitle, chk.content,
      JSON.stringify(chk.embedding), department, sensitivity, allowedRoles, chk.tokenCount
    );
  }

  const firstChunkId = embeddedChunks[0] ? embeddedChunks[0].id : null;
  const upsertEntity = db.prepare(`
    INSERT OR IGNORE INTO kg_entities (id, name, entity_type, department, sensitivity, source_chunk_id, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const ent of mappedEntities) {
    upsertEntity.run(
      ent.id, ent.name, ent.type, department, sensitivity, firstChunkId,
      JSON.stringify({ origin_source: sourceId })
    );
  }

  const upsertEdge = db.prepare(`
    INSERT OR REPLACE INTO kg_edges (id, from_entity_id, relation, to_entity_id, source_doc_id, department, sensitivity, confidence)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const edge of candidateEdges) {
    upsertEdge.run(
      edge.id, edge.from.id, edge.relation, edge.to.id, sourceId, department, sensitivity, 0.91
    );
  }

  // Emit Trust Graph PROV-O provenance record
  const provId = `prov_${sourceId}`;
  const provChain = [
    { step: 'wasGeneratedBy', agent: integrationMethod, timestamp: now },
    { step: 'usedSource', source_id: sourceId, checksum },
    { step: 'extractedChunks', count: embeddedChunks.length },
    { step: 'verifiedBy', approver: approvedBy, status: 'approved' }
  ];
  db.prepare(`
    INSERT OR REPLACE INTO trust_provenance
      (id, subject_type, subject_id, source_doc_id, source_chunk_id, approved_by, freshness_score, confidence, verification_status, prov_chain_json, verified_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    provId, 'SourceDocument', sourceId, sourceId, firstChunkId, approvedBy,
    1.0, 0.95, 'verified', JSON.stringify(provChain), now
  );

  stages.push({
    stage: 12,
    name: 'Indexing',
    status: 'completed',
    detail: `Indexed ${embeddedChunks.length} Vector chunks + ${mappedEntities.length} KG nodes + ${candidateEdges.length} KG edges + PROV-O Trust entry`
  });

  stages.push({
    stage: 13,
    name: 'Storage',
    status: 'completed',
    detail: `Persisted source, vectors, graph & trust lineage in SQLite under governance metadata`
  });

  // Stage 14: Retrieval Availability (invalidate dept cache)
  db.prepare('DELETE FROM semantic_cache').run();
  stages.push({
    stage: 14,
    name: 'Retrieval Availability',
    status: 'completed',
    detail: `Live for authorized roles (dept=${department}, max_sensitivity=${sensitivity}); semantic cache refreshed`
  });

  return {
    sourceId,
    title,
    deduplicated: false,
    metadata: metadataEnvelope,
    chunksCreated: embeddedChunks.length,
    entities: mappedEntities,
    edges: candidateEdges.map((e) => ({
      from: e.from.name,
      relation: e.relation,
      to: e.to.name
    })),
    provenanceId: provId,
    stages,
    durationMs: Date.now() - startedAt
  };
}

module.exports = {
  runIngestionPipeline
};
