import { createAppServer } from './server.js';
import { createPkcePair, decodeJwt } from './crypto-oidc.js';

/**
 * Self-contained CLI walkthrough demonstrating every task in the PoC against real local HTTP endpoints.
 */
async function runCliDemo() {
  const { server } = createAppServer({ port: 0 });
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const base = `http://localhost:${port}`;

  console.log('=== Procedural Ontology & MCP Auth PoC (CLI Walkthrough) ===\n');

  try {
    // 1. Unauthenticated MCP call -> 401 + RFC 9728 discovery
    console.log('1) Calling Incidents MCP server without token...');
    const r401 = await fetch(`${base}/mcp/incidents/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'get_incident_summary' }),
    });
    console.log(`   Status: ${r401.status}, WWW-Authenticate: ${r401.headers.get('www-authenticate')}`);

    // 2. OAuth 2.1 + PKCE + RFC 8707 Audience Binding
    console.log('\n2) Running OAuth 2.1 + PKCE (S256) bound to https://mcp.billing.local...');
    const pkce = createPkcePair();
    const authRes = await fetch(`${base}/oauth/authorize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'mentor-cli',
        user_id: 'learner@contoso.com',
        scope: 'billing:read',
        resource: 'https://mcp.billing.local',
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
      }),
    }).then((r) => r.json());

    const tokenRes = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: authRes.code,
        client_id: 'mentor-cli',
        code_verifier: pkce.verifier,
        resource: 'https://mcp.billing.local',
      }),
    }).then((r) => r.json());

    console.log('   Issued JWT claims:', JSON.stringify(decodeJwt(tokenRes.access_token).payload));

    const replayRes = await fetch(`${base}/mcp/incidents/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenRes.access_token}` },
      body: JSON.stringify({ tool: 'get_incident_summary' }),
    });
    console.log(`   Replaying billing token against incidents MCP -> HTTP ${replayRes.status}:`, await replayRes.json());

    // 3. Claude WAG (Workload Authorization Grant) + Single-Agent Revocation
    console.log('\n3) Minting & Exchanging Claude WAG for agent:claude-managed:triage-42...');
    const wagMint = await fetch(`${base}/api/wag/mint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent_id: 'agent:claude-managed:triage-42', scope: 'incidents:read' }),
    }).then((r) => r.json());

    const wagTok = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: wagMint.wag_jwt,
        resource: 'https://mcp.incidents.local',
        scope: 'incidents:read',
      }),
    }).then((r) => r.json());

    const mcpOk = await fetch(`${base}/mcp/incidents/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${wagTok.access_token}` },
      body: JSON.stringify({ tool: 'get_incident_summary' }),
    }).then((r) => r.json());
    console.log('   MCP Call Result (WAG verified):', mcpOk.result);

    // 4. Procedural Ontology Run with simulated 401 fallback recovery
    console.log('\n4) Executing Procedural Ontology with simulated 401 -> Fallback Recovery...');
    const ontRun = await fetch(`${base}/api/ontology/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulateMissingAuth: true, humanApprovedWrite: true }),
    }).then((r) => r.json());
    for (const step of ontRun.trace) {
      console.log(`   [${step.status}] ${step.label} -> ${step.detail}`);
    }
  } finally {
    server.close();
  }
}

runCliDemo();
