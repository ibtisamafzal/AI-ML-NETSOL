import { verifyJwt } from './crypto-oidc.js';

/**
 * Simulates two distinct remote MCP Resource Servers to prove per-API auth
 * and RFC 8707 Resource Indicator audience isolation.
 */

export const MCP_RESOURCES = {
  incidents: {
    id: 'incidents',
    resourceUri: 'https://mcp.incidents.local',
    metadataPath: '/.well-known/oauth-protected-resource/incidents',
    tools: {
      get_incident_summary: { requiredScope: 'incidents:read', sensitivity: 'read' },
      restart_worker: { requiredScope: 'incidents:write', sensitivity: 'write', requiresHumanApproval: true },
    },
  },
  billing: {
    id: 'billing',
    resourceUri: 'https://mcp.billing.local',
    metadataPath: '/.well-known/oauth-protected-resource/billing',
    tools: {
      get_invoice: { requiredScope: 'billing:read', sensitivity: 'read' },
      issue_refund: { requiredScope: 'billing:refund', sensitivity: 'write', requiresHumanApproval: true },
    },
  },
};

const LEGACY_SHARED_API_KEY = 'sk-legacy-shared-prod-key-0001';

export function getProtectedResourceMetadata(serverId, baseUrl = 'http://localhost:3000') {
  const srv = MCP_RESOURCES[serverId];
  if (!srv) return null;
  const scopesSupported = [...new Set(Object.values(srv.tools).map((t) => t.requiredScope))];
  return {
    resource: srv.resourceUri,
    authorization_servers: [`${baseUrl}`],
    bearer_methods_supported: ['header'],
    scopes_supported: scopesSupported,
    mcp_supported_auth_flows: ['oauth2.1_pkce', 'wag_rfc7523', 'enterprise_xaa_id_jag'],
  };
}

export function handleMcpToolCall({
  serverId,
  toolName,
  args = {},
  authHeader = '',
  legacyApiKeyHeader = '',
  humanApproved = false,
  allowLegacyApiKeyMode = false,
  authInfra,
  baseUrl = 'http://localhost:3000',
}) {
  const srv = MCP_RESOURCES[serverId];
  if (!srv) {
    return { status: 404, body: { error: 'unknown_mcp_server' } };
  }
  const toolSpec = srv.tools[toolName];
  if (!toolSpec) {
    return { status: 404, body: { error: 'unknown_tool', availableTools: Object.keys(srv.tools) } };
  }

  // Legacy Static API-Key Demo Mode (shows the anti-pattern!)
  if (allowLegacyApiKeyMode && legacyApiKeyHeader) {
    if (legacyApiKeyHeader === LEGACY_SHARED_API_KEY) {
      return {
        status: 200,
        body: {
          ok: true,
          warning:
            'LEGACY API KEY ACCEPTED: Notice there is NO audience isolation, NO per-agent attribution, and full write access across ALL servers!',
          authMode: 'legacy_static_api_key',
          actor: 'unknown (shared service key)',
          server: srv.resourceUri,
          tool: toolName,
          result: executeSimulatedTool(serverId, toolName, args),
        },
      };
    }
    return { status: 401, body: { error: 'invalid_api_key' } };
  }

  // Standard MCP OAuth 2.1 / WAG Resource Server Enforcement
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    const metadataUrl = `${baseUrl}${srv.metadataPath}`;
    return {
      status: 401,
      headers: {
        'WWW-Authenticate': `Bearer resource_metadata="${metadataUrl}", scope="${toolSpec.requiredScope}"`,
      },
      body: {
        error: 'unauthorized',
        phase: 'AuthN',
        message: 'Missing Bearer token. Discover Authorization Server via WWW-Authenticate resource_metadata (RFC 9728).',
        wwwAuthenticate: `Bearer resource_metadata="${metadataUrl}", scope="${toolSpec.requiredScope}"`,
      },
    };
  }

  const token = authHeader.slice('Bearer '.length).trim();

  // 1. AuthN: Verify cryptographic signature, expiration, and issuer
  const verification = verifyJwt(token, authInfra.asKey.publicKey, {
    expectedIssuer: authInfra.AS_ISSUER,
    expectedAudience: srv.resourceUri,
  });

  if (!verification.valid) {
    return {
      status: verification.status,
      headers:
        verification.status === 401
          ? {
              'WWW-Authenticate': `Bearer resource_metadata="${baseUrl}${srv.metadataPath}", error="${verification.code}"`,
            }
          : {},
      body: {
        error: verification.code,
        phase: verification.status === 401 ? 'AuthN' : 'AuthZ (RFC 8707 Audience)',
        message: verification.reason,
        expectedAudience: srv.resourceUri,
      },
    };
  }

  const claims = verification.payload;

  // Check per-agent revocation even for already-issued WAG tokens (defense-in-depth)
  if (claims.auth_method === 'wag_rfc7523' && authInfra.isAgentRevoked(claims.sub)) {
    return {
      status: 403,
      body: {
        error: 'agent_revoked',
        phase: 'AuthZ (WAG Revocation)',
        message: `Agent "${claims.sub}" has been revoked.`,
      },
    };
  }

  // 2. AuthZ: Enforce least-privilege tool scope
  const grantedScopes = String(claims.scope || '')
    .split(/\s+/)
    .filter(Boolean);
  if (!grantedScopes.includes(toolSpec.requiredScope)) {
    return {
      status: 403,
      body: {
        error: 'insufficient_scope',
        phase: 'AuthZ (Scope Enforcement)',
        message: `Tool "${toolName}" requires scope "${toolSpec.requiredScope}", but token only carries [${grantedScopes.join(', ')}].`,
        requiredScope: toolSpec.requiredScope,
        grantedScopes,
      },
    };
  }

  // 3. AuthZ Step-Up: Human-in-the-Loop Elicitation for write tools
  if (toolSpec.requiresHumanApproval && !humanApproved) {
    return {
      status: 403,
      body: {
        error: 'human_elicitation_required',
        phase: 'AuthZ (Step-Up Human Elicitation)',
        message: `Write tool "${toolName}" requires explicit Human-in-the-Loop approval before execution.`,
      },
    };
  }

  return {
    status: 200,
    body: {
      ok: true,
      authMode: claims.auth_method,
      phase: 'AuthN + AuthZ Verified',
      actor: claims.sub,
      delegatedBy: claims.act?.sub || null,
      audience: claims.aud,
      grantedScopes,
      server: srv.resourceUri,
      tool: toolName,
      result: executeSimulatedTool(serverId, toolName, args),
    },
  };
}

function executeSimulatedTool(serverId, toolName, args) {
  if (serverId === 'incidents' && toolName === 'get_incident_summary') {
    return {
      incidentId: args.incidentId || 'INC-2026-409',
      service: 'checkout-worker-pod-7',
      severity: 'SEV-2',
      symptom: 'OOM spike after batch retry surge',
      recommendedAction: 'restart_worker',
    };
  }
  if (serverId === 'incidents' && toolName === 'restart_worker') {
    return {
      worker: args.worker || 'checkout-worker-pod-7',
      action: 'graceful_restart',
      status: 'healthy',
    };
  }
  if (serverId === 'billing' && toolName === 'get_invoice') {
    return {
      invoiceId: args.invoiceId || 'INV-8812',
      amountUsd: 149.0,
      status: 'paid',
    };
  }
  if (serverId === 'billing' && toolName === 'issue_refund') {
    return {
      invoiceId: args.invoiceId || 'INV-8812',
      refundedUsd: args.amountUsd || 149.0,
      status: 'refund_scheduled',
    };
  }
  return { executed: true };
}
