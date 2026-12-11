const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'knowledge_os.db');

let dbInstance = null;

function getDb() {
  if (dbInstance) return dbInstance;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  dbInstance = new DatabaseSync(DB_PATH);
  initializeSchema(dbInstance);
  return dbInstance;
}

function createInMemoryDb() {
  const mem = new DatabaseSync(':memory:');
  initializeSchema(mem);
  return mem;
}

function initializeSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL,
      format TEXT NOT NULL,
      owner TEXT NOT NULL,
      department TEXT NOT NULL,
      sensitivity TEXT NOT NULL,
      allowed_roles TEXT DEFAULT '*',
      update_frequency TEXT DEFAULT 'daily',
      integration_method TEXT DEFAULT 'connector',
      checksum TEXT NOT NULL,
      raw_content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      section_title TEXT,
      content TEXT NOT NULL,
      embedding_json TEXT NOT NULL,
      department TEXT NOT NULL,
      sensitivity TEXT NOT NULL,
      allowed_roles TEXT DEFAULT '*',
      token_count INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ontology_types (
      name TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      color TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ontology_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_type TEXT NOT NULL,
      relation TEXT NOT NULL,
      target_type TEXT NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS kg_entities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      department TEXT NOT NULL,
      sensitivity TEXT NOT NULL,
      source_chunk_id TEXT,
      metadata_json TEXT DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS kg_edges (
      id TEXT PRIMARY KEY,
      from_entity_id TEXT NOT NULL,
      relation TEXT NOT NULL,
      to_entity_id TEXT NOT NULL,
      source_doc_id TEXT NOT NULL,
      department TEXT NOT NULL,
      sensitivity TEXT NOT NULL,
      confidence REAL DEFAULT 0.92
    );

    CREATE TABLE IF NOT EXISTS llm_wiki_pages (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      department TEXT NOT NULL,
      sensitivity TEXT NOT NULL,
      summary_md TEXT NOT NULL,
      source_doc_ids_json TEXT NOT NULL,
      token_count INTEGER NOT NULL,
      raw_source_tokens INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS context_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_role TEXT NOT NULL,
      department TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      co_used_with TEXT,
      workflow_context TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trust_provenance (
      id TEXT PRIMARY KEY,
      subject_type TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      source_doc_id TEXT NOT NULL,
      source_chunk_id TEXT,
      approved_by TEXT NOT NULL,
      freshness_score REAL NOT NULL,
      confidence REAL NOT NULL,
      verification_status TEXT NOT NULL,
      prov_chain_json TEXT NOT NULL,
      verified_at TEXT NOT NULL
    );

    -- Structured Enterprise Tables (Database MCP with Row-Level Security)
    CREATE TABLE IF NOT EXISTS hr_employees (
      emp_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      department TEXT NOT NULL,
      pto_balance_days INTEGER NOT NULL,
      salary_band TEXT NOT NULL,
      base_salary_usd INTEGER NOT NULL,
      sensitivity TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS finance_budgets (
      budget_id TEXT PRIMARY KEY,
      fiscal_quarter TEXT NOT NULL,
      department TEXT NOT NULL,
      category TEXT NOT NULL,
      vendor_name TEXT NOT NULL,
      allocated_usd INTEGER NOT NULL,
      spent_usd INTEGER NOT NULL,
      approval_owner TEXT NOT NULL,
      sensitivity TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS it_incidents (
      ticket_id TEXT PRIMARY KEY,
      system_name TEXT NOT NULL,
      severity TEXT NOT NULL,
      status TEXT NOT NULL,
      department TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      root_cause TEXT NOT NULL,
      resolution_minutes INTEGER NOT NULL,
      sensitivity TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ops_vendors (
      vendor_id TEXT PRIMARY KEY,
      vendor_name TEXT NOT NULL,
      service_category TEXT NOT NULL,
      contract_id TEXT NOT NULL,
      sla_target TEXT NOT NULL,
      renewal_date TEXT NOT NULL,
      department TEXT NOT NULL,
      sensitivity TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS semantic_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      query_text TEXT NOT NULL,
      query_embedding_json TEXT NOT NULL,
      persona_scope_key TEXT NOT NULL,
      response_json TEXT NOT NULL,
      hit_count INTEGER DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      persona_id TEXT NOT NULL,
      persona_role TEXT NOT NULL,
      department TEXT NOT NULL,
      action TEXT NOT NULL,
      mcp_server TEXT,
      tool_name TEXT,
      target_resource TEXT,
      decision TEXT NOT NULL,
      reason TEXT NOT NULL
    );
  `);
}

module.exports = {
  getDb,
  createInMemoryDb,
  initializeSchema
};
