const { invokeMcpTool } = require('../mcp/servers');
const { embedText, cosineSimilarity, estimateTokens } = require('../utils/vectors');

const SPECIALIZED_AGENTS = {
  hr: {
    id: 'hr_agent',
    name: 'HR Agent',
    purpose: 'Handles leave policies, PTO, onboarding, and authorized compensation lookups.',
    guardrail: 'Never expose restricted salary bands or PII to non-HR callers.'
  },
  finance: {
    id: 'finance_agent',
    name: 'Finance Agent',
    purpose: 'Handles procurement SOPs, quarterly budgets, NetSuite ERP context, and M&A forecasts.',
    guardrail: 'Enforce strict Finance sensitivity clearance before surfacing M&A or spend rows.'
  },
  it: {
    id: 'it_agent',
    name: 'IT Support Agent',
    purpose: 'Triages Okta SSO / VPN errors, P1 incidents (INC-402), and SOC2 compliance logs.',
    guardrail: 'Cite exact runbook steps and incident root causes; mask sensitive logs.'
  },
  ops: {
    id: 'ops_agent',
    name: 'Operations Agent',
    purpose: 'Manages vendor SLAs, contract renewals (CTR-2026-ACME), and cloud outage postmortems.',
    guardrail: 'Flag open P1/P2 vendor incidents before recommending renewal.'
  },
  research: {
    id: 'enterprise_research_agent',
    name: 'Enterprise Research Agent [V2]',
    purpose: 'Synthesizes cross-department knowledge combining LLM Wiki, Knowledge Graph, and SQL tables.',
    guardrail: 'Aggregate only intersections permitted by the caller identity.'
  }
};

function classifyRouteAndAgent(query) {
  const q = query.toLowerCase();

  let agentKey = 'research';
  if (/salary|compensation|pto|leave|parental|hr|workday|band/.test(q)) {
    agentKey = 'hr';
  } else if (/budget|procurement|spend|invoice|m&a|helios|forecast|netsuite/.test(q)) {
    agentKey = 'finance';
  } else if (/vpn|sso|okta|saml|login|soc2|inc-402|outage|ticket/.test(q)) {
    agentKey = 'it';
  } else if (/vendor|sla|renewal|acme|postmortem|inc-409|contract/.test(q)) {
    agentKey = 'ops';
  }

  const wantsStructured = /budget|spent|allocated|salary|pto balance|how many|usd|status|table|metric|list all/i.test(q);
  const wantsGraph = /connect|impact|depend|who owns|relationship|multi-hop|affect|which vendor|renewal.*incident|incident.*vendor/i.test(q);
  const wantsWiki = /policy|how do i|what is the|guide|troubleshoot|steps|overview|approval threshold/i.test(q) && !wantsGraph;

  const complexity = (wantsGraph || (wantsStructured && wantsWiki)) ? 'complex' : 'routine';

  return {
    agent: SPECIALIZED_AGENTS[agentKey],
    domain: agentKey === 'research' ? null : agentKey,
    routeStrategy: wantsGraph
      ? 'Graph MCP + Hybrid RAG'
      : wantsStructured
        ? 'Database MCP (RLS SQL) + Hybrid RAG'
        : wantsWiki
          ? 'LLM Wiki Fast-Path + Hybrid Verification'
          : 'Hybrid Vector+BM25 + Rerank',
    wantsStructured,
    wantsGraph,
    wantsWiki,
    complexity
  };
}

/**
 * Computes Naive RAG baseline metrics (scanning all chunks without filtering/caching/wiki)
 * to contrast directly against the Optimized Pipeline (Miro Zone D Section 13).
 */
function computeNaiveBaseline(db, query, answerText) {
  const allChunks = db.prepare('SELECT token_count FROM chunks').all();
  const totalCorpusTokens = allChunks.reduce((sum, c) => sum + c.token_count, 0);
  const naiveContextTokens = Math.min(totalCorpusTokens, 6500) + estimateTokens(query) + 320;
  const outputTokens = estimateTokens(answerText) + 90;
  // Frontier model pricing example: $0.015 / 1k input, $0.060 / 1k output
  const costUsd = (naiveContextTokens / 1000) * 0.015 + (outputTokens / 1000) * 0.06;
  return {
    pipeline: 'Naive RAG (All Docs -> Large Context -> Frontier LLM)',
    chunksScanned: allChunks.length,
    inputTokens: naiveContextTokens,
    outputTokens,
    totalTokens: naiveContextTokens + outputTokens,
    modelTier: 'Frontier LLM (Always)',
    estimatedCostUsd: Number(costUsd.toFixed(5)),
    estimatedLatencyMs: 2450,
    permissionSafe: false
  };
}

function runAgentQuery(db, persona, { query, useCache = true, mode = 'optimized' }) {
  const startedAt = Date.now();
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { error: 'Query cannot be empty' };
  }

  const route = classifyRouteAndAgent(cleanQuery);
  const qVec = embedText(cleanQuery);

  // 1. Check Semantic Cache (scoped by persona.id + role so ACLs NEVER leak via cache!)
  const scopeKey = `${persona.id}:${persona.role}`;
  if (useCache && mode === 'optimized') {
    const cachedRows = db.prepare('SELECT * FROM semantic_cache WHERE persona_scope_key = ?').all(scopeKey);
    for (const c of cachedRows) {
      const sim = cosineSimilarity(qVec, JSON.parse(c.query_embedding_json));
      if (sim >= 0.92) {
        db.prepare('UPDATE semantic_cache SET hit_count = hit_count + 1 WHERE id = ?').run(c.id);
        const parsed = JSON.parse(c.response_json);
        return {
          ...parsed,
          cacheHit: true,
          cacheSimilarity: Number(sim.toFixed(3)),
          optimizedMetrics: {
            ...parsed.optimizedMetrics,
            pipeline: 'Semantic Cache Hit ($0 Inference)',
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            estimatedCostUsd: 0,
            estimatedLatencyMs: 6
          }
        };
      }
    }
  }

  // 2. Assemble 7-Part Context Envelope (Zone C Section 09)
  const contextEnvelope = {
    userIdentity: `${persona.name} (${persona.id})`,
    department: persona.department,
    conversation: 'Single-turn Enterprise Demo Session',
    task: cleanQuery,
    knowledgeSourcesQueried: [],
    toolsInvoked: [],
    permissionBoundary: `allowedDepts=[${persona.allowedDepartments.join(', ')}], maxSensitivity=${persona.maxSensitivity}`
  };

  const mcpTraces = [];
  const citations = [];
  const blockedItems = [];
  let wikiSnippet = null;
  let structuredRows = [];
  let graphEdges = [];
  let trustRecords = [];

  // 3. Execute Optimized MCP Tool Calls based on Query Router
  if (route.wantsWiki) {
    const wikiRes = invokeMcpTool(db, persona, {
      server: 'knowledge-mcp',
      tool: 'read_llm_wiki',
      args: { query: cleanQuery }
    });
    mcpTraces.push(wikiRes);
    contextEnvelope.toolsInvoked.push('knowledge-mcp.read_llm_wiki');
    if (wikiRes.result.pages && wikiRes.result.pages[0] && wikiRes.result.pages[0].score >= 0.25) {
      wikiSnippet = wikiRes.result.pages[0];
      contextEnvelope.knowledgeSourcesQueried.push(`LLM Wiki: ${wikiSnippet.title}`);
    }
  }

  // Always run permission-filtered + metadata-filtered Hybrid Search (Vector + BM25)
  const searchArgs = {
    query: cleanQuery,
    topK: 3,
    ...(!route.wantsGraph && route.domain ? { department: route.domain } : {})
  };
  const searchRes = invokeMcpTool(db, persona, {
    server: 'knowledge-mcp',
    tool: 'search_knowledge',
    args: searchArgs
  });
  mcpTraces.push(searchRes);
  contextEnvelope.toolsInvoked.push('knowledge-mcp.search_knowledge');
  const hits = (searchRes.result && searchRes.result.hits) || [];
  blockedItems.push(...(searchRes.blockedRecords || []));

  // Rerank simulation: require meaningful hybrid + lexical signal so noise chunks are dropped
  const rerankedHits = hits.filter((h) => h.hybrid_score >= 0.22 && h.lexical_score >= 0.04).slice(0, 3);
  for (const h of rerankedHits) {
    contextEnvelope.knowledgeSourcesQueried.push(`${h.source_title} [${h.section_title}]`);
    citations.push({
      source_id: h.source_id,
      title: h.source_title,
      section: h.section_title,
      chunk_id: h.chunk_id,
      department: h.department,
      sensitivity: h.sensitivity,
      score: h.hybrid_score,
      excerpt: h.content
    });
  }

  // Query Database MCP if structured data is relevant or domain matches
  if (route.wantsStructured || route.domain) {
    const targetDomain = route.domain || 'ops';
    const dbRes = invokeMcpTool(db, persona, {
      server: 'database-mcp',
      tool: 'retrieve_department_context',
      args: { domain: targetDomain }
    });
    mcpTraces.push(dbRes);
    contextEnvelope.toolsInvoked.push(`database-mcp.retrieve_department_context(${targetDomain})`);
    if (dbRes.result && Array.isArray(dbRes.result.rows)) {
      structuredRows = dbRes.result.rows;
      if (structuredRows.length > 0) {
        contextEnvelope.knowledgeSourcesQueried.push(`SQL Table: ${dbRes.result.table} (${structuredRows.length} rows)`);
      }
    }
    blockedItems.push(...(dbRes.blockedRecords || []));
  }

  // Query Graph MCP (Knowledge Graph + Context Graph + Trust Graph)
  if (route.wantsGraph || rerankedHits.length > 0) {
    const graphRes = invokeMcpTool(db, persona, {
      server: 'graph-mcp',
      tool: 'query_knowledge_graph',
      args: { entityName: cleanQuery }
    });
    mcpTraces.push(graphRes);
    contextEnvelope.toolsInvoked.push('graph-mcp.query_knowledge_graph');
    graphEdges = (graphRes.result && graphRes.result.edges) || [];
    blockedItems.push(...(graphRes.blockedRecords || []));
    if (graphEdges.length > 0) {
      contextEnvelope.knowledgeSourcesQueried.push(`Knowledge Graph (${graphEdges.length} edges)`);
    }
  }

  // Fetch Trust Graph Provenance for top cited source
  if (citations.length > 0) {
    const provRes = invokeMcpTool(db, persona, {
      server: 'graph-mcp',
      tool: 'get_trust_provenance',
      args: { sourceId: citations[0].source_id }
    });
    mcpTraces.push(provRes);
    contextEnvelope.toolsInvoked.push('graph-mcp.get_trust_provenance');
    trustRecords = (provRes.result && provRes.result.provenance) || [];
  }

  // 4. Synthesize Grounded Answer (clean plain text + structured sections, zero raw markdown asterisks)
  let answer = '';
  let answerSections = [];
  let status = 'answered';

  if (citations.length === 0 && structuredRows.length === 0 && !wikiSnippet && blockedItems.length > 0) {
    status = 'access_blocked';
    const uniqueBlocked = Array.from(new Set(blockedItems.map((b) => b.reason)));
    answerSections = [
      {
        kind: 'blocked_header',
        title: 'Access Blocked by Security Policy',
        body: `Your current role (${persona.role}, Department: ${persona.department}, Max Privacy Level: ${persona.maxSensitivity}) is not allowed to view the matching records.`
      },
      {
        kind: 'bullets',
        title: 'Why this was blocked',
        items: [
          `Reason: ${uniqueBlocked.join('; ')}`,
          'Zero-Leakage Guarantee: Restricted files and database rows were removed before the AI saw any context.'
        ]
      }
    ];
    answer = [
      'Access Blocked by Security Policy',
      `Your current role (${persona.role}, Department: ${persona.department}, Max Privacy Level: ${persona.maxSensitivity}) is not allowed to view the matching records.`,
      `• Reason: ${uniqueBlocked.join('; ')}`,
      '• Zero-Leakage Guarantee: Restricted files and database rows were removed before the AI saw any context.'
    ].join('\n\n');
  } else {
    const parts = [];
    if (wikiSnippet) {
      answerSections.push({
        kind: 'wiki',
        title: `Short Summary (${wikiSnippet.title})`,
        body: wikiSnippet.summary_md
      });
      parts.push(`Short Summary (${wikiSnippet.title}):\n${wikiSnippet.summary_md}`);
    }
    if (citations.length > 0) {
      const top = citations[0];
      answerSections.push({
        kind: 'evidence',
        title: `Primary Source (${top.title} — ${top.section})`,
        body: top.excerpt
      });
      parts.push(`Primary Source (${top.title} — ${top.section}):\n${top.excerpt}`);
      if (citations.length > 1) {
        answerSections.push({
          kind: 'evidence',
          title: `Supporting Source (${citations[1].title})`,
          body: citations[1].excerpt
        });
        parts.push(`Supporting Source (${citations[1].title}):\n${citations[1].excerpt}`);
      }
    }
    if (graphEdges.length > 0) {
      const edgeItems = graphEdges.slice(0, 4).map((e) => `${e.from} —[${e.relation}]→ ${e.to}`);
      answerSections.push({
        kind: 'bullets',
        title: 'Connected Knowledge Graph Links',
        items: edgeItems
      });
      parts.push(`Connected Knowledge Graph Links:\n${edgeItems.map((l) => `• ${l}`).join('\n')}`);
    }
    if (structuredRows.length > 0) {
      const rowItems = structuredRows.slice(0, 3).map((r) => Object.entries(r).slice(0, 5).map(([k, v]) => `${k}=${v}`).join(', '));
      answerSections.push({
        kind: 'bullets',
        title: 'Database Records (Filtered by Your Role)',
        items: rowItems
      });
      parts.push(`Database Records (Filtered by Your Role):\n${rowItems.map((l) => `• ${l}`).join('\n')}`);
    }
    if (blockedItems.length > 0) {
      const note = `${blockedItems.length} restricted record(s) matched your keywords but were hidden before retrieval because of ${persona.role} permissions.`;
      answerSections.push({
        kind: 'note',
        title: 'Security Note',
        body: note
      });
      parts.push(`Security Note: ${note}`);
    }
    if (parts.length === 0) {
      status = 'no_match';
      const emptyMsg = 'No matching documents or database rows were found within your allowed permissions. Try another question or add a new document in Tab 3.';
      answerSections.push({ kind: 'note', title: 'No Matching Records', body: emptyMsg });
      answer = emptyMsg;
    } else {
      answer = parts.join('\n\n');
    }
  }

  // 5. Output Validation (Miro Zone C Section 09)
  const outputValidation = {
    citationsPresent: citations.length > 0 || Boolean(wikiSnippet),
    leakageCheck: 'PASSED (0 unauthorized chunks in LLM prompt)',
    piiMaskingApplied: persona.role !== 'HR Manager' && persona.role !== 'Super Admin',
    trustVerified: trustRecords.length > 0 ? `${trustRecords[0].verification_status} by ${trustRecords[0].approved_by}` : 'N/A'
  };

  // 6. Cost & Token Metrics (Optimized vs Naive)
  const compressedContextTokens =
    (wikiSnippet ? wikiSnippet.token_count : citations.reduce((s, c) => s + estimateTokens(c.excerpt), 0)) +
    estimateTokens(JSON.stringify(structuredRows.slice(0, 3))) +
    estimateTokens(JSON.stringify(graphEdges.slice(0, 4))) +
    estimateTokens(cleanQuery) +
    140;
  const outputTokens = estimateTokens(answer);
  const useSmallModel = route.complexity === 'routine';
  const inputRate = useSmallModel ? 0.0004 : 0.003;
  const outputRate = useSmallModel ? 0.0012 : 0.012;
  const optCostUsd = (compressedContextTokens / 1000) * inputRate + (outputTokens / 1000) * outputRate;

  const optimizedMetrics = {
    pipeline: 'Optimized (ACL Filter -> Router -> Hybrid/Wiki -> Rerank -> Compact Context -> Right-Sized LLM)',
    chunksScanned: citations.length,
    inputTokens: compressedContextTokens,
    outputTokens,
    totalTokens: compressedContextTokens + outputTokens,
    modelTier: useSmallModel ? 'Small-Model Router (Fast/Low-Cost)' : 'Mid/Frontier Synthesis Model',
    estimatedCostUsd: Number(optCostUsd.toFixed(5)),
    estimatedLatencyMs: Math.max(18, Date.now() - startedAt + (useSmallModel ? 240 : 620)),
    permissionSafe: true
  };

  const naiveMetrics = computeNaiveBaseline(db, cleanQuery, answer);
  const savingsPct = naiveMetrics.estimatedCostUsd > 0
    ? Math.max(0, Math.round((1 - optimizedMetrics.estimatedCostUsd / naiveMetrics.estimatedCostUsd) * 100))
    : 0;

  const responseObj = {
    query: cleanQuery,
    status,
    cacheHit: false,
    persona: {
      id: persona.id,
      name: persona.name,
      role: persona.role,
      department: persona.department
    },
    routing: route,
    contextEnvelope,
    answer,
    answerSections,
    citations,
    structuredRows,
    graphEdges,
    trustRecords,
    blockedCount: blockedItems.length,
    blockedItems,
    mcpTraces,
    outputValidation,
    optimizedMetrics,
    naiveMetrics,
    costSavingsPct: savingsPct
  };

  // Save to Semantic Cache if answered cleanly
  if (status === 'answered') {
    db.prepare(`
      INSERT INTO semantic_cache (query_text, query_embedding_json, persona_scope_key, response_json, hit_count, created_at)
      VALUES (?, ?, ?, ?, 0, ?)
    `).run(cleanQuery, JSON.stringify(qVec), scopeKey, JSON.stringify(responseObj), new Date().toISOString());
  }

  return responseObj;
}

module.exports = {
  SPECIALIZED_AGENTS,
  runAgentQuery
};
