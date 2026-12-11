/**
 * Security, Permissions & Department-Wise Access Control (Miro Zone C - Section 12).
 * Enforces RBAC + ABAC + Department Isolation BEFORE retrieval and BEFORE MCP tool calls.
 */

const PERSONAS = {
  emp_eng: {
    id: 'emp_eng',
    name: 'Alex Rivera',
    role: 'Employee',
    department: 'engineering',
    allowedDepartments: ['general', 'it', 'ops'],
    maxSensitivity: 'internal',
    canApproveWorkflows: false,
    canViewAuditLogs: false,
    canIngestDocs: false,
    description: 'Engineering Employee: access to public & internal general/IT/Ops docs. Blocked from HR restricted pay bands & Finance M&A forecasts.'
  },
  hr_mgr: {
    id: 'hr_mgr',
    name: 'Maya Lin',
    role: 'HR Manager',
    department: 'hr',
    allowedDepartments: ['hr', 'general'],
    maxSensitivity: 'restricted',
    canApproveWorkflows: true,
    canViewAuditLogs: false,
    canIngestDocs: true,
    description: 'HR Manager: full HR access (including restricted compensation & leave records) + general docs. Blocked from Finance & IT restricted data.'
  },
  fin_analyst: {
    id: 'fin_analyst',
    name: 'Jordan Patel',
    role: 'Finance Analyst',
    department: 'finance',
    allowedDepartments: ['finance', 'general', 'ops'],
    maxSensitivity: 'restricted',
    canApproveWorkflows: false,
    canViewAuditLogs: false,
    canIngestDocs: true,
    description: 'Finance Analyst: full Finance access + Ops vendor contracts. Blocked from HR restricted salaries.'
  },
  it_support: {
    id: 'it_support',
    name: 'Samira Chen',
    role: 'IT Support',
    department: 'it',
    allowedDepartments: ['it', 'ops', 'general'],
    maxSensitivity: 'confidential',
    canApproveWorkflows: true,
    canViewAuditLogs: false,
    canIngestDocs: true,
    description: 'IT Support Engineer: IT runbooks, incidents, SOC2 logs, and Ops postmortems. Blocked from HR & Finance confidential/restricted data.'
  },
  super_admin: {
    id: 'super_admin',
    name: 'Devon Brooks',
    role: 'Super Admin',
    department: 'platform',
    allowedDepartments: ['hr', 'finance', 'it', 'ops', 'general', 'platform'],
    maxSensitivity: 'restricted',
    canApproveWorkflows: true,
    canViewAuditLogs: true,
    canIngestDocs: true,
    description: 'Super Admin: platform-wide cross-department governance, audit log inspection, and policy administration.'
  }
};

const SENSITIVITY_RANK = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3
};

function getPersona(personaId) {
  return PERSONAS[personaId] || PERSONAS.emp_eng;
}

function listPersonas() {
  return Object.values(PERSONAS);
}

/**
 * Checks whether a given user identity is allowed to access a resource/record
 * based on Department isolation + Sensitivity level + explicit allowedRoles.
 */
function canAccessResource(persona, resource) {
  if (!persona || !resource) {
    return { allowed: false, reason: 'Missing identity or resource metadata' };
  }

  if (persona.role === 'Super Admin') {
    return { allowed: true, reason: 'Super Admin global policy' };
  }

  const resDept = (resource.department || 'general').toLowerCase();
  const resSens = (resource.sensitivity || 'internal').toLowerCase();
  const userMaxSens = SENSITIVITY_RANK[persona.maxSensitivity] ?? 1;
  const resSensRank = SENSITIVITY_RANK[resSens] ?? 1;

  // Explicit public resources are open to all authenticated users
  if (resSens === 'public') {
    return { allowed: true, reason: 'Public sensitivity resource' };
  }

  // Department isolation check
  if (!persona.allowedDepartments.includes(resDept)) {
    return {
      allowed: false,
      reason: `Department isolation blocked: ${persona.role} (${persona.department}) cannot access ${resDept} resources`
    };
  }

  // Sensitivity / ABAC clearance check
  if (resSensRank > userMaxSens) {
    return {
      allowed: false,
      reason: `Sensitivity clearance blocked: ${resSens} exceeds ${persona.role} max (${persona.maxSensitivity})`
    };
  }

  // Explicit role whitelist if defined on document
  if (resource.allowed_roles) {
    const roles = Array.isArray(resource.allowed_roles)
      ? resource.allowed_roles
      : String(resource.allowed_roles).split(',').map((s) => s.trim()).filter(Boolean);
    if (roles.length > 0 && !roles.includes('*') && !roles.includes(persona.role)) {
      return {
        allowed: false,
        reason: `Role restriction: requires [${roles.join(', ')}], user is ${persona.role}`
      };
    }
  }

  return { allowed: true, reason: `Authorized for ${resDept} (${resSens})` };
}

/**
 * Masks sensitive PII tokens (emails, SSN-like IDs) when required by policy.
 */
function maskPII(text, persona) {
  if (!text) return '';
  if (persona && (persona.role === 'HR Manager' || persona.role === 'Super Admin')) {
    return text;
  }
  return String(text)
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED-SSN]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z]{2,}\b/gi, (m) => {
      const [u, d] = m.split('@');
      return `${u.slice(0, 2)}***@${d}`;
    });
}

module.exports = {
  PERSONAS,
  SENSITIVITY_RANK,
  getPersona,
  listPersonas,
  canAccessResource,
  maskPII
};
