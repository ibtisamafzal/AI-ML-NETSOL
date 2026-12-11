const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createInMemoryDb } = require('../src/db/database');
const { seedDatabase } = require('../src/db/seed');
const { getPersona } = require('../src/security/rbac');
const { runIngestionPipeline } = require('../src/pipeline/ingestion');
const { invokeMcpTool } = require('../src/mcp/servers');
const { runAgentQuery } = require('../src/agents/orchestrator');
const { createAppServer } = require('../src/server');

test('14-stage ingestion pipeline indexes entities, ontology edges, provenance, and deduplicates repeats', () => {
  const db = createInMemoryDb();
  seedDatabase(db);

  const first = runIngestionPipeline(db, {
    id: 'doc_test_dr',
    title: 'DR_Test_Runbook.md',
    source_type: 'unstructured',
    format: 'markdown',
    owner: 'Samira Chen',
    department: 'ops',
    sensitivity: 'internal',
    raw_content: '# Failover\nAcme Cloud failover for Snowflake DW owned by Samira Chen.'
  });

  assert.equal(first.stages.length, 14);
  assert.equal(first.deduplicated, false);
  assert.ok(first.chunksCreated >= 1);
  assert.ok(first.entities.some((e) => e.name === 'Acme Cloud'));

  const second = runIngestionPipeline(db, {
    id: 'doc_test_dr',
    title: 'DR_Test_Runbook.md',
    source_type: 'unstructured',
    format: 'markdown',
    owner: 'Samira Chen',
    department: 'ops',
    sensitivity: 'internal',
    raw_content: '# Failover\nAcme Cloud failover for Snowflake DW owned by Samira Chen.'
  });

  assert.equal(second.deduplicated, true);
  assert.equal(second.stages[4].status, 'skipped_unchanged');
});

test('RBAC & Department Isolation blocks Engineering Employee from HR Restricted Salary Bands while allowing HR Manager', () => {
  const db = createInMemoryDb();
  seedDatabase(db);

  const eng = getPersona('emp_eng');
  const hrMgr = getPersona('hr_mgr');

  const engResult = runAgentQuery(db, eng, {
    query: 'What is the L5-ENG salary band and executive compensation rule?'
  });
  assert.equal(engResult.status, 'access_blocked');
  assert.equal(engResult.citations.length, 0);
  assert.ok(engResult.blockedCount > 0);

  const hrResult = runAgentQuery(db, hrMgr, {
    query: 'What is the L5-ENG salary band and executive compensation rule?'
  });
  assert.equal(hrResult.status, 'answered');
  assert.ok(hrResult.citations.some((c) => c.source_id === 'doc_hr_comp'));
  assert.ok(hrResult.structuredRows.length > 0);
});

test('Semantic cache returns $0 cacheHit for repeat query by same persona and does not leak across personas', () => {
  const db = createInMemoryDb();
  seedDatabase(db);

  const hrMgr = getPersona('hr_mgr');
  const eng = getPersona('emp_eng');

  const q = 'What is the L5-ENG salary band and executive compensation rule?';
  const first = runAgentQuery(db, hrMgr, { query: q, useCache: true });
  assert.equal(first.cacheHit, false);

  const second = runAgentQuery(db, hrMgr, { query: q, useCache: true });
  assert.equal(second.cacheHit, true);
  assert.equal(second.optimizedMetrics.estimatedCostUsd, 0);

  // Engineering employee must NOT get HR Manager's cached answer!
  const engAttempt = runAgentQuery(db, eng, { query: q, useCache: true });
  assert.equal(engAttempt.cacheHit, false);
  assert.equal(engAttempt.status, 'access_blocked');
});

test('Optimized retrieval costs significantly less than Naive RAG baseline', () => {
  const db = createInMemoryDb();
  seedDatabase(db);

  const eng = getPersona('emp_eng');
  const res = runAgentQuery(db, eng, {
    query: 'How do I troubleshoot Okta SSO and VPN Gateway 403 errors?',
    useCache: false
  });

  assert.equal(res.status, 'answered');
  assert.ok(res.optimizedMetrics.totalTokens < res.naiveMetrics.totalTokens);
  assert.ok(res.optimizedMetrics.estimatedCostUsd < res.naiveMetrics.estimatedCostUsd);
  assert.ok(res.costSavingsPct > 50);
});

test('MCP tools enforce permissions and record audit logs', () => {
  const db = createInMemoryDb();
  seedDatabase(db);

  const eng = getPersona('emp_eng');
  const deniedDoc = invokeMcpTool(db, eng, {
    server: 'knowledge-mcp',
    tool: 'get_document',
    args: { sourceId: 'doc_hr_comp' }
  });
  assert.equal(deniedDoc.authorized, false);

  const graphRes = invokeMcpTool(db, eng, {
    server: 'graph-mcp',
    tool: 'query_knowledge_graph',
    args: { entityName: 'Acme Cloud' }
  });
  assert.equal(graphRes.authorized, true);
  assert.ok(graphRes.result.edges.length >= 1);

  const logs = db.prepare('SELECT * FROM audit_logs WHERE persona_id = ?').all('emp_eng');
  assert.ok(logs.some((l) => l.decision === 'DENIED' && l.tool_name === 'get_document'));
});

test('HTTP server API endpoints respond cleanly', async () => {
  const db = createInMemoryDb();
  const server = createAppServer(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const requestJson = (method, path, body = null) =>
    new Promise((resolve, reject) => {
      const req = http.request({ hostname: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json' } }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
      });
      req.on('error', reject);
      if (body) req.write(JSON.stringify(body));
      req.end();
    });

  try {
    const health = await requestJson('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);

    const state = await requestJson('GET', '/api/state?personaId=super_admin');
    assert.equal(state.status, 200);
    assert.ok(state.body.sources.length >= 8);

    const queryRes = await requestJson('POST', '/api/query', {
      personaId: 'it_support',
      query: 'How do I troubleshoot Okta SSO and VPN Gateway 403 errors?'
    });
    assert.equal(queryRes.status, 200);
    assert.equal(queryRes.body.status, 'answered');
  } finally {
    server.close();
  }
});
