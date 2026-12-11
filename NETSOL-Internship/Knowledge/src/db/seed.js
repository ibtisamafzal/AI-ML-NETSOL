const { runIngestionPipeline } = require('../pipeline/ingestion');
const { estimateTokens } = require('../utils/vectors');

function seedDatabase(db, { force = false } = {}) {
  const existingCount = db.prepare('SELECT COUNT(*) AS cnt FROM sources').get().cnt;
  if (existingCount > 0 && !force) {
    return;
  }

  if (force) {
    db.exec(`
      DELETE FROM sources;
      DELETE FROM chunks;
      DELETE FROM ontology_types;
      DELETE FROM ontology_rules;
      DELETE FROM kg_entities;
      DELETE FROM kg_edges;
      DELETE FROM llm_wiki_pages;
      DELETE FROM context_signals;
      DELETE FROM trust_provenance;
      DELETE FROM hr_employees;
      DELETE FROM finance_budgets;
      DELETE FROM it_incidents;
      DELETE FROM ops_vendors;
      DELETE FROM semantic_cache;
      DELETE FROM audit_logs;
    `);
  }

  // 1. Ontology Graph (Schema & Vocabulary)
  const ontologyTypes = [
    ['Department', 'Organizational unit that owns knowledge sources and enforces access boundaries', '#3b82f6'],
    ['Employee', 'Staff member or stakeholder who owns policies, resolves incidents, or approves budgets', '#8b5cf6'],
    ['Policy', 'SOP, runbook, HR policy, or governance document', '#10b981'],
    ['Vendor', 'External supplier or SaaS provider governed by SLA and procurement rules', '#f59e0b'],
    ['System', 'Internal platform or SaaS tool (e.g., Okta SSO, Workday HRMS, NetSuite ERP)', '#06b6d4'],
    ['Incident', 'Tracked outage or operational ticket impacting systems', '#ef4444'],
    ['BudgetLine', 'Allocated quarterly department spend line item', '#ec4899']
  ];
  const insType = db.prepare('INSERT OR REPLACE INTO ontology_types (name, description, color) VALUES (?, ?, ?)');
  for (const t of ontologyTypes) insType.run(...t);

  const ontologyRules = [
    ['Employee', 'BELONGS_TO', 'Department', 'Staff membership within a department'],
    ['Employee', 'OWNS', 'Policy', 'Accountable owner of an SOP or policy'],
    ['Policy', 'GOVERNS', 'Vendor', 'Compliance or procurement rule covering a vendor'],
    ['Policy', 'GOVERNS', 'System', 'Operational or security runbook for a system'],
    ['Vendor', 'SUPPLIES', 'System', 'Vendor provides or hosts an enterprise system'],
    ['Incident', 'IMPACTS', 'System', 'Operational incident degrading a system'],
    ['Department', 'USES', 'System', 'Department relies on a core enterprise system'],
    ['BudgetLine', 'FUNDS', 'Vendor', 'Department budget allocated to vendor contract']
  ];
  const insRule = db.prepare('INSERT INTO ontology_rules (source_type, relation, target_type, description) VALUES (?, ?, ?, ?)');
  for (const r of ontologyRules) insRule.run(...r);

  // 2. Structured Enterprise Tables (Database MCP with Row-Level Security)
  const insEmp = db.prepare(`
    INSERT INTO hr_employees (emp_id, name, email, role, department, pto_balance_days, salary_band, base_salary_usd, sensitivity)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insEmp.run('E-101', 'Alex Rivera', 'alex.rivera@enterprise.io', 'Senior Engineer', 'engineering', 18, 'L5-ENG', 168000, 'restricted');
  insEmp.run('E-102', 'Maya Lin', 'maya.lin@enterprise.io', 'HR Manager', 'hr', 22, 'M2-HR', 142000, 'restricted');
  insEmp.run('E-103', 'Jordan Patel', 'jordan.patel@enterprise.io', 'Finance Analyst', 'finance', 14, 'L4-FIN', 129000, 'restricted');
  insEmp.run('E-104', 'Samira Chen', 'samira.chen@enterprise.io', 'IT Support Lead', 'it', 19, 'L5-IT', 138000, 'restricted');

  const insBudget = db.prepare(`
    INSERT INTO finance_budgets (budget_id, fiscal_quarter, department, category, vendor_name, allocated_usd, spent_usd, approval_owner, sensitivity)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insBudget.run('B-Q4-01', 'FY26-Q4', 'it', 'Cloud Infrastructure', 'Acme Cloud', 240000, 198500, 'Jordan Patel', 'confidential');
  insBudget.run('B-Q4-02', 'FY26-Q4', 'it', 'Identity & Security', 'Okta SSO', 85000, 82000, 'Samira Chen', 'confidential');
  insBudget.run('B-Q4-03', 'FY26-Q4', 'hr', 'HRIS Platform', 'Workday HRMS', 110000, 108000, 'Maya Lin', 'confidential');
  insBudget.run('B-Q4-04', 'FY26-Q4', 'finance', 'M&A Advisory Reserve', 'Apex Partners', 500000, 120000, 'Jordan Patel', 'restricted');

  const insInc = db.prepare(`
    INSERT INTO it_incidents (ticket_id, system_name, severity, status, department, owner_name, root_cause, resolution_minutes, sensitivity)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insInc.run('INC-402', 'Okta SSO', 'P1', 'Resolved', 'it', 'Samira Chen', 'Expired SAML certificate on VPN Gateway integration', 42, 'internal');
  insInc.run('INC-409', 'Acme Cloud', 'P2', 'Monitoring', 'ops', 'Samira Chen', 'Regional NAT gateway throttling affecting staging clusters', 65, 'internal');
  insInc.run('INC-415', 'NetSuite ERP', 'P2', 'Open', 'finance', 'Jordan Patel', 'Webhook timeout during Q4 invoice batch sync', 0, 'confidential');

  const insVendor = db.prepare(`
    INSERT INTO ops_vendors (vendor_id, vendor_name, service_category, contract_id, sla_target, renewal_date, department, sensitivity)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insVendor.run('V-01', 'Acme Cloud', 'Cloud Hosting', 'CTR-2026-ACME', '99.95% uptime / 30m P1 response', '2027-03-15', 'ops', 'internal');
  insVendor.run('V-02', 'Okta SSO', 'Identity Provider', 'CTR-2026-OKTA', '99.99% uptime / 15m P1 response', '2027-01-30', 'it', 'internal');
  insVendor.run('V-03', 'Workday HRMS', 'HR & Payroll', 'CTR-2025-WDAY', '99.90% uptime / 2h response', '2026-12-20', 'hr', 'internal');

  // 3. Knowledge Sources across 4 Departments -> Run through the 14-Stage Pipeline!
  const seedDocs = [
    {
      id: 'doc_hr_leave',
      title: 'HR_Leave_and_Benefits_Policy_2026.md',
      source_type: 'unstructured',
      format: 'markdown',
      owner: 'Maya Lin',
      department: 'hr',
      sensitivity: 'internal',
      allowed_roles: '*',
      integration_method: 'connector:confluence',
      approved_by: 'Maya Lin (HR Manager)',
      raw_content: `# Annual Leave & PTO Policy
Full-time employees receive 20 days of paid time off (PTO) per calendar year, accrued monthly in Workday HRMS. Unused PTO up to 5 days rolls over into Q1.
# Parental & Medical Leave
Primary caregivers receive 16 weeks of 100% paid parental leave. Requests over 10 consecutive days require HR Department approval via Workday HRMS at least 14 days ahead.`
    },
    {
      id: 'doc_hr_comp',
      title: 'Executive_Compensation_Bands.pdf',
      source_type: 'unstructured',
      format: 'markdown',
      owner: 'Maya Lin',
      department: 'hr',
      sensitivity: 'restricted',
      allowed_roles: 'HR Manager,Super Admin',
      integration_method: 'upload:secure_hr',
      approved_by: 'VP People Ops',
      raw_content: `# FY26 Executive & Engineering Compensation Bands
L5-ENG Senior Engineer band: \$155,000 - \$182,000 base plus 15% target bonus. M2-HR Manager band: \$132,000 - \$155,000.
# Confidential Retention Grants
Retention equity refreshers for critical AI platform leads require CEO + HR Manager dual sign-off. Never expose individual salaries in general search.`
    },
    {
      id: 'doc_fin_proc',
      title: 'Q4_Procurement_Approval_SOP.pdf',
      source_type: 'unstructured',
      format: 'markdown',
      owner: 'Jordan Patel',
      department: 'finance',
      sensitivity: 'internal',
      allowed_roles: '*',
      integration_method: 'connector:sharepoint',
      approved_by: 'Jordan Patel (Finance)',
      raw_content: `# Vendor Purchase Approval Thresholds
Purchases under \$10,000 require Department Head sign-off in NetSuite ERP. Spend between \$10,000 and \$50,000 requires Finance Department review by Jordan Patel.
# Cloud & SaaS Renewals
All renewals for Acme Cloud and Okta SSO must verify SLA compliance metrics from Operations Department before purchase order issuance.`
    },
    {
      id: 'doc_fin_ma',
      title: 'FY26_MA_Budget_Forecast.xlsx',
      source_type: 'structured',
      format: 'markdown',
      owner: 'Jordan Patel',
      department: 'finance',
      sensitivity: 'restricted',
      allowed_roles: 'Finance Analyst,Super Admin',
      integration_method: 'connector:netsuite',
      approved_by: 'CFO',
      raw_content: `# Confidential Project Helios M&A Reserve
Finance Department has reserved \$500,000 in FY26-Q4 under Apex Partners for potential infrastructure vendor acquisition.
# Board Disclosure Rule
Strict NDA applies: Project Helios details are restricted to Finance Analyst and Super Admin roles only.`
    },
    {
      id: 'doc_it_vpn',
      title: 'VPN_and_SSO_Troubleshooting_Runbook.md',
      source_type: 'unstructured',
      format: 'markdown',
      owner: 'Samira Chen',
      department: 'it',
      sensitivity: 'public',
      allowed_roles: '*',
      integration_method: 'connector:github_wiki',
      approved_by: 'Samira Chen (IT Lead)',
      raw_content: `# Okta SSO & VPN Gateway Login Errors
If employees encounter SAML 403 or token expired errors on VPN Gateway, clear browser cookies, re-authenticate Okta SSO Verify push, and check certificate expiry.
# Escalation Path
For P1 authentication outages affecting >10% of Engineering or Finance, page Samira Chen in IT Department and reference INC-402 remediation steps.`
    },
    {
      id: 'doc_it_soc2',
      title: 'SOC2_Incident_Response_Log.json',
      source_type: 'semi-structured',
      format: 'json',
      owner: 'Samira Chen',
      department: 'it',
      sensitivity: 'confidential',
      allowed_roles: 'IT Support,Super Admin',
      integration_method: 'webhook:pagerduty',
      approved_by: 'CISO',
      raw_content: JSON.stringify([
        {
          ticket_id: 'INC-402',
          system: 'Okta SSO',
          impact: 'VPN Gateway authentication failure across 3 regions for 42 minutes',
          remediation: 'Samira Chen rotated SAML signing cert and added automated 14-day expiry monitor',
          compliance_tag: 'SOC2-CC7.2'
        }
      ], null, 2)
    },
    {
      id: 'doc_ops_vendor',
      title: 'Vendor_Onboarding_and_SLA_Policy.md',
      source_type: 'unstructured',
      format: 'markdown',
      owner: 'Operations Lead',
      department: 'ops',
      sensitivity: 'internal',
      allowed_roles: '*',
      integration_method: 'connector:notion',
      approved_by: 'COO',
      raw_content: `# Mandatory Vendor SLA & Security Review
Every Tier-1 vendor including Acme Cloud and Okta SSO must maintain >= 99.95% uptime SLA and pass SOC2 Type II verification before Operations Department onboarding.
# Renewal Escalation
If a vendor has an unresolved P1 or P2 incident (such as INC-409 on Acme Cloud) within 60 days of renewal, Finance Department holds automatic renewal.`
    },
    {
      id: 'doc_ops_postmortem',
      title: 'Cloud_Infra_Outage_Postmortem.json',
      source_type: 'semi-structured',
      format: 'json',
      owner: 'Samira Chen',
      department: 'ops',
      sensitivity: 'internal',
      allowed_roles: '*',
      integration_method: 'api:incident_io',
      approved_by: 'Operations & IT Lead',
      raw_content: JSON.stringify({
        incident_id: 'INC-409',
        vendor: 'Acme Cloud',
        system: 'Snowflake DW & Staging VPC',
        summary: 'NAT gateway throttling caused 65m latency spike; Acme Cloud applied quota increase and credit refund under CTR-2026-ACME.',
        owner: 'Samira Chen'
      }, null, 2)
    }
  ];

  for (const doc of seedDocs) {
    runIngestionPipeline(db, doc);
  }

  // Additional explicit cross-layer KG edges to illustrate multi-hop traversal cleanly
  const extraEdges = [
    ['edge_x1', 'ent_vendor_acme_cloud', 'SUPPLIES', 'ent_system_snowflake_dw', 'doc_ops_postmortem', 'ops', 'internal', 0.96],
    ['edge_x2', 'ent_incident_inc_402', 'IMPACTS', 'ent_system_okta_sso', 'doc_it_soc2', 'it', 'confidential', 0.98],
    ['edge_x3', 'ent_incident_inc_409', 'IMPACTS', 'ent_vendor_acme_cloud', 'doc_ops_postmortem', 'ops', 'internal', 0.95],
    ['edge_x4', 'ent_employee_samira_chen', 'OWNS', 'ent_policy_vpn_and_sso_troubleshooting_runbook', 'doc_it_vpn', 'it', 'public', 0.97],
    ['edge_x5', 'ent_employee_jordan_patel', 'OWNS', 'ent_policy_q4_procurement_approval_sop', 'doc_fin_proc', 'finance', 'internal', 0.96]
  ];
  const insEdge = db.prepare(`
    INSERT OR IGNORE INTO kg_edges (id, from_entity_id, relation, to_entity_id, source_doc_id, department, sensitivity, confidence)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const e of extraEdges) insEdge.run(...e);

  // 4. LLM Wiki Pages (V2 Curated Summaries for ultra-low cost reuse)
  const now = new Date().toISOString();
  const wikiPages = [
    {
      id: 'wiki_vpn_onboarding',
      slug: 'vpn-sso-quick-guide',
      title: 'Curated Wiki: VPN & Okta SSO Troubleshooting & Escalation',
      department: 'it',
      sensitivity: 'public',
      summary_md: 'To fix Okta SSO or VPN Gateway 403/token errors: (1) Clear cookies & re-verify Okta push; (2) Check SAML cert status (historical INC-402 root cause); (3) Escalate P1 outages to Samira Chen (IT Support).',
      source_doc_ids: ['doc_it_vpn', 'doc_it_soc2'],
      raw_source_tokens: 920
    },
    {
      id: 'wiki_vendor_procurement',
      slug: 'vendor-procurement-sla-playbook',
      title: 'Curated Wiki: Vendor SLA & Procurement Approval Playbook',
      department: 'ops',
      sensitivity: 'internal',
      summary_md: 'Purchases <\$10k need Dept Head approval; \$10k–\$50k need Finance review (Jordan Patel in NetSuite ERP). Tier-1 vendors (Acme Cloud, Okta SSO) require >=99.95% SLA and zero open P1/P2 holds (e.g., INC-409 review before CTR-2026-ACME renewal).',
      source_doc_ids: ['doc_fin_proc', 'doc_ops_vendor', 'doc_ops_postmortem'],
      raw_source_tokens: 1480
    },
    {
      id: 'wiki_hr_leave_faq',
      slug: 'hr-leave-benefits-faq',
      title: 'Curated Wiki: Employee PTO & Parental Leave FAQ',
      department: 'general',
      sensitivity: 'internal',
      summary_md: 'Full-time staff receive 20 PTO days/year (up to 5 days roll over to Q1) via Workday HRMS. Primary caregivers get 16 weeks paid parental leave; >10-day requests require 14 days advance HR approval.',
      source_doc_ids: ['doc_hr_leave'],
      raw_source_tokens: 680
    }
  ];
  const insWiki = db.prepare(`
    INSERT INTO llm_wiki_pages (id, slug, title, department, sensitivity, summary_md, source_doc_ids_json, token_count, raw_source_tokens, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const w of wikiPages) {
    insWiki.run(
      w.id, w.slug, w.title, w.department, w.sensitivity, w.summary_md,
      JSON.stringify(w.source_doc_ids), estimateTokens(w.summary_md), w.raw_source_tokens, now
    );
  }

  // 5. Context Graph Signals (Glean-style situational & temporal traces)
  const signals = [
    ['Finance Analyst', 'finance', 'co_retrieved', 'Policy', 'doc_fin_proc', 'finance_budgets (NetSuite)', 'Quarterly vendor renewal close', now],
    ['Operations', 'ops', 'checked_dependency', 'Vendor', 'Acme Cloud', 'it_incidents (INC-409)', 'Pre-renewal SLA audit', now],
    ['IT Support', 'it', 'resolved_using', 'Wiki', 'wiki_vpn_onboarding', 'Okta SSO (INC-402)', 'P1 SSO outage triage', now],
    ['HR Manager', 'hr', 'approved', 'Policy', 'doc_hr_leave', 'Workday HRMS', 'Annual benefits update', now]
  ];
  const insSig = db.prepare(`
    INSERT INTO context_signals (actor_role, department, action_type, target_type, target_id, co_used_with, workflow_context, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const s of signals) insSig.run(...s);

  // 6. Seed an initial Audit Log entry
  db.prepare(`
    INSERT INTO audit_logs (timestamp, persona_id, persona_role, department, action, mcp_server, tool_name, target_resource, decision, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    now, 'super_admin', 'Super Admin', 'platform', 'PLATFORM_SEED',
    'knowledge-mcp', 'runIngestionPipeline', '8 Enterprise Sources', 'ALLOWED',
    'Initial multi-department platform hydration completed with PROV-O lineage'
  );
}

module.exports = {
  seedDatabase
};
