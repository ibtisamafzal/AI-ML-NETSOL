const SLIDES = [
  {
    title: '1. From Fragile Prompts & Static Keys to Governed Agents',
    bullets: [
      '<strong>Task 1 — Procedural Ontology:</strong> Gives agents deterministic workflow guardrails in a typed knowledge graph.',
      '<strong>Task 2 — Next-Gen MCP Auth:</strong> Replaces shared static API keys with OAuth 2.1, per-API audience binding, Microsoft Context Sharing, and Claude WAG.',
      '<strong>Core Thesis:</strong> Production agents need both <em>structural execution rules</em> and <em>cryptographic identity boundaries</em>.',
    ],
    notes: 'Mentor Note: LLMs are probabilistic reasoners. Without a Procedural Ontology and OAuth boundaries, one prompt injection or token leak can trigger unauthorized tool calls.',
  },
  {
    title: '2. Why Vector RAG & Static API Keys Fail Together',
    bullets: [
      '<strong>Vector RAG Memory:</strong> Retrieves text by similarity—cannot enforce step order, preconditions, or error recovery.',
      '<strong>Static API Keys:</strong> Over-scoped, impossible to attribute to a specific user/agent, and revoking one breaks the whole fleet.',
      '<strong>Result:</strong> Coordination drift across agents + confused-deputy security holes.',
    ],
    notes: 'Mentor Note: Imagine an agent finding "Step 4: Restart Production" via vector search before completing "Step 2: Verify AuthGate".',
  },
  {
    title: '3. Procedural Ontology: The Three Pillars of Memory',
    bullets: [
      '<strong>Semantic Memory:</strong> Facts & domain schemas ("What exists").',
      '<strong>Episodic Memory:</strong> Timestamped execution logs ("What happened").',
      '<strong>Procedural Ontology:</strong> Executable graph of <code>Step</code>, <code>AuthGate</code>, <code>MCPTool</code>, <code>FallbackRoutine</code>, and <code>ContextArtifact</code> nodes.',
    ],
    notes: 'Mentor Note: Every sensitive MCP tool node has a mandatory requiresAuth edge pointing to an AuthGate node.',
  },
  {
    title: '4. MCP Authentication: stdio vs. Remote HTTP',
    bullets: [
      '<strong>Local <code>stdio</code> Transport:</strong> Runs as a local subprocess; reads credentials from local env/OS keyring.',
      '<strong>Remote Streamable HTTP Transport:</strong> Multi-tenant & network-exposed; standardizes on <strong>OAuth 2.1</strong>.',
      '<strong>Role Split:</strong> MCP Server = Resource Server (validates tokens); IdP = Authorization Server (issues tokens).',
    ],
    notes: 'Mentor Note: An MCP server must never blindly pass incoming user tokens to downstream APIs—use token exchange instead.',
  },
  {
    title: '5. The Move from API Keys to OAuth 2.1 + Per-API Auth',
    bullets: [
      '<strong>RFC 9728 Discovery:</strong> Unauthenticated MCP call returns <code>401</code> + <code>WWW-Authenticate: Bearer resource_metadata="..."</code>.',
      '<strong>Mandatory PKCE (<code>S256</code>):</strong> Prevents authorization code interception.',
      '<strong>RFC 8707 Resource Indicators:</strong> Binds token <code>aud</code> to one exact API (e.g. <code>mcp.billing.local</code>) so tokens cannot be replayed against <code>mcp.incidents.local</code>.',
      '<strong>RFC 8693 Token Exchange:</strong> Allows an MCP server to acquire narrower downstream API tokens On-Behalf-Of the user.',
    ],
    notes: 'Mentor Note: Try Experiment A in Tab 3 to watch a Billing token fail with 403 invalid_audience when replayed against Incidents.',
  },
  {
    title: '6. Authentication (AuthN) vs. Authorization (AuthZ)',
    bullets: [
      '<strong>AuthN ("Who is calling?"):</strong> Verifies JWT signature, issuer, expiration, and human OIDC or Claude WAG workload identity → fails with <code>401</code>.',
      '<strong>AuthZ ("What may you do?"):</strong> Verifies <code>aud</code> match, tool-level <code>scope</code>, Conditional Access, and <strong>Human-in-the-Loop Elicitation</strong> for writes → fails with <code>403</code>.',
    ],
    notes: 'Mentor Note: Even with a valid token (AuthN passes), calling restart_worker without incidents:write scope or human approval fails at AuthZ (403).',
  },
  {
    title: '7. Microsoft Context Sharing Release (2026)',
    bullets: [
      '<strong>Interoperable Context Initiative (Dec 2026):</strong> Microsoft, OpenAI, NVIDIA & Notion standardizing portable context over <strong>MCP</strong>, <code>AGENTS.md</code>, and Agent Skills.',
      '<strong>Portable vs. Private:</strong> Skills, runbooks & tool manifests travel across vendors; personal chat histories & memories stay private.',
      '<strong>Copilot Studio + Work IQ + Agent 365:</strong> Entra-authenticated MCP/A2A channels + Purview DLP filtering strip secrets/PII before context crosses boundaries.',
    ],
    notes: 'Mentor Note: Try Experiment C in Tab 3 to see Agent 365 DLP redact API keys & SSNs while exporting a portable AGENTS.md bundle.',
  },
  {
    title: '8. Anthropic Claude Agent Release: WAG (Workload Authorization Grant)',
    bullets: [
      '<strong>The Problem:</strong> Autonomous background agents (Claude Managed Agents / Claude Tag) previously shared static service-account keys.',
      '<strong>WAG (<code>draft-carleton-workload-authz-grant</code>):</strong> Platform signs a short-lived JWT per agent instance (e.g., <code>sub: agent:claude-managed:triage-42</code>).',
      '<strong>RFC 7523 Exchange:</strong> Agent exchanges WAG at the Authorization Server for a scoped MCP token. Revoking one agent leaves siblings running!',
    ],
    notes: 'Mentor Note: Try Experiment B in Tab 3 to mint WAG tokens for two sibling agents and surgically revoke only triage-42.',
  },
  {
    title: '9. Putting It All Together: Flow & Sequence Diagrams',
    bullets: [
      '<strong>Procedural Ontology</strong> ensures the agent follows Step → AuthGate → MCPTool → ContextArtifact.',
      '<strong>MCP OAuth 2.1 / WAG / XAA</strong> ensures cryptographic AuthN + per-API AuthZ.',
      '<strong>Interoperable Context + Agent 365</strong> ensures cross-platform collaboration without leaking secrets.',
    ],
    notes: 'Mentor Note: Inspect the Flow Diagram and Sequence Diagram right below this deck!',
  },
  {
    title: '10. Hands-On Lab Guide',
    bullets: [
      'Switch to <strong>Tab 2 (Procedural Ontology)</strong> and run the workflow with simulated 401 failure to observe deterministic fallback recovery.',
      'Switch to <strong>Tab 3 (Live MCP Auth PoC)</strong> to test Legacy API Keys vs. OAuth 2.1 + PKCE, Claude WAG revocation, and Microsoft Context Sharing.',
      'Run <code>npm test</code> in terminal to verify all automated security & ontology assertions.',
    ],
    notes: 'Mentor Note: Every endpoint in this app uses real RSA-2048 signatures and real HTTP status codes.',
  },
];

let currentSlide = 0;

function renderSlide() {
  const s = SLIDES[currentSlide];
  document.getElementById('slideCounter').textContent = `Slide ${currentSlide + 1} / ${SLIDES.length}`;
  document.getElementById('slideStage').innerHTML = `
    <h3>${s.title}</h3>
    <ul>${s.bullets.map((b) => `<li>${b}</li>`).join('')}</ul>
  `;
  document.getElementById('speakerNotes').textContent = s.notes;
  document.getElementById('prevSlide').disabled = currentSlide === 0;
  document.getElementById('nextSlide').disabled = currentSlide === SLIDES.length - 1;
}

function renderSvgDiagrams() {
  document.getElementById('flowDiagramBox').innerHTML = `
    <svg viewBox="0 0 760 360" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Segoe UI, sans-serif" font-size="11">
      <defs>
        <marker id="arr" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
          <path d="M0,0 L0,6 L8,3 z" fill="#7aa2ff"/>
        </marker>
      </defs>
      <rect x="15" y="145" width="105" height="44" rx="8" fill="#1a233d" stroke="#5b8cff"/>
      <text x="67" y="164" fill="#e8eefc" text-anchor="middle" font-weight="bold">Agent +</text>
      <text x="67" y="179" fill="#9aa8cc" text-anchor="middle">Ontology Step</text>

      <polygon points="180,125 235,167 180,209 125,167" fill="#1a233d" stroke="#f59e0b"/>
      <text x="180" y="164" fill="#e8eefc" text-anchor="middle" font-weight="bold">Transport</text>
      <text x="180" y="178" fill="#9aa8cc" text-anchor="middle">Type?</text>

      <rect x="130" y="25" width="105" height="40" rx="8" fill="#131a2e" stroke="#2dd4bf"/>
      <text x="182" y="43" fill="#2dd4bf" text-anchor="middle" font-weight="bold">Local stdio</text>
      <text x="182" y="57" fill="#9aa8cc" text-anchor="middle">Env / Keyring</text>

      <rect x="275" y="140" width="125" height="54" rx="8" fill="#1a233d" stroke="#5b8cff"/>
      <text x="337" y="159" fill="#e8eefc" text-anchor="middle" font-weight="bold">401 → RFC 9728</text>
      <text x="337" y="174" fill="#9aa8cc" text-anchor="middle">Protected Resource</text>
      <text x="337" y="187" fill="#9aa8cc" text-anchor="middle">Metadata Discovery</text>

      <rect x="275" y="25" width="140" height="42" rx="8" fill="#131a2e" stroke="#5b8cff"/>
      <text x="345" y="43" fill="#e8eefc" text-anchor="middle" font-weight="bold">OAuth 2.1 + PKCE</text>
      <text x="345" y="57" fill="#9aa8cc" text-anchor="middle">+ RFC 8707 Resource</text>

      <rect x="275" y="225" width="140" height="42" rx="8" fill="#131a2e" stroke="#a78bfa"/>
      <text x="345" y="243" fill="#e8eefc" text-anchor="middle" font-weight="bold">Claude WAG</text>
      <text x="345" y="257" fill="#9aa8cc" text-anchor="middle">Short JWT (RFC 7523)</text>

      <rect x="275" y="288" width="140" height="42" rx="8" fill="#131a2e" stroke="#2dd4bf"/>
      <text x="345" y="306" fill="#e8eefc" text-anchor="middle" font-weight="bold">Enterprise XAA</text>
      <text x="345" y="320" fill="#9aa8cc" text-anchor="middle">ID-JAG (RFC 8693)</text>

      <rect x="455" y="132" width="135" height="70" rx="8" fill="#1a233d" stroke="#22c55e"/>
      <text x="522" y="152" fill="#22c55e" text-anchor="middle" font-weight="bold">MCP AuthN &amp; AuthZ</text>
      <text x="522" y="168" fill="#e8eefc" text-anchor="middle">1. Sig &amp; Issuer (401)</text>
      <text x="522" y="182" fill="#e8eefc" text-anchor="middle">2. aud &amp; scope (403)</text>
      <text x="522" y="196" fill="#e8eefc" text-anchor="middle">3. Write Elicitation</text>

      <rect x="620" y="132" width="125" height="70" rx="8" fill="#131a2e" stroke="#2dd4bf"/>
      <text x="682" y="153" fill="#2dd4bf" text-anchor="middle" font-weight="bold">Agent 365 DLP</text>
      <text x="682" y="169" fill="#e8eefc" text-anchor="middle">Strip Private/PII</text>
      <text x="682" y="185" fill="#9aa8cc" text-anchor="middle">Export Portable</text>
      <text x="682" y="197" fill="#9aa8cc" text-anchor="middle">Context Bundle</text>

      <line x1="120" y1="167" x2="125" y2="167" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
      <line x1="180" y1="125" x2="180" y2="68" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
      <line x1="235" y1="167" x2="272" y2="167" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
      <line x1="345" y1="140" x2="345" y2="70" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
      <line x1="345" y1="194" x2="345" y2="222" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
      <line x1="415" y1="46" x2="452" y2="145" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
      <line x1="400" y1="167" x2="452" y2="167" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
      <line x1="415" y1="246" x2="452" y2="182" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
      <line x1="415" y1="309" x2="475" y2="205" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
      <line x1="590" y1="167" x2="617" y2="167" stroke="#7aa2ff" stroke-width="1.5" marker-end="url(#arr)"/>
    </svg>
  `;

  document.getElementById('sequenceDiagramBox').innerHTML = `
    <svg viewBox="0 0 760 360" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Segoe UI, sans-serif" font-size="11">
      <defs>
        <marker id="sarr" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
          <path d="M0,0 L0,6 L8,3 z" fill="#2dd4bf"/>
        </marker>
      </defs>
      <!-- Lifelines -->
      <g text-anchor="middle" font-weight="bold">
        <rect x="20" y="12" width="110" height="30" rx="6" fill="#1a233d" stroke="#5b8cff"/><text x="75" y="31" fill="#e8eefc">Copilot Host</text>
        <rect x="165" y="12" width="120" height="30" rx="6" fill="#1a233d" stroke="#f59e0b"/><text x="225" y="31" fill="#e8eefc">Ontology Engine</text>
        <rect x="320" y="12" width="120" height="30" rx="6" fill="#1a233d" stroke="#a78bfa"/><text x="380" y="31" fill="#e8eefc">Claude (WAG)</text>
        <rect x="475" y="12" width="115" height="30" rx="6" fill="#1a233d" stroke="#22c55e"/><text x="532" y="31" fill="#e8eefc">Auth Server</text>
        <rect x="625" y="12" width="115" height="30" rx="6" fill="#1a233d" stroke="#2dd4bf"/><text x="682" y="31" fill="#e8eefc">MCP Server</text>
      </g>
      <g stroke="#2a375e" stroke-dasharray="4 4">
        <line x1="75" y1="42" x2="75" y2="345"/><line x1="225" y1="42" x2="225" y2="345"/>
        <line x1="380" y1="42" x2="380" y2="345"/><line x1="532" y1="42" x2="532" y2="345"/>
        <line x1="682" y1="42" x2="682" y2="345"/>
      </g>
      <!-- Messages -->
      <line x1="75" y1="70" x2="222" y2="70" stroke="#2dd4bf" stroke-width="1.5" marker-end="url(#sarr)"/>
      <text x="148" y="64" fill="#e8eefc" text-anchor="middle">1. Start Procedure</text>

      <line x1="225" y1="100" x2="377" y2="100" stroke="#2dd4bf" stroke-width="1.5" marker-end="url(#sarr)"/>
      <text x="301" y="94" fill="#f59e0b" text-anchor="middle">2. Enforce AuthGate</text>

      <line x1="380" y1="130" x2="679" y2="130" stroke="#2dd4bf" stroke-width="1.5" marker-end="url(#sarr)"/>
      <text x="530" y="124" fill="#e8eefc" text-anchor="middle">3. POST /mcp/tools/call (no token)</text>

      <line x1="682" y1="160" x2="383" y2="160" stroke="#ef4444" stroke-width="1.5" marker-end="url(#sarr)"/>
      <text x="530" y="154" fill="#ef4444" text-anchor="middle">4. 401 + WWW-Authenticate (RFC 9728)</text>

      <line x1="380" y1="195" x2="529" y2="195" stroke="#2dd4bf" stroke-width="1.5" marker-end="url(#sarr)"/>
      <text x="455" y="189" fill="#a78bfa" text-anchor="middle">5. WAG JWT + resource (RFC 7523/8707)</text>

      <line x1="532" y1="225" x2="383" y2="225" stroke="#22c55e" stroke-width="1.5" marker-end="url(#sarr)"/>
      <text x="455" y="219" fill="#22c55e" text-anchor="middle">6. Scoped Token (aud=mcp.incidents)</text>

      <line x1="380" y1="260" x2="679" y2="260" stroke="#2dd4bf" stroke-width="1.5" marker-end="url(#sarr)"/>
      <text x="530" y="254" fill="#e8eefc" text-anchor="middle">7. POST /mcp + Bearer JWT (AuthN+AuthZ)</text>

      <line x1="682" y1="290" x2="228" y2="290" stroke="#22c55e" stroke-width="1.5" marker-end="url(#sarr)"/>
      <text x="455" y="284" fill="#22c55e" text-anchor="middle">8. Tool Output → ContextArtifact</text>

      <line x1="225" y1="325" x2="78" y2="325" stroke="#2dd4bf" stroke-width="1.5" marker-end="url(#sarr)"/>
      <text x="150" y="319" fill="#2dd4bf" text-anchor="middle">9. Agent 365 DLP Portable Bundle</text>
    </svg>
  `;
}

// Tabs
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

document.getElementById('prevSlide').addEventListener('click', () => {
  if (currentSlide > 0) {
    currentSlide -= 1;
    renderSlide();
  }
});
document.getElementById('nextSlide').addEventListener('click', () => {
  if (currentSlide < SLIDES.length - 1) {
    currentSlide += 1;
    renderSlide();
  }
});

// Load Procedural Ontology Graph
async function loadOntology() {
  const ont = await fetch('/api/ontology').then((r) => r.json());
  const container = document.getElementById('ontologyGraphView');
  container.innerHTML = Object.entries(ont.nodes)
    .map(([id, node]) => {
      const edges = ont.edges.filter((e) => e.from === id).map((e) => `<code>${e.rel}</code> → ${e.to}`).join(' | ');
      return `
        <div class="ont-node ${node.type}">
          <strong>[${node.type}]</strong> ${node.label || id} <span class="muted">(${id})</span>
          ${edges ? `<div class="muted" style="margin-top:4px">${edges}</div>` : ''}
        </div>
      `;
    })
    .join('');
}

document.getElementById('btnRunOntology').addEventListener('click', async () => {
  const simulateMissingAuth = document.getElementById('optMissingAuth').checked;
  const humanApprovedWrite = document.getElementById('optHumanApprove').checked;
  const traceEl = document.getElementById('ontologyTrace');
  traceEl.textContent = 'Executing Procedural Ontology...';

  const res = await fetch('/api/ontology/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ simulateMissingAuth, humanApprovedWrite }),
  }).then((r) => r.json());

  traceEl.innerHTML = res.trace
    .map(
      (item) => `
      <div class="trace-item ${item.status}">
        <strong>[${item.status.toUpperCase()}]</strong> ${item.label}
        ${item.gate ? `<div class="muted">AuthGate: ${item.gate}</div>` : ''}
        ${item.tool ? `<div class="muted">MCPTool: ${item.tool}</div>` : ''}
        <div>${item.detail}</div>
      </div>`
    )
    .join('');
});

// Experiment A: API Keys vs OAuth 2.1 + PKCE + RFC 8707
let lastBillingToken = null;

document.getElementById('btnCallNoAuth').addEventListener('click', async () => {
  const res = await fetch('/mcp/incidents/tools/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool: 'get_incident_summary' }),
  });
  const body = await res.json();
  document.getElementById('expAOutput').textContent = JSON.stringify(
    { httpStatus: res.status, wwwAuthenticateHeader: res.headers.get('www-authenticate'), body },
    null,
    2
  );
});

document.getElementById('btnCallLegacyKey').addEventListener('click', async () => {
  const res = await fetch('/mcp/billing/tools/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': 'sk-legacy-shared-prod-key-0001' },
    body: JSON.stringify({ tool: 'issue_refund', allowLegacyApiKeyMode: true }),
  });
  document.getElementById('expAOutput').textContent = JSON.stringify(
    { httpStatus: res.status, body: await res.json() },
    null,
    2
  );
});

document.getElementById('btnRunOAuthBilling').addEventListener('click', async () => {
  const pkce = await fetch('/api/pkce/new').then((r) => r.json());
  const auth = await fetch('/oauth/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: 'web-poc-client',
      user_id: 'alice@contoso.com',
      scope: 'billing:read',
      resource: 'https://mcp.billing.local',
      code_challenge: pkce.challenge,
      code_challenge_method: 'S256',
    }),
  }).then((r) => r.json());

  const tok = await fetch('/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code: auth.code,
      client_id: 'web-poc-client',
      code_verifier: pkce.verifier,
      resource: 'https://mcp.billing.local',
    }),
  }).then((r) => r.json());

  lastBillingToken = tok.access_token;
  document.getElementById('btnReplayOnIncidents').disabled = false;

  const decoded = await fetch('/api/jwt/decode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: lastBillingToken }),
  }).then((r) => r.json());

  const callRes = await fetch('/mcp/billing/tools/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lastBillingToken}` },
    body: JSON.stringify({ tool: 'get_invoice' }),
  });

  document.getElementById('expAOutput').textContent = JSON.stringify(
    {
      step: 'OAuth 2.1 + PKCE (S256) + RFC 8707 bound to https://mcp.billing.local',
      jwtClaims: decoded.payload,
      billingMcpStatus: callRes.status,
      billingMcpResponse: await callRes.json(),
    },
    null,
    2
  );
});

document.getElementById('btnReplayOnIncidents').addEventListener('click', async () => {
  if (!lastBillingToken) return;
  const res = await fetch('/mcp/incidents/tools/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lastBillingToken}` },
    body: JSON.stringify({ tool: 'get_incident_summary' }),
  });
  document.getElementById('expAOutput').textContent = JSON.stringify(
    {
      step: 'Attempted cross-API token replay on https://mcp.incidents.local',
      httpStatus: res.status,
      body: await res.json(),
    },
    null,
    2
  );
});

// Experiment B: Claude WAG
async function runWagForAgent(agentId) {
  const mintRes = await fetch('/api/wag/mint', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent_id: agentId, scope: 'incidents:read' }),
  });
  const mintBody = await mintRes.json();
  if (!mintRes.ok) {
    document.getElementById('expBOutput').textContent = JSON.stringify({ step: 'WAG Mint Rejected', status: mintRes.status, body: mintBody }, null, 2);
    return;
  }

  const tokRes = await fetch('/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: mintBody.wag_jwt,
      resource: 'https://mcp.incidents.local',
      scope: 'incidents:read',
    }),
  });
  const tokBody = await tokRes.json();
  if (!tokRes.ok) {
    document.getElementById('expBOutput').textContent = JSON.stringify({ step: 'WAG Exchange Rejected', status: tokRes.status, body: tokBody }, null, 2);
    return;
  }

  const mcpRes = await fetch('/mcp/incidents/tools/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokBody.access_token}` },
    body: JSON.stringify({ tool: 'get_incident_summary' }),
  });

  document.getElementById('expBOutput').textContent = JSON.stringify(
    {
      agentId,
      wagMintedExpiresIn: mintBody.expires_in,
      mcpHttpStatus: mcpRes.status,
      mcpResponse: await mcpRes.json(),
    },
    null,
    2
  );
}

document.getElementById('btnWagRun42').addEventListener('click', () => runWagForAgent('agent:claude-managed:triage-42'));
document.getElementById('btnWagRun43').addEventListener('click', () => runWagForAgent('agent:claude-managed:triage-43'));
document.getElementById('btnRevoke42').addEventListener('click', async () => {
  const res = await fetch('/api/wag/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent_id: 'agent:claude-managed:triage-42', restore: false }),
  }).then((r) => r.json());
  document.getElementById('expBOutput').textContent = JSON.stringify({ action: 'Revoked triage-42 ONLY', ...res }, null, 2);
});
document.getElementById('btnRestore42').addEventListener('click', async () => {
  const res = await fetch('/api/wag/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent_id: 'agent:claude-managed:triage-42', restore: true }),
  }).then((r) => r.json());
  document.getElementById('expBOutput').textContent = JSON.stringify({ action: 'Restored triage-42', ...res }, null, 2);
});

// Experiment C: Microsoft Context Sharing
document.getElementById('btnShareContext').addEventListener('click', async () => {
  const rawNotes = document.getElementById('rawNotesInput').value;
  const includeDlpFilter = document.getElementById('optDlpFilter').checked;
  const res = await fetch('/api/context/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawNotes, includeDlpFilter }),
  }).then((r) => r.json());
  document.getElementById('expCOutput').textContent = JSON.stringify(res, null, 2);
});

renderSlide();
renderSvgDiagrams();
loadOntology();
