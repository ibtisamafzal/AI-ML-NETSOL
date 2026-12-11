/**
 * Task 1 PoC: Procedural Ontology Graph & Deterministic Execution Engine
 *
 * Models processes, preconditions, AuthGates, MCP tools, ContextArtifacts,
 * and FallbackRoutines as a typed knowledge graph so agents cannot skip
 * authentication or invoke tools out of order.
 */

export const INCIDENT_REMEDIATION_ONTOLOGY = {
  id: 'proc:CrossOrgIncidentRemediation',
  label: 'Cross-Org Incident Remediation',
  version: '2026.12',
  description:
    'Governs how a Copilot Host and Claude Managed Agent diagnose an incident, enforce scoped MCP auth gates, and share sanitized context across platforms.',
  entryStep: 'step:discover_and_fetch_context',
  nodes: {
    'proc:CrossOrgIncidentRemediation': {
      type: 'Procedure',
      label: 'Cross-Org Incident Remediation',
      goal: 'Diagnose production incident, optionally apply fix with step-up auth, and export portable context.',
    },
    'step:discover_and_fetch_context': {
      type: 'Step',
      label: '1. Verify Identity & Discover MCP Server',
      preconditions: ['session_initialized'],
      requiresAuth: 'gate:rfc9728_discovery',
      invokesTool: null,
      nextStep: 'step:diagnose_incident',
      onFailure: 'fallback:refresh_discovery',
    },
    'step:diagnose_incident': {
      type: 'Step',
      label: '2. Read Incident Telemetry via MCP',
      preconditions: ['token_acquired_incidents_read'],
      requiresAuth: 'gate:wag_incidents_read',
      invokesTool: 'tool:incidents.get_summary',
      nextStep: 'step:apply_remediation',
      onFailure: 'fallback:reauthenticate_wag',
    },
    'step:apply_remediation': {
      type: 'Step',
      label: '3. Restart Degraded Service (Write)',
      preconditions: ['incident_diagnosed'],
      requiresAuth: 'gate:stepup_human_elicitation',
      invokesTool: 'tool:incidents.restart_worker',
      nextStep: 'step:export_portable_context',
      onFailure: 'fallback:escalate_to_oncall',
    },
    'step:export_portable_context': {
      type: 'Step',
      label: '4. Filter & Share Portable Context',
      preconditions: ['remediation_recorded'],
      requiresAuth: 'gate:agent365_dlp_policy',
      invokesTool: 'tool:context.export_interoperable',
      producesContext: 'ctx:incident_runbook_bundle',
      nextStep: null,
      onFailure: null,
    },
    'gate:rfc9728_discovery': {
      type: 'AuthGate',
      label: 'RFC 9728 Protected Resource Discovery',
      requiredAudience: 'https://mcp.incidents.local',
      requiredScope: 'incidents:read',
    },
    'gate:wag_incidents_read': {
      type: 'AuthGate',
      label: 'Claude WAG / OAuth 2.1 Token Verification',
      requiredAudience: 'https://mcp.incidents.local',
      requiredScope: 'incidents:read',
    },
    'gate:stepup_human_elicitation': {
      type: 'AuthGate',
      label: 'Step-Up Scope + Human-in-the-Loop Elicitation',
      requiredAudience: 'https://mcp.incidents.local',
      requiredScope: 'incidents:write',
      requiresHumanApproval: true,
    },
    'gate:agent365_dlp_policy': {
      type: 'AuthGate',
      label: 'Microsoft Agent 365 & Purview DLP Filter',
      stripsPrivateContext: true,
    },
    'tool:incidents.get_summary': {
      type: 'MCPTool',
      server: 'https://mcp.incidents.local',
      toolName: 'get_incident_summary',
      sensitivity: 'read',
    },
    'tool:incidents.restart_worker': {
      type: 'MCPTool',
      server: 'https://mcp.incidents.local',
      toolName: 'restart_worker',
      sensitivity: 'write',
    },
    'tool:context.export_interoperable': {
      type: 'MCPTool',
      server: 'https://context.interoperable.local',
      toolName: 'export_context_bundle',
      sensitivity: 'governance',
    },
    'fallback:refresh_discovery': {
      type: 'FallbackRoutine',
      label: 'Fallback: Fetch /.well-known/oauth-protected-resource & retry',
      action: 'DISCOVER_AS_AND_ACQUIRE_TOKEN',
    },
    'fallback:reauthenticate_wag': {
      type: 'FallbackRoutine',
      label: 'Fallback: Mint fresh Claude WAG JWT or escalate if agent revoked',
      action: 'MINT_FRESH_WAG_OR_FAILOVER',
    },
    'fallback:escalate_to_oncall': {
      type: 'FallbackRoutine',
      label: 'Fallback: Pause write action & request Human Elicitation',
      action: 'REQUEST_HUMAN_APPROVAL',
    },
    'ctx:incident_runbook_bundle': {
      type: 'ContextArtifact',
      label: 'Portable Incident Runbook + AGENTS.md',
      classification: 'PORTABLE',
    },
  },
  edges: [
    { from: 'proc:CrossOrgIncidentRemediation', rel: 'hasEntryStep', to: 'step:discover_and_fetch_context' },
    { from: 'step:discover_and_fetch_context', rel: 'requiresAuth', to: 'gate:rfc9728_discovery' },
    { from: 'step:discover_and_fetch_context', rel: 'nextStep', to: 'step:diagnose_incident' },
    { from: 'step:discover_and_fetch_context', rel: 'onFailure', to: 'fallback:refresh_discovery' },
    { from: 'step:diagnose_incident', rel: 'requiresAuth', to: 'gate:wag_incidents_read' },
    { from: 'step:diagnose_incident', rel: 'invokesTool', to: 'tool:incidents.get_summary' },
    { from: 'step:diagnose_incident', rel: 'nextStep', to: 'step:apply_remediation' },
    { from: 'step:diagnose_incident', rel: 'onFailure', to: 'fallback:reauthenticate_wag' },
    { from: 'step:apply_remediation', rel: 'requiresAuth', to: 'gate:stepup_human_elicitation' },
    { from: 'step:apply_remediation', rel: 'invokesTool', to: 'tool:incidents.restart_worker' },
    { from: 'step:apply_remediation', rel: 'nextStep', to: 'step:export_portable_context' },
    { from: 'step:apply_remediation', rel: 'onFailure', to: 'fallback:escalate_to_oncall' },
    { from: 'step:export_portable_context', rel: 'requiresAuth', to: 'gate:agent365_dlp_policy' },
    { from: 'step:export_portable_context', rel: 'invokesTool', to: 'tool:context.export_interoperable' },
    { from: 'step:export_portable_context', rel: 'producesContext', to: 'ctx:incident_runbook_bundle' },
  ],
};

/**
 * Deterministic Ontology Runner:
 * Executes steps in graph order, verifies AuthGate constraints before calling tools,
 * and follows `onFailure` edges when a step encounters 401/403 or missing human approval.
 */
export async function executeOntologyProcedure({
  ontology = INCIDENT_REMEDIATION_ONTOLOGY,
  simulateMissingAuth = false,
  humanApprovedWrite = true,
  handlers,
}) {
  const trace = [];
  const state = new Set(['session_initialized']);
  let currentStepId = ontology.entryStep;
  let stepGuard = 0;

  while (currentStepId && stepGuard < 20) {
    stepGuard += 1;
    const step = ontology.nodes[currentStepId];
    if (!step || step.type !== 'Step') {
      throw new Error(`Invalid ontology step node: ${currentStepId}`);
    }

    const missingPreconditions = (step.preconditions || []).filter((p) => !state.has(p));
    if (missingPreconditions.length > 0) {
      trace.push({
        stepId: currentStepId,
        label: step.label,
        status: 'blocked_precondition',
        detail: `Ontology blocked execution; missing preconditions: ${missingPreconditions.join(', ')}`,
      });
      break;
    }

    const gate = step.requiresAuth ? ontology.nodes[step.requiresAuth] : null;
    const tool = step.invokesTool ? ontology.nodes[step.invokesTool] : null;

    try {
      if (gate?.requiresHumanApproval && !humanApprovedWrite) {
        const err = new Error('Step-up Human-in-the-Loop Elicitation denied or pending');
        err.code = 'human_elicitation_required';
        throw err;
      }

      const result = await handlers.executeStep({
        stepId: currentStepId,
        step,
        gate,
        tool,
        simulateMissingAuth: simulateMissingAuth && currentStepId === 'step:diagnose_incident',
      });

      if (result.producedStates) {
        for (const s of result.producedStates) state.add(s);
      }

      trace.push({
        stepId: currentStepId,
        label: step.label,
        gate: gate?.label || null,
        tool: tool ? `${tool.server} -> ${tool.toolName}` : null,
        status: 'completed',
        detail: result.summary,
        data: result.data || null,
      });

      currentStepId = step.nextStep;
    } catch (err) {
      const fallbackId = step.onFailure;
      const fallbackNode = fallbackId ? ontology.nodes[fallbackId] : null;

      trace.push({
        stepId: currentStepId,
        label: step.label,
        gate: gate?.label || null,
        status: 'failed_triggered_fallback',
        errorCode: err.code || 'step_error',
        detail: err.message,
        fallback: fallbackNode ? fallbackNode.label : null,
      });

      if (fallbackNode && handlers.onFallback) {
        const recovery = await handlers.onFallback({
          stepId: currentStepId,
          fallbackNode,
          error: err,
        });
        trace.push({
          stepId: fallbackId,
          label: fallbackNode.label,
          status: recovery.recovered ? 'fallback_recovered' : 'fallback_halted',
          detail: recovery.summary,
        });
        if (recovery.recovered) {
          if (recovery.producedStates) {
            for (const s of recovery.producedStates) state.add(s);
          }
          // Retry once with auth now repaired
          simulateMissingAuth = false;
          continue;
        }
      }
      break;
    }
  }

  return {
    procedure: ontology.id,
    completedStates: [...state],
    trace,
  };
}
