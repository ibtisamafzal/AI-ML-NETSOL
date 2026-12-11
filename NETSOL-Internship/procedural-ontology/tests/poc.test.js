import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server.js';
import { createPkcePair, decodeJwt } from '../src/crypto-oidc.js';

async function withServer(fn) {
  const { server } = createAppServer({ port: 0 });
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const base = `http://localhost:${port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('RFC 9728 discovery challenge & metadata', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/mcp/incidents/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'get_incident_summary' }),
    });
    assert.equal(res.status, 401);
    const wwwAuth = res.headers.get('www-authenticate');
    assert.match(wwwAuth, /resource_metadata=/);

    const meta = await fetch(`${base}/.well-known/oauth-protected-resource/incidents`).then((r) => r.json());
    assert.equal(meta.resource, 'https://mcp.incidents.local');
    assert.ok(meta.authorization_servers.length > 0);
  });
});

test('OAuth 2.1 + PKCE + RFC 8707 prevents cross-API token replay', async () => {
  await withServer(async (base) => {
    const pkce = createPkcePair();
    const auth = await fetch(`${base}/oauth/authorize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'test-client',
        user_id: 'alice@contoso.com',
        scope: 'billing:read',
        resource: 'https://mcp.billing.local',
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
      }),
    }).then((r) => r.json());

    const tok = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: auth.code,
        client_id: 'test-client',
        code_verifier: pkce.verifier,
        resource: 'https://mcp.billing.local',
      }),
    }).then((r) => r.json());

    const claims = decodeJwt(tok.access_token).payload;
    assert.equal(claims.aud, 'https://mcp.billing.local');

    const okBilling = await fetch(`${base}/mcp/billing/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok.access_token}` },
      body: JSON.stringify({ tool: 'get_invoice' }),
    });
    assert.equal(okBilling.status, 200);

    // Replay on Incidents MCP server MUST fail with 403 invalid_audience
    const replayIncidents = await fetch(`${base}/mcp/incidents/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok.access_token}` },
      body: JSON.stringify({ tool: 'get_incident_summary' }),
    });
    assert.equal(replayIncidents.status, 403);
    const replayBody = await replayIncidents.json();
    assert.equal(replayBody.error, 'invalid_audience');
  });
});

test('Claude WAG (RFC 7523) supports surgical single-agent revocation', async () => {
  await withServer(async (base) => {
    const mint42 = await fetch(`${base}/api/wag/mint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent_id: 'agent:claude-managed:triage-42', scope: 'incidents:read' }),
    }).then((r) => r.json());

    const mint43 = await fetch(`${base}/api/wag/mint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent_id: 'agent:claude-managed:triage-43', scope: 'incidents:read' }),
    }).then((r) => r.json());

    const tok42 = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: mint42.wag_jwt,
        resource: 'https://mcp.incidents.local',
      }),
    }).then((r) => r.json());

    const tok43 = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: mint43.wag_jwt,
        resource: 'https://mcp.incidents.local',
      }),
    }).then((r) => r.json());

    // Revoke ONLY agent 42
    await fetch(`${base}/api/wag/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent_id: 'agent:claude-managed:triage-42', restore: false }),
    });

    const call42 = await fetch(`${base}/mcp/incidents/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok42.access_token}` },
      body: JSON.stringify({ tool: 'get_incident_summary' }),
    });
    assert.equal(call42.status, 403);

    const call43 = await fetch(`${base}/mcp/incidents/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok43.access_token}` },
      body: JSON.stringify({ tool: 'get_incident_summary' }),
    });
    assert.equal(call43.status, 200);
  });
});

test('Enterprise XAA (ID-JAG) token exchange & step-up human elicitation', async () => {
  await withServer(async (base) => {
    const xaa = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        user_id: 'bob@contoso.com',
        resource: 'https://mcp.incidents.local',
        scope: 'incidents:write',
      }),
    }).then((r) => r.json());

    assert.ok(xaa.id_jag);
    assert.ok(xaa.access_token);

    // Without humanApproved=true, write tool fails with 403 human_elicitation_required
    const denied = await fetch(`${base}/mcp/incidents/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${xaa.access_token}` },
      body: JSON.stringify({ tool: 'restart_worker', humanApproved: false }),
    });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error, 'human_elicitation_required');

    // With humanApproved=true, succeeds
    const allowed = await fetch(`${base}/mcp/incidents/tools/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${xaa.access_token}` },
      body: JSON.stringify({ tool: 'restart_worker', humanApproved: true }),
    });
    assert.equal(allowed.status, 200);
  });
});

test('Procedural Ontology recovers from simulated 401 and enforces AuthGates', async () => {
  await withServer(async (base) => {
    const run = await fetch(`${base}/api/ontology/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulateMissingAuth: true, humanApprovedWrite: true }),
    }).then((r) => r.json());

    assert.ok(run.trace.some((t) => t.status === 'failed_triggered_fallback'));
    assert.ok(run.trace.some((t) => t.status === 'fallback_recovered'));
    assert.ok(run.completedStates.includes('context_shared'));
  });
});

test('Microsoft Interoperable Context + Agent 365 DLP strips secrets and PII', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/context/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawNotes: 'Used sk-live-secret123456 for SSN 123-45-6789 by bob@private-internal.local',
        includeDlpFilter: true,
      }),
    }).then((r) => r.json());

    const notes = res.portableBundle.portable.sharedArtifact.operatorNotes;
    assert.doesNotMatch(notes, /sk-live-secret123456/);
    assert.doesNotMatch(notes, /123-45-6789/);
    assert.doesNotMatch(notes, /bob@private-internal\.local/);
    assert.ok(res.withheldPrivateContext.excludedItems.length >= 2);
  });
});
