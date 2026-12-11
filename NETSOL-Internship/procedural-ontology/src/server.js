import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuthInfrastructure, createPkcePair, decodeJwt } from './crypto-oidc.js';
import { INCIDENT_REMEDIATION_ONTOLOGY, executeOntologyProcedure } from './ontology.js';
import { buildInteroperableContextBundle } from './context-sharing.js';
import { MCP_RESOURCES, getProtectedResourceMetadata, handleMcpToolCall } from './mcp-servers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data, null, 2));
}

export function createAppServer({ port = 3000 } = {}) {
  const authInfra = createAuthInfrastructure();

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || `localhost:${port}`}`);
    const baseUrl = `http://${req.headers.host || `localhost:${port}`}`;
    const pathname = reqUrl.pathname;

    try {
      // --- RFC 9728 Protected Resource Metadata Endpoints ---
      if (req.method === 'GET' && pathname === '/.well-known/oauth-protected-resource/incidents') {
        return sendJson(res, 200, getProtectedResourceMetadata('incidents', baseUrl));
      }
      if (req.method === 'GET' && pathname === '/.well-known/oauth-protected-resource/billing') {
        return sendJson(res, 200, getProtectedResourceMetadata('billing', baseUrl));
      }

      // --- RFC 8414 Authorization Server Metadata & JWKS ---
      if (req.method === 'GET' && pathname === '/.well-known/oauth-authorization-server') {
        return sendJson(res, 200, {
          issuer: authInfra.AS_ISSUER,
          authorization_endpoint: `${baseUrl}/oauth/authorize`,
          token_endpoint: `${baseUrl}/oauth/token`,
          jwks_uri: `${baseUrl}/jwks.json`,
          response_types_supported: ['code'],
          grant_types_supported: [
            'authorization_code',
            'urn:ietf:params:oauth:grant-type:jwt-bearer',
            'urn:ietf:params:oauth:grant-type:token-exchange',
          ],
          code_challenge_methods_supported: ['S256'],
          scopes_supported: ['incidents:read', 'incidents:write', 'billing:read', 'billing:refund'],
        });
      }
      if (req.method === 'GET' && pathname === '/jwks.json') {
        return sendJson(res, 200, authInfra.getJwks());
      }

      // --- OAuth 2.1 PKCE Helper & Authorize Endpoint ---
      if (req.method === 'GET' && pathname === '/api/pkce/new') {
        return sendJson(res, 200, createPkcePair());
      }

      if (req.method === 'POST' && pathname === '/oauth/authorize') {
        const body = await readJsonBody(req);
        const code = authInfra.createAuthorizationCode({
          clientId: body.client_id || 'mcp-demo-client',
          userId: body.user_id || 'alice@contoso.com',
          scope: body.scope || 'incidents:read',
          resource: body.resource || MCP_RESOURCES.incidents.resourceUri,
          codeChallenge: body.code_challenge,
          codeChallengeMethod: body.code_challenge_method || 'S256',
        });
        return sendJson(res, 200, { code, state: body.state || 'demo-state' });
      }

      // --- Unified OAuth 2.1 / WAG / Enterprise XAA Token Endpoint ---
      if (req.method === 'POST' && pathname === '/oauth/token') {
        const body = await readJsonBody(req);
        const grantType = body.grant_type;

        if (grantType === 'authorization_code') {
          const result = authInfra.exchangeAuthorizationCode({
            code: body.code,
            clientId: body.client_id || 'mcp-demo-client',
            codeVerifier: body.code_verifier,
            resource: body.resource,
          });
          return sendJson(res, result.error ? 400 : 200, result);
        }

        if (grantType === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
          const result = authInfra.exchangeWagGrant({
            assertion: body.assertion,
            resource: body.resource || MCP_RESOURCES.incidents.resourceUri,
            scope: body.scope,
          });
          return sendJson(res, result.error ? 403 : 200, result);
        }

        if (grantType === 'urn:ietf:params:oauth:grant-type:token-exchange') {
          const result = authInfra.exchangeEnterpriseIdJag({
            userId: body.user_id || 'alice@contoso.com',
            targetResource: body.resource || MCP_RESOURCES.incidents.resourceUri,
            requestedScope: body.scope || 'incidents:read',
          });
          return sendJson(res, result.error ? 400 : 200, result);
        }

        return sendJson(res, 400, { error: 'unsupported_grant_type' });
      }

      // --- Claude Managed Agent WAG Endpoints ---
      if (req.method === 'POST' && pathname === '/api/wag/mint') {
        const body = await readJsonBody(req);
        const result = authInfra.mintClaudeWagGrant({
          agentId: body.agent_id || 'agent:claude-managed:triage-42',
          requestedScope: body.scope || 'incidents:read',
          ttlSeconds: body.ttl_seconds || 90,
        });
        return sendJson(res, result.error ? 403 : 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/wag/revoke') {
        const body = await readJsonBody(req);
        const agentId = body.agent_id;
        if (!agentId) return sendJson(res, 400, { error: 'agent_id_required' });
        if (body.restore) authInfra.restoreAgent(agentId);
        else authInfra.revokeAgent(agentId);
        return sendJson(res, 200, {
          agent_id: agentId,
          revoked: authInfra.isAgentRevoked(agentId),
          revokedAgents: authInfra.getRevokedAgents(),
        });
      }

      // --- Remote MCP Resource Server Tool Endpoints ---
      if (req.method === 'POST' && pathname.startsWith('/mcp/') && pathname.endsWith('/tools/call')) {
        const serverId = pathname.split('/')[2];
        const body = await readJsonBody(req);
        const result = handleMcpToolCall({
          serverId,
          toolName: body.tool,
          args: body.arguments || {},
          authHeader: req.headers['authorization'] || '',
          legacyApiKeyHeader: req.headers['x-api-key'] || '',
          humanApproved: Boolean(body.humanApproved),
          allowLegacyApiKeyMode: Boolean(body.allowLegacyApiKeyMode),
          authInfra,
          baseUrl,
        });
        return sendJson(res, result.status, result.body, result.headers || {});
      }

      // --- Decode JWT Inspector Helper ---
      if (req.method === 'POST' && pathname === '/api/jwt/decode') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, decodeJwt(body.token));
      }

      // --- Procedural Ontology Endpoints ---
      if (req.method === 'GET' && pathname === '/api/ontology') {
        return sendJson(res, 200, INCIDENT_REMEDIATION_ONTOLOGY);
      }

      if (req.method === 'POST' && pathname === '/api/ontology/run') {
        const body = await readJsonBody(req);
        const simulateMissingAuth = Boolean(body.simulateMissingAuth);
        const humanApprovedWrite = body.humanApprovedWrite !== false;

        let activeToken = null;
        let stepTokenScope = 'incidents:read';

        const runResult = await executeOntologyProcedure({
          simulateMissingAuth,
          humanApprovedWrite,
          handlers: {
            executeStep: async ({ stepId, gate, tool, simulateMissingAuth: dropAuth }) => {
              if (stepId === 'step:discover_and_fetch_context') {
                const metadata = getProtectedResourceMetadata('incidents', baseUrl);
                return {
                  summary: `Discovered AS via RFC 9728 (${metadata.authorization_servers[0]}) for ${metadata.resource}`,
                  producedStates: ['token_acquired_incidents_read'],
                  data: metadata,
                };
              }

              if (stepId === 'step:diagnose_incident') {
                if (dropAuth) {
                  const err = new Error('401 Unauthorized: Missing Bearer token on MCP call (RFC 9728 triggered)');
                  err.code = '401_unauthorized';
                  throw err;
                }
                if (!activeToken) {
                  const wag = authInfra.mintClaudeWagGrant({
                    agentId: 'agent:claude-managed:ontology-runner',
                    requestedScope: 'incidents:read',
                  });
                  const tok = authInfra.exchangeWagGrant({
                    assertion: wag.wag_jwt,
                    resource: MCP_RESOURCES.incidents.resourceUri,
                    scope: 'incidents:read',
                  });
                  activeToken = tok.access_token;
                }
                const mcpRes = handleMcpToolCall({
                  serverId: 'incidents',
                  toolName: tool.toolName,
                  authHeader: `Bearer ${activeToken}`,
                  authInfra,
                  baseUrl,
                });
                if (mcpRes.status !== 200) {
                  const err = new Error(mcpRes.body.message || 'MCP read call rejected');
                  err.code = mcpRes.body.error;
                  throw err;
                }
                return {
                  summary: `Diagnosed ${mcpRes.body.result.incidentId} (${mcpRes.body.result.symptom}) via WAG token`,
                  producedStates: ['incident_diagnosed'],
                  data: mcpRes.body.result,
                };
              }

              if (stepId === 'step:apply_remediation') {
                // Step-up token for write scope
                const wagWrite = authInfra.mintClaudeWagGrant({
                  agentId: 'agent:claude-managed:ontology-runner',
                  requestedScope: 'incidents:write',
                });
                const tokWrite = authInfra.exchangeWagGrant({
                  assertion: wagWrite.wag_jwt,
                  resource: MCP_RESOURCES.incidents.resourceUri,
                  scope: 'incidents:write',
                });
                stepTokenScope = 'incidents:write';
                const mcpRes = handleMcpToolCall({
                  serverId: 'incidents',
                  toolName: tool.toolName,
                  authHeader: `Bearer ${tokWrite.access_token}`,
                  humanApproved: humanApprovedWrite,
                  authInfra,
                  baseUrl,
                });
                if (mcpRes.status !== 200) {
                  const err = new Error(mcpRes.body.message);
                  err.code = mcpRes.body.error;
                  throw err;
                }
                return {
                  summary: `Restarted ${mcpRes.body.result.worker} after Human Elicitation + ${stepTokenScope} scope`,
                  producedStates: ['remediation_recorded'],
                  data: mcpRes.body.result,
                };
              }

              if (stepId === 'step:export_portable_context') {
                const bundle = buildInteroperableContextBundle({ includeDlpFilter: true });
                return {
                  summary: `Exported Portable Context Bundle; Agent 365 DLP redacted ${bundle.portableBundle.governance.redactedFindings.length} secret/PII patterns`,
                  producedStates: ['context_shared'],
                  data: bundle,
                };
              }

              return { summary: 'Completed' };
            },
            onFallback: async ({ stepId, fallbackNode, error }) => {
              if (stepId === 'step:diagnose_incident' && error.code === '401_unauthorized') {
                const wag = authInfra.mintClaudeWagGrant({
                  agentId: 'agent:claude-managed:ontology-runner',
                  requestedScope: 'incidents:read',
                });
                const tok = authInfra.exchangeWagGrant({
                  assertion: wag.wag_jwt,
                  resource: MCP_RESOURCES.incidents.resourceUri,
                  scope: 'incidents:read',
                });
                activeToken = tok.access_token;
                return {
                  recovered: true,
                  summary: `Executed ${fallbackNode.label}: minted fresh Claude WAG token & retrying step.`,
                };
              }
              return {
                recovered: false,
                summary: `Executed ${fallbackNode.label}: halted pending human approval.`,
              };
            },
          },
        });

        return sendJson(res, 200, runResult);
      }

      // --- Microsoft Interoperable Context Sharing Endpoint ---
      if (req.method === 'POST' && pathname === '/api/context/share') {
        const body = await readJsonBody(req);
        const result = buildInteroperableContextBundle({
          rawNotesWithSensitiveData: body.rawNotes,
          includeDlpFilter: body.includeDlpFilter !== false,
        });
        return sendJson(res, 200, result);
      }

      // --- Audit Log ---
      if (req.method === 'GET' && pathname === '/api/audit') {
        return sendJson(res, 200, {
          revokedAgents: authInfra.getRevokedAgents(),
          events: authInfra.getAuditLog(),
        });
      }

      // --- Static Files ---
      const safePath = pathname === '/' ? '/index.html' : pathname;
      const fullPath = path.resolve(PUBLIC_DIR, `.${safePath}`);
      if (!fullPath.startsWith(PUBLIC_DIR)) {
        return sendJson(res, 403, { error: 'forbidden' });
      }
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const ext = path.extname(fullPath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        return fs.createReadStream(fullPath).pipe(res);
      }

      return sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      return sendJson(res, 500, { error: 'internal_error', message: err.message });
    }
  });

  return { server, authInfra };
}

// Start directly when invoked as main entry point
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const PORT = Number(process.env.PORT || 3000);
  const { server } = createAppServer({ port: PORT });
  server.listen(PORT, () => {
    console.log(`Procedural Ontology & MCP Auth PoC running at http://localhost:${PORT}`);
  });
}
