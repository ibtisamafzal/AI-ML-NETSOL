/**
 * Microsoft Interoperable Context + Agent 365 / Purview DLP Governance PoC
 *
 * Demonstrates:
 *  1. Portable Context (AGENTS.md, Skills, MCP tool manifests, sanitized artifacts)
 *  2. Private Context Isolation (personal chat history, user memory weights, credentials)
 *  3. Agent 365 / Purview DLP Sensitive Information Type (SIT) scanning & redaction
 */

const DLP_RULES = [
  { name: 'API_KEY_SECRET', regex: /\b(?:sk-[a-zA-Z0-9_-]{8,}|api[_-]?key\s*[:=]\s*[^\s,;]+)/gi, replacement: '[REDACTED:API_KEY]' },
  { name: 'BEARER_TOKEN', regex: /Bearer\s+[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/gi, replacement: 'Bearer [REDACTED:JWT]' },
  { name: 'SSN_PII', regex: /\b\d{3}-\d{2}-\d{4}\b/g, replacement: '[REDACTED:SSN_PII]' },
  { name: 'PRIVATE_EMAIL', regex: /\b[a-zA-Z0-9._%+-]+@private-internal\.local\b/gi, replacement: '[REDACTED:INTERNAL_EMAIL]' },
];

export function redactSensitiveText(text) {
  let sanitized = String(text || '');
  const detections = [];
  for (const rule of DLP_RULES) {
    const matches = sanitized.match(rule.regex);
    if (matches && matches.length > 0) {
      detections.push({ rule: rule.name, count: matches.length });
      sanitized = sanitized.replace(rule.regex, rule.replacement);
    }
  }
  return { sanitized, detections };
}

export function buildInteroperableContextBundle({
  sourcePlatform = 'Microsoft Copilot Studio (Work IQ)',
  targetPlatform = 'Anthropic Claude Managed Agents',
  incidentSummary = 'Checkout worker pod-7 experienced memory spike; restarted with scoped incidents:write token.',
  rawNotesWithSensitiveData = 'Operator note: called with sk-live-998877665544, customer SSN 123-45-6789 reported timeout, escalate to alice@private-internal.local.',
  privateChatTranscript = [
    { role: 'user', text: 'Hey Copilot, remember I prefer terse summaries and my personal VPN PIN is 8841.' },
    { role: 'assistant', text: 'Got it, keeping your personal preference private.' },
  ],
  includeDlpFilter = true,
}) {
  const dlpResult = includeDlpFilter
    ? redactSensitiveText(rawNotesWithSensitiveData)
    : { sanitized: rawNotesWithSensitiveData, detections: [] };

  const portableBundle = {
    schema: 'https://interoperable-context.org/schemas/v1/context-bundle.json',
    exportedAt: new Date().toISOString(),
    sourcePlatform,
    targetPlatform,
    governance: {
      framework: 'Microsoft Agent 365 + Entra Agent ID + Purview DLP',
      dlpFilterApplied: includeDlpFilter,
      redactedFindings: dlpResult.detections,
      privateContextStripped: true,
    },
    portable: {
      agentsMd: [
        '# AGENTS.md (Portable Project Instructions)',
        '- Follow Procedural Ontology `proc:CrossOrgIncidentRemediation`.',
        '- Never use static API keys; discover auth via RFC 9728 and bind tokens with RFC 8707.',
        '- Require Human-in-the-Loop elicitation before invoking `restart_worker`.',
      ].join('\n'),
      proceduralSkill: {
        id: 'skill:incident-remediation',
        entryStep: 'step:discover_and_fetch_context',
        requiredTools: ['get_incident_summary', 'restart_worker'],
      },
      mcpManifest: {
        server: 'https://mcp.incidents.local',
        authStandard: 'OAuth 2.1 + PKCE / WAG (RFC 7523)',
        protectedResourceMetadata: 'https://mcp.incidents.local/.well-known/oauth-protected-resource',
      },
      sharedArtifact: {
        title: 'Sanitized Incident Summary',
        summary: incidentSummary,
        operatorNotes: dlpResult.sanitized,
      },
    },
  };

  const withheldPrivateContext = {
    classification: 'PRIVATE_LOCAL_ONLY',
    reason: 'Protected under Interoperable Context privacy boundary & Agent 365 DLP',
    excludedItems: [
      `Personal chat transcript (${privateChatTranscript.length} messages, contains personal preferences/VPN PIN)`,
      ...dlpResult.detections.map((d) => `Stripped ${d.count}x ${d.rule} from shared notes`),
    ],
  };

  return {
    portableBundle,
    withheldPrivateContext,
  };
}
