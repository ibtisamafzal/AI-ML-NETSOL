let appState = null;
let currentPersonaId = 'emp_eng';
let activePhase = 'mvp';

const PHASE_DETAILS = {
  mvp: {
    title: 'Phase 1: MVP — Safe Search & Citations First',
    rationale: 'Product Manager Rule: Earn employee trust before scaling. Prove safe, permission-checked answers with exact file citations on a few high-value sources.',
    items: [
      'Role-Based Login (RBAC) & Department Privacy Boundaries',
      '1 Database Connector (SQL) + Document Upload (PDF/Text/CSV)',
      'Core Pipeline: Parse, Clean, Tag Privacy Level, and Index Embeddings',
      'Search with Exact Proof Citations + Feedback',
      'Basic MCP Tools + Security Audit Log + Token Cost Tracking'
    ]
  },
  v2: {
    title: 'Phase 2: Graphs & Wiki Summaries — Connect the Dots',
    rationale: 'Product Manager Rule: Graphs only work after entity names are clean. Now connect people, vendors, and incidents, and add cheap LLM Wiki cheat sheets.',
    items: [
      'Ontology Rules + Knowledge Graph (Who owns what, which vendor affects what)',
      'Hybrid Search (Meaning + Keywords) + Smart Question Routing',
      'LLM Wiki (Short AI-written summaries cutting token usage by ~80%)',
      'Graph MCP Tools for multi-step relationship questions',
      'Department Helpers (HR, Finance, IT, Operations) sharing ONE platform'
    ]
  },
  v3: {
    title: 'Phase 3: Smart Context, Trust Lineage & Lowest Cost',
    rationale: 'Product Manager Rule: Optimize unit economics and auditable AI actions across the entire company.',
    items: [
      'Context Graph (Learns which files & tables teams use together)',
      'Trust Graph (Tracks freshness, source proof, and human approvals)',
      'Role-Safe Semantic Caching ($0 repeat answers) + Small-Model Routing',
      'Workflow MCP (AI can trigger approved business actions safely)',
      'Cross-Department Research Agent & Executive KPI Dashboards'
    ]
  }
};

const INGEST_PRESETS = {
  ops_sop: {
    title: 'Disaster_Recovery_Playbook.md',
    format: 'markdown',
    department: 'ops',
    sensitivity: 'internal',
    content: `# Failover & Recovery Procedure
If Acme Cloud experiences regional downtime affecting Snowflake DW, IT Department lead Samira Chen initiates DNS failover to secondary cluster within 15 minutes.
# Finance & SLA Credit Claim
Operations Department submits SLA breach evidence to Jordan Patel in Finance Department within 5 business days.`
  },
  it_json: {
    title: 'P1_Gateway_Telemetry.json',
    format: 'json',
    department: 'it',
    sensitivity: 'confidential',
    content: JSON.stringify([
      {
        ticket_id: 'INC-422',
        system: 'VPN Gateway',
        severity: 'P1',
        owner: 'Samira Chen',
        impact: 'Okta SSO token validation spike in EU-West',
        resolution: 'Scaled auth cache and notified Acme Cloud NOC'
      }
    ], null, 2)
  },
  fin_csv: {
    title: 'Q4_SaaS_Spend_Ledger.csv',
    format: 'csv',
    department: 'finance',
    sensitivity: 'restricted',
    content: `vendor,system,department,quarterly_usd,owner
Acme Cloud,Snowflake DW,ops,198500,Jordan Patel
Okta SSO,VPN Gateway,it,82000,Samira Chen
Workday HRMS,HR Portal,hr,108000,Maya Lin`
  }
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function refreshState() {
  appState = await api(`/api/state?personaId=${encodeURIComponent(currentPersonaId)}`);
  renderPersonaSelector();
  renderOverview();
  renderKnowledgeLayers();
  renderMcpInspectorOptions();
  renderAuditLogs();
}

function renderPersonaSelector() {
  const sel = document.getElementById('personaSelect');
  sel.innerHTML = appState.personas
    .map((p) => `<option value="${esc(p.id)}" ${p.id === currentPersonaId ? 'selected' : ''}>${esc(p.name)} — ${esc(p.role)} (${esc(p.department)})</option>`)
    .join('');

  const p = appState.currentPersona;
  document.getElementById('personaSummary').textContent =
    `Allowed Depts: [${p.allowedDepartments.join(', ')}] • Max Privacy Level: ${p.maxSensitivity.toUpperCase()}`;
}

function renderOverview() {
  const s = appState.stats;
  const kpis = [
    { label: 'Files You Can Open / Total', value: `${s.accessibleSourcesCount} / ${s.sourcesCount}`, sub: 'Filtered by your role & department' },
    { label: 'Searchable Text Chunks', value: s.chunksCount, sub: 'Indexed for meaning + keywords' },
    { label: 'Visible Graph Nodes / Links', value: `${s.entitiesCount} / ${s.edgesCount}`, sub: 'Restricted items hidden automatically' },
    { label: 'Short LLM Wiki Summaries', value: s.wikiCount, sub: 'Saves up to ~80% AI token cost' },
    { label: 'Saved Cache Answers / Hits', value: `${s.cacheEntries} / ${s.cacheHits}`, sub: 'Scoped per user role ($0 repeats)' }
  ];

  document.getElementById('kpiGrid').innerHTML = kpis
    .map((k) => `
      <div class="kpi-card">
        <div class="kpi-label">${esc(k.label)}</div>
        <div class="kpi-value">${esc(k.value)}</div>
        <div class="kpi-sub">${esc(k.sub)}</div>
      </div>
    `).join('');

  const ph = PHASE_DETAILS[activePhase];
  document.getElementById('phaseDetail').innerHTML = `
    <h3>${esc(ph.title)}</h3>
    <p class="muted">${esc(ph.rationale)}</p>
    <ul class="mentor-list">
      ${ph.items.map((item) => `<li>${esc(item)}</li>`).join('')}
    </ul>
  `;

  document.getElementById('sourcesTableBody').innerHTML = appState.sources
    .map((src) => {
      const accessBadge = src.access.allowed
        ? `<span class="badge badge-green">ALLOWED</span>`
        : `<span class="badge badge-red" title="${esc(src.access.reason)}">LOCKED</span>`;
      const sensClass = src.sensitivity === 'restricted' ? 'badge-red' : src.sensitivity === 'confidential' ? 'badge-amber' : 'badge-blue';
      return `
        <tr>
          <td><strong>${esc(src.title)}</strong></td>
          <td>${esc(src.source_type)} <span class="muted">(${esc(src.format)})</span></td>
          <td><code>${esc(src.department)}</code></td>
          <td><span class="badge ${sensClass}">${esc(src.sensitivity)}</span></td>
          <td>${esc(src.integration_method)}</td>
          <td>${esc(src.owner)}</td>
          <td>${accessBadge}<div class="muted" style="font-size:11.5px;margin-top:3px;">${esc(src.access.reason)}</div></td>
        </tr>
      `;
    }).join('');
}

function formatPlainFallback(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br>');
}

function renderAnswerHtml(res) {
  if (Array.isArray(res.answerSections) && res.answerSections.length > 0) {
    return res.answerSections.map((sec) => {
      if (sec.kind === 'bullets') {
        return `
          <div class="ans-section">
            <div class="ans-heading">${esc(sec.title)}</div>
            <ul class="ans-list">
              ${(sec.items || []).map((item) => `<li>${esc(item)}</li>`).join('')}
            </ul>
          </div>
        `;
      }
      if (sec.kind === 'note') {
        return `
          <div class="ans-note">
            <strong>${esc(sec.title)}:</strong> ${esc(sec.body)}
          </div>
        `;
      }
      return `
        <div class="ans-section">
          <div class="ans-heading">${esc(sec.title)}</div>
          <p class="ans-body">${esc(sec.body)}</p>
        </div>
      `;
    }).join('');
  }
  return formatPlainFallback(res.answer || '');
}

function renderAgentResult(res) {
  const area = document.getElementById('agentResultArea');
  const costArea = document.getElementById('costComparisonArea');

  const statusBadge = res.status === 'access_blocked'
    ? '<span class="badge badge-red">BLOCKED BY SECURITY</span>'
    : res.cacheHit
      ? '<span class="badge badge-green">REUSED CACHED ANSWER ($0)</span>'
      : '<span class="badge badge-blue">VERIFIED ANSWER</span>';

  const citationsHtml = res.citations.length
    ? res.citations.map((c) => `
        <div class="mini-item">
          <strong>${esc(c.title)}</strong> &mdash; <em>${esc(c.section)}</em>
          <span class="badge badge-blue">match ${esc(c.score)}</span>
          <span class="badge badge-purple">${esc(c.department)} / ${esc(c.sensitivity)}</span>
          <div style="margin-top:5px;color:#334155;">${esc(c.excerpt)}</div>
        </div>
      `).join('')
    : '<div class="muted">No document quotes returned (either blocked by permissions or answered from another path).</div>';

  const mcpHtml = res.mcpTraces.map((m) => `
    <div class="mini-item">
      <code>${esc(m.server)}.${esc(m.tool)}</code>
      <span class="badge ${m.authorized ? 'badge-green' : 'badge-red'}">${m.authorized ? 'ALLOWED' : 'DENIED'}</span>
      <span class="muted">(${m.latencyMs}ms, hidden items=${m.blockedCount})</span>
    </div>
  `).join('');

  area.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap;">
      <div>
        <strong>Helper Used:</strong> <span class="badge badge-purple">${esc(res.routing.agent.name)}</span>
        <strong style="margin-left:8px;">Path Taken:</strong> <code>${esc(res.routing.routeStrategy)}</code>
      </div>
      ${statusBadge}
    </div>

    <div class="answer-box ${res.status === 'access_blocked' ? 'blocked' : ''}">${renderAnswerHtml(res)}</div>

    <div class="sub-block">
      <h4>Security &amp; Quality Check</h4>
      <div><strong>Logged-in User:</strong> ${esc(res.contextEnvelope.userIdentity)} &bull; <strong>Allowed Scope:</strong> <code>${esc(res.contextEnvelope.permissionBoundary)}</code></div>
      <div style="margin-top:4px;"><strong>Leak Check:</strong> ${esc(res.outputValidation.leakageCheck)} &bull; <strong>Approval Proof:</strong> ${esc(res.outputValidation.trustVerified)}</div>
    </div>

    <div class="sub-block">
      <h4>Proof Sources Used (${res.citations.length})</h4>
      <div class="mini-list">${citationsHtml}</div>
    </div>

    <div class="sub-block">
      <h4>Tools Called Behind the Scenes (${res.mcpTraces.length})</h4>
      <div class="mini-list">${mcpHtml}</div>
    </div>
  `;

  const opt = res.optimizedMetrics;
  const naive = res.naiveMetrics;
  costArea.innerHTML = `
    <div class="compare-grid">
      <div class="compare-col">
        <span class="badge badge-red">Basic AI (Naive)</span>
        <h4 style="margin:8px 0;">Reads Everything</h4>
        <div class="metric-line"><span>Chunks Read</span><strong>${naive.chunksScanned} (All)</strong></div>
        <div class="metric-line"><span>Input Tokens</span><strong>${naive.inputTokens}</strong></div>
        <div class="metric-line"><span>Output Tokens</span><strong>${naive.outputTokens}</strong></div>
        <div class="metric-line"><span>AI Model Size</span><strong>Large Model Always</strong></div>
        <div class="metric-line"><span>Est. Speed</span><strong>${naive.estimatedLatencyMs} ms</strong></div>
        <div class="metric-line"><span>Est. Cost / Ask</span><strong>$${naive.estimatedCostUsd.toFixed(5)}</strong></div>
        <div class="metric-line"><span>Privacy Safe?</span><strong style="color:#dc2626;">No (Leak Risk)</strong></div>
      </div>

      <div class="compare-col winner">
        <span class="badge badge-green">Smart Platform</span>
        <h4 style="margin:8px 0;">${res.cacheHit ? 'Cache Hit ($0)' : 'Filtered + Routed'}</h4>
        <div class="metric-line"><span>Chunks Read</span><strong>${opt.chunksScanned} (Top Matches)</strong></div>
        <div class="metric-line"><span>Input Tokens</span><strong>${opt.inputTokens}</strong></div>
        <div class="metric-line"><span>Output Tokens</span><strong>${opt.outputTokens}</strong></div>
        <div class="metric-line"><span>AI Model Size</span><strong>${esc(opt.modelTier)}</strong></div>
        <div class="metric-line"><span>Est. Speed</span><strong>${opt.estimatedLatencyMs} ms</strong></div>
        <div class="metric-line"><span>Est. Cost / Ask</span><strong>$${opt.estimatedCostUsd.toFixed(5)}</strong></div>
        <div class="metric-line"><span>Privacy Safe?</span><strong style="color:#059669;">Yes (Pre-Checked)</strong></div>
      </div>
    </div>
    <div class="savings-banner">
      ${res.cacheHit
        ? `100% AI Cost Saved! Reused cached answer (${Math.round(res.cacheSimilarity * 100)}% question match)`
        : `${res.costSavingsPct}% Cheaper than Basic AI (${naive.totalTokens} → ${opt.totalTokens} tokens)`}
    </div>
  `;
}

function renderPipelineTrace(trace) {
  const area = document.getElementById('pipelineTraceArea');
  const summaryHtml = trace.deduplicated
    ? `<div class="sub-block" style="border-color:#f59e0b;background:#fffbeb;"><strong>Duplicate Skipped (Step 5):</strong> Exact same file already exists as <code>${esc(trace.sourceId)}</code>. We skipped creating new embeddings to save money!</div>`
    : `<div class="sub-block" style="border-color:#10b981;background:#ecfdf5;"><strong>Finished in ${trace.durationMs}ms:</strong> Created ${trace.chunksCreated} searchable chunks, ${trace.entities.length} graph entities, ${trace.edges.length} graph links, and Trust proof <code>${esc(trace.provenanceId)}</code>.</div>`;

  const stagesHtml = trace.stages.map((st) => `
    <div class="stage-item">
      <div class="stage-num">${st.stage}</div>
      <div>
        <strong>${esc(st.name)}</strong>
        <span class="badge ${st.status === 'skipped_unchanged' ? 'badge-amber' : 'badge-green'}" style="margin-left:6px;">${st.status === 'skipped_unchanged' ? 'SKIPPED (DUPLICATE)' : 'DONE'}</span>
        <div class="muted" style="margin:2px 0 0;">${esc(st.detail)}</div>
      </div>
    </div>
  `).join('');

  area.innerHTML = `${summaryHtml}<div class="stage-list">${stagesHtml}</div>`;
}

function renderKnowledgeLayers() {
  const { ontology, knowledgeGraph, llmWiki, contextGraph, trustGraph } = appState;
  const typeColor = new Map(ontology.types.map((t) => [t.name, t.color]));

  document.getElementById('kgLegend').innerHTML = ontology.types
    .map((t) => `<div class="legend-item"><span class="legend-dot" style="background:${esc(t.color)}"></span>${esc(t.name)}</div>`)
    .join('');

  const svg = document.getElementById('kgSvg');
  const entities = knowledgeGraph.entities.slice(0, 18);
  const edges = knowledgeGraph.edges;
  const cx = 380;
  const cy = 220;
  const rx = 275;
  const ry = 155;

  const pos = new Map();
  entities.forEach((ent, idx) => {
    const angle = (idx / Math.max(1, entities.length)) * Math.PI * 2 - Math.PI / 2;
    pos.set(ent.id, {
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle)
    });
  });

  let svgMarkup = '';
  for (const edge of edges) {
    const p1 = pos.get(edge.from_entity_id);
    const p2 = pos.get(edge.to_entity_id);
    if (!p1 || !p2) continue;
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    svgMarkup += `
      <line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="#cbd5e1" stroke-width="1.6" />
      <rect x="${mx - 28}" y="${my - 12}" width="56" height="13" rx="3" fill="#ffffff" fill-opacity="0.9" />
      <text x="${mx}" y="${my - 2}" fill="#475569" font-size="9" font-weight="600" text-anchor="middle">${esc(edge.relation)}</text>
    `;
  }

  for (const ent of entities) {
    const p = pos.get(ent.id);
    const color = typeColor.get(ent.entity_type) || '#2563eb';
    svgMarkup += `
      <g class="kg-node" data-entity-id="${esc(ent.id)}" style="cursor:pointer;">
        <circle cx="${p.x}" cy="${p.y}" r="18" fill="${esc(color)}" fill-opacity="0.18" stroke="${esc(color)}" stroke-width="2.2" />
        <text x="${p.x}" y="${p.y + 31}" fill="#162033" font-size="11" font-weight="700" text-anchor="middle">${esc(ent.name.slice(0, 22))}</text>
      </g>
    `;
  }
  svg.innerHTML = svgMarkup;

  svg.querySelectorAll('.kg-node').forEach((nodeEl) => {
    nodeEl.addEventListener('click', () => {
      const id = nodeEl.getAttribute('data-entity-id');
      const ent = entities.find((e) => e.id === id);
      if (!ent) return;
      const connected = edges.filter((e) => e.from_entity_id === id || e.to_entity_id === id);
      document.getElementById('kgInspector').innerHTML = `
        <h3>${esc(ent.name)}</h3>
        <div style="margin-bottom:8px;">
          <span class="badge badge-blue">${esc(ent.entity_type)}</span>
          <span class="badge badge-purple">${esc(ent.department)} / ${esc(ent.sensitivity)}</span>
        </div>
        <p class="muted">Linked Document Chunk: <code>${esc(ent.source_chunk_id || 'N/A')}</code></p>
        <h4>Connections (${connected.length})</h4>
        <div class="mini-list">
          ${connected.map((c) => `
            <div class="mini-item">
              <strong>${esc(c.from_name)}</strong> &mdash;[<code>${esc(c.relation)}</code>]&rarr; <strong>${esc(c.to_name)}</strong>
              <div class="muted" style="margin-top:2px;">From file: ${esc(c.source_doc_id)} (confidence ${c.confidence})</div>
            </div>
          `).join('') || '<div class="muted">No visible connections for your current user role.</div>'}
        </div>
      `;
    });
  });

  document.getElementById('ontologyList').innerHTML = ontology.rules
    .map((r) => `<div class="mini-item"><code>(${esc(r.source_type)})</code> &mdash;[${esc(r.relation)}]&rarr; <code>(${esc(r.target_type)})</code><div class="muted">${esc(r.description)}</div></div>`)
    .join('');

  document.getElementById('wikiList').innerHTML = llmWiki
    .map((w) => {
      const saved = Math.round((1 - w.token_count / Math.max(1, w.raw_source_tokens)) * 100);
      return `<div class="mini-item"><strong>${esc(w.title)}</strong> <span class="badge badge-green">-${saved}% tokens</span><div style="margin-top:4px;color:#334155;">${esc(w.summary_md)}</div></div>`;
    }).join('');

  const trustItems = trustGraph.slice(0, 4).map((t) => `
    <div class="mini-item">
      <span class="badge badge-green">Verified: ${esc(t.verification_status)}</span>
      <strong>${esc(t.source_doc_id)}</strong>
      <div class="muted">Approved by ${esc(t.approved_by)} &bull; Freshness ${t.freshness_score} &bull; Confidence ${t.confidence}</div>
    </div>
  `).join('');

  const ctxItems = contextGraph.slice(0, 4).map((c) => `
    <div class="mini-item">
      <span class="badge badge-blue">Team Habit</span>
      <strong>${esc(c.actor_role)}</strong> ${esc(c.action_type)} <code>${esc(c.target_id)}</code>
      <div class="muted">Used alongside: ${esc(c.co_used_with)} (${esc(c.workflow_context)})</div>
    </div>
  `).join('');

  document.getElementById('trustContextList').innerHTML = trustItems + ctxItems;
}

function renderMcpInspectorOptions() {
  const serverSel = document.getElementById('mcpServerSelect');
  const toolSel = document.getElementById('mcpToolSelect');
  const currentServer = serverSel.value || appState.mcpCatalog[0].id;

  serverSel.innerHTML = appState.mcpCatalog
    .map((s) => `<option value="${esc(s.id)}" ${s.id === currentServer ? 'selected' : ''}>${esc(s.name)} (${esc(s.stage)})</option>`)
    .join('');

  const updateTools = () => {
    const srv = appState.mcpCatalog.find((s) => s.id === serverSel.value) || appState.mcpCatalog[0];
    toolSel.innerHTML = srv.tools
      .map((t) => `<option value="${esc(t.name)}">${esc(t.name)} — ${esc(t.description.slice(0, 52))}...</option>`)
      .join('');
    updateDefaultArgs();
  };

  const updateDefaultArgs = () => {
    const tool = toolSel.value;
    const defaults = {
      search_knowledge: { query: 'Acme Cloud SLA renewal', topK: 3 },
      get_document: { sourceId: 'doc_hr_comp' },
      read_llm_wiki: { query: 'PTO parental leave' },
      get_ontology_definition: {},
      search_entities: { query: 'Okta' },
      query_knowledge_graph: { entityName: 'Acme Cloud' },
      get_trust_provenance: { sourceId: 'doc_ops_vendor' },
      retrieve_department_context: { domain: 'finance' },
      execute_governed_action: { actionType: 'approve_renewal_hold', targetId: 'CTR-2026-ACME', note: 'Hold pending INC-409' }
    };
    document.getElementById('mcpArgsInput').value = JSON.stringify(defaults[tool] || {}, null, 2);
  };

  if (!serverSel.dataset.bound) {
    serverSel.addEventListener('change', updateTools);
    toolSel.addEventListener('change', updateDefaultArgs);
    serverSel.dataset.bound = '1';
    updateTools();
  }
}

function renderAuditLogs() {
  document.getElementById('auditTableBody').innerHTML = appState.auditLogs
    .map((log) => `
      <tr>
        <td><strong>${esc(log.persona_role)}</strong><div class="muted">${esc(log.department)}</div></td>
        <td><code>${esc(log.mcp_server || log.action)}.${esc(log.tool_name || '')}</code></td>
        <td>${esc(log.target_resource)}</td>
        <td><span class="badge ${log.decision === 'ALLOWED' ? 'badge-green' : 'badge-red'}">${esc(log.decision)}</span></td>
        <td class="muted">${esc(log.reason)}</td>
      </tr>
    `).join('');
}

function setupEventHandlers() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  document.getElementById('personaSelect').addEventListener('change', async (e) => {
    currentPersonaId = e.target.value;
    await refreshState();
  });

  document.querySelectorAll('#phaseButtons .pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('#phaseButtons .pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      activePhase = pill.dataset.phase;
      renderOverview();
    });
  });

  document.querySelectorAll('[data-query]').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.getElementById('queryInput').value = chip.dataset.query;
      document.getElementById('queryForm').requestSubmit();
    });
  });

  document.getElementById('queryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const query = document.getElementById('queryInput').value.trim();
    const useCache = document.getElementById('useCacheToggle').checked;
    try {
      const res = await api('/api/query', {
        method: 'POST',
        body: JSON.stringify({ personaId: currentPersonaId, query, useCache })
      });
      renderAgentResult(res);
      await refreshState();
    } catch (err) {
      alert(err.message);
    }
  });

  document.querySelectorAll('[data-ingest-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = INGEST_PRESETS[btn.dataset.ingestPreset];
      if (!p) return;
      document.getElementById('ingTitle').value = p.title;
      document.getElementById('ingFormat').value = p.format;
      document.getElementById('ingDept').value = p.department;
      document.getElementById('ingSensitivity').value = p.sensitivity;
      document.getElementById('ingContent').value = p.content;
    });
  });

  document.getElementById('ingestForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fmt = document.getElementById('ingFormat').value;
    const payload = {
      personaId: currentPersonaId,
      title: document.getElementById('ingTitle').value,
      format: fmt,
      source_type: fmt === 'csv' ? 'structured' : fmt === 'json' ? 'semi-structured' : 'unstructured',
      department: document.getElementById('ingDept').value,
      sensitivity: document.getElementById('ingSensitivity').value,
      raw_content: document.getElementById('ingContent').value
    };
    try {
      const trace = await api('/api/ingest', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      renderPipelineTrace(trace);
      await refreshState();
    } catch (err) {
      document.getElementById('pipelineTraceArea').innerHTML = `
        <div class="answer-box blocked">${esc(err.message)}</div>
      `;
      await refreshState();
    }
  });

  document.getElementById('mcpForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const args = JSON.parse(document.getElementById('mcpArgsInput').value || '{}');
      const res = await api('/api/mcp/call', {
        method: 'POST',
        body: JSON.stringify({
          personaId: currentPersonaId,
          server: document.getElementById('mcpServerSelect').value,
          tool: document.getElementById('mcpToolSelect').value,
          args
        })
      });
      document.getElementById('mcpOutput').textContent = JSON.stringify(res, null, 2);
      await refreshState();
    } catch (err) {
      document.getElementById('mcpOutput').textContent = `Error: ${err.message}`;
    }
  });

  document.getElementById('resetBtn').addEventListener('click', async () => {
    await api('/api/reset', { method: 'POST' });
    await refreshState();
  });
}

(async function init() {
  setupEventHandlers();
  await refreshState();
})();
