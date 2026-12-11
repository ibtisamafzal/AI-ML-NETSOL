import crypto from 'node:crypto';

/**
 * Cryptographic & OAuth 2.1 / PKCE / WAG / XAA primitives using Node.js built-in crypto.
 * Uses real RSA-2048 (RS256) keypairs so every JWT signature can be inspected and verified.
 */

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function generateRsaKeyPair(kid) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const jwk = crypto.createPublicKey(publicKey).export({ format: 'jwk' });
  return {
    kid,
    publicKey,
    privateKey,
    jwk: { ...jwk, kid, alg: 'RS256', use: 'sig' },
  };
}

export function signJwt(payload, keyPair, extraHeaders = {}) {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: keyPair.kid,
    ...extraHeaders,
  };
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = {
    iat: now,
    jti: crypto.randomUUID(),
    ...payload,
  };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  const signature = signer.sign(keyPair.privateKey);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export function decodeJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT: expected 3 dot-separated segments');
  }
  return {
    header: JSON.parse(base64UrlDecode(parts[0])),
    payload: JSON.parse(base64UrlDecode(parts[1])),
    signingInput: `${parts[0]}.${parts[1]}`,
    signature: parts[2],
  };
}

export function verifyJwt(token, publicKeyPem, options = {}) {
  const { expectedAudience, expectedIssuer } = options;
  const decoded = decodeJwt(token);
  const { payload, signingInput, signature } = decoded;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(signingInput);
  const sigBuf = Buffer.from(
    signature.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (signature.length % 4)) % 4),
    'base64'
  );
  const validSig = verifier.verify(publicKeyPem, sigBuf);
  if (!validSig) {
    return { valid: false, code: 'invalid_signature', status: 401, reason: 'JWT signature verification failed' };
  }

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === 'number' && payload.exp < now) {
    return { valid: false, code: 'token_expired', status: 401, reason: 'JWT access token has expired' };
  }

  if (expectedIssuer && payload.iss !== expectedIssuer) {
    return {
      valid: false,
      code: 'invalid_issuer',
      status: 401,
      reason: `Expected issuer "${expectedIssuer}", got "${payload.iss}"`,
    };
  }

  if (expectedAudience) {
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audiences.includes(expectedAudience)) {
      return {
        valid: false,
        code: 'invalid_audience',
        status: 403,
        reason: `RFC 8707 Audience Mismatch: token aud="${audiences.join(',')}" cannot access resource="${expectedAudience}"`,
      };
    }
  }

  return { valid: true, header: decoded.header, payload };
}

// PKCE helpers (RFC 7636 / OAuth 2.1 mandatory S256)
export function createPkcePair() {
  const verifier = base64UrlEncode(crypto.randomBytes(32));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge, method: 'S256' };
}

export function verifyPkceS256(verifier, expectedChallenge) {
  if (!verifier || !expectedChallenge) return false;
  const computed = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(expectedChallenge));
}

/**
 * Identity & Authorization Server state for the PoC.
 * Models:
 *  - Authorization Server (IdP / Entra / Okta)
 *  - Claude Managed Agents Workload Identity Provider (WAG)
 *  - PKCE Authorization Codes
 *  - Per-agent revocation list
 */
export function createAuthInfrastructure() {
  const asKey = generateRsaKeyPair('as-key-2026-1');
  const wagKey = generateRsaKeyPair('claude-wag-key-2026-1');
  const entraKey = generateRsaKeyPair('entra-xaa-key-2026-1');

  const authCodes = new Map();
  const revokedAgents = new Set();
  const auditLog = [];

  const AS_ISSUER = 'https://auth.mcp-demo.local';
  const WAG_ISSUER = 'https://workload.claude-agents.local';
  const ENTRA_ISSUER = 'https://login.microsoftonline.com/demo-tenant/v2.0';

  function recordAudit(event) {
    auditLog.unshift({ ts: new Date().toISOString(), ...event });
    if (auditLog.length > 50) auditLog.pop();
  }

  function createAuthorizationCode({ clientId, userId, scope, resource, codeChallenge, codeChallengeMethod }) {
    if (codeChallengeMethod !== 'S256' || !codeChallenge) {
      throw new Error('OAuth 2.1 requires PKCE with code_challenge_method=S256');
    }
    const code = `ac_${base64UrlEncode(crypto.randomBytes(18))}`;
    authCodes.set(code, {
      clientId,
      userId,
      scope,
      resource,
      codeChallenge,
      createdAt: Date.now(),
      used: false,
    });
    recordAudit({ type: 'oauth_authorize', actor: userId, clientId, resource, scope });
    return code;
  }

  function exchangeAuthorizationCode({ code, clientId, codeVerifier, resource }) {
    const entry = authCodes.get(code);
    if (!entry || entry.used) {
      return { error: 'invalid_grant', error_description: 'Authorization code missing, expired, or already used' };
    }
    entry.used = true;
    if (entry.clientId !== clientId) {
      return { error: 'invalid_client', error_description: 'client_id mismatch' };
    }
    if (resource && entry.resource && resource !== entry.resource) {
      return { error: 'invalid_target', error_description: 'RFC 8707 resource mismatch on token exchange' };
    }
    if (!verifyPkceS256(codeVerifier, entry.codeChallenge)) {
      return { error: 'invalid_grant', error_description: 'PKCE S256 code_verifier check failed' };
    }

    const accessToken = signJwt(
      {
        iss: AS_ISSUER,
        sub: entry.userId,
        aud: entry.resource,
        scope: entry.scope,
        client_id: entry.clientId,
        auth_method: 'oauth2.1_pkce',
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      asKey
    );

    recordAudit({
      type: 'oauth_token_issued',
      actor: entry.userId,
      resource: entry.resource,
      scope: entry.scope,
      method: 'oauth2.1_pkce',
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 300,
      scope: entry.scope,
      resource: entry.resource,
    };
  }

  /**
   * Claude Agent WAG (Workload Authorization Grant) - mint short-lived workload grant JWT
   */
  function mintClaudeWagGrant({ agentId, tenantId = 'org-acme', requestedScope = 'incidents:read', ttlSeconds = 90 }) {
    if (revokedAgents.has(agentId)) {
      return { error: 'agent_revoked', error_description: `Agent "${agentId}" has been revoked by policy` };
    }
    const wagJwt = signJwt(
      {
        iss: WAG_ISSUER,
        sub: agentId,
        aud: `${AS_ISSUER}/oauth/token`,
        tenant_id: tenantId,
        workload_platform: 'claude-managed-agents',
        intended_scope: requestedScope,
        exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      },
      wagKey,
      { typ: 'wag+jwt' }
    );
    recordAudit({ type: 'wag_minted', actor: agentId, ttlSeconds, intended_scope: requestedScope });
    return { wag_jwt: wagJwt, agent_id: agentId, expires_in: ttlSeconds };
  }

  /**
   * Exchange a Claude WAG JWT (RFC 7523 jwt-bearer) for a scoped MCP Resource Server token
   */
  function exchangeWagGrant({ assertion, resource, scope }) {
    const check = verifyJwt(assertion, wagKey.publicKey, {
      expectedIssuer: WAG_ISSUER,
      expectedAudience: `${AS_ISSUER}/oauth/token`,
    });
    if (!check.valid) {
      return { error: check.code, error_description: check.reason };
    }
    const agentId = check.payload.sub;
    if (revokedAgents.has(agentId)) {
      recordAudit({ type: 'wag_exchange_blocked', actor: agentId, reason: 'revoked' });
      return {
        error: 'access_denied',
        error_description: `WAG rejected: agent "${agentId}" was individually revoked (other agents unaffected)`,
      };
    }

    const grantedScope = scope || check.payload.intended_scope;
    const accessToken = signJwt(
      {
        iss: AS_ISSUER,
        sub: agentId,
        act: { sub: 'claude-managed-agents-runtime' },
        aud: resource,
        scope: grantedScope,
        auth_method: 'wag_rfc7523',
        exp: Math.floor(Date.now() / 1000) + 180,
      },
      asKey
    );

    recordAudit({
      type: 'wag_token_issued',
      actor: agentId,
      resource,
      scope: grantedScope,
      method: 'wag_rfc7523',
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 180,
      scope: grantedScope,
      resource,
      agent_id: agentId,
    };
  }

  /**
   * Enterprise-Managed Authorization (XAA / ID-JAG) + Downstream API Token Exchange (RFC 8693)
   */
  function exchangeEnterpriseIdJag({ userId, targetResource, requestedScope }) {
    // Step 1: Entra / Corporate IdP issues an ID-JAG assertion
    const idJag = signJwt(
      {
        iss: ENTRA_ISSUER,
        sub: userId,
        aud: `${AS_ISSUER}/oauth/token`,
        resource: targetResource,
        scope: requestedScope,
        enterprise_policy: 'xaa-zero-touch-approved',
        exp: Math.floor(Date.now() / 1000) + 60,
      },
      entraKey,
      { typ: 'oauth-id-jag+jwt' }
    );

    // Step 2: MCP Authorization Server verifies ID-JAG and mints scoped resource token
    const check = verifyJwt(idJag, entraKey.publicKey, {
      expectedIssuer: ENTRA_ISSUER,
      expectedAudience: `${AS_ISSUER}/oauth/token`,
    });
    if (!check.valid) {
      return { error: check.code, error_description: check.reason };
    }

    const accessToken = signJwt(
      {
        iss: AS_ISSUER,
        sub: userId,
        aud: targetResource,
        scope: requestedScope,
        auth_method: 'enterprise_xaa_id_jag',
        exp: Math.floor(Date.now() / 1000) + 240,
      },
      asKey
    );

    recordAudit({
      type: 'xaa_token_issued',
      actor: userId,
      resource: targetResource,
      scope: requestedScope,
      method: 'enterprise_xaa_id_jag',
    });

    return { id_jag: idJag, access_token: accessToken, token_type: 'Bearer', resource: targetResource, scope: requestedScope };
  }

  function revokeAgent(agentId) {
    revokedAgents.add(agentId);
    recordAudit({ type: 'agent_revoked', actor: agentId });
  }

  function restoreAgent(agentId) {
    revokedAgents.delete(agentId);
    recordAudit({ type: 'agent_restored', actor: agentId });
  }

  return {
    AS_ISSUER,
    WAG_ISSUER,
    ENTRA_ISSUER,
    asKey,
    wagKey,
    entraKey,
    createAuthorizationCode,
    exchangeAuthorizationCode,
    mintClaudeWagGrant,
    exchangeWagGrant,
    exchangeEnterpriseIdJag,
    revokeAgent,
    restoreAgent,
    isAgentRevoked: (agentId) => revokedAgents.has(agentId),
    getRevokedAgents: () => [...revokedAgents],
    getAuditLog: () => auditLog,
    getJwks: () => ({ keys: [asKey.jwk, wagKey.jwk, entraKey.jwk] }),
  };
}
