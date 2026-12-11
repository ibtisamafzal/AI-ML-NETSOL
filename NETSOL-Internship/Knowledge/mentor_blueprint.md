# Enterprise Knowledge Platform: PM & Architecture Mentor Blueprint

Welcome! Think of your Miro board not just as a technical diagram, but as an **Enterprise Product Operating System**. As a Product Manager, your superpower is connecting *why* a user/agent struggles today (Zone A) to *what* minimum architecture solves it safely (Zones B–C) and *how* it scales without bankrupting your token budget or leaking sensitive data (Zone D).

---

## 1. The Product Manager’s Lens: Why Most Enterprise AI Fails

When teams build "Chat with your docs," they usually jump straight to **Naive RAG**: dump PDFs into a Vector DB, stuff the top 10 chunks into an expensive frontier LLM, and hope for the best.

From a PM standpoint, Naive RAG fails four enterprise tests:
1. **The Trust & Security Failure:** An HR salary sheet gets retrieved for an Engineering intern because the vector DB didn't enforce document-level ACLs or database row-level security.
2. **The "Flat Text" Failure:** Structured tables (CRM, HRMS, ERP) and messy PDFs get shredded into meaningless text chunks. Multi-hop questions (*"Which vendor owns the contract for the P1 outage in Finance?"*) fail completely.
3. **The Governance & Provenance Failure:** When an AI agent acts, nobody knows *which source*, *which version*, or *why* it trusted a fact.
4. **The Unit Economics Failure:** Sending 30,000 raw tokens to a frontier model for every routine question destroys margin (`Cost per successful answer` explodes).

Your architecture solves this by building **ONE shared, permission-governed platform** serving multiple departments (HR, Finance, IT Support, Operations) rather than four siloed bots.

---

## 2. MVP Phasing Strategy (Don't Build V3 on Day 1)

| Phase | Goal | Core Capabilities | PM Rationale |
| :--- | :--- | :--- | :--- |
| **V1 / MVP** | **Prove trusted retrieval on 1–2 sources** | SSO/RBAC, Dept Isolation, 1 DB connector + PDF/DOCX/CSV upload, Parsing + Chunking + Vector DB, Citations, Basic MCP (`Knowledge MCP`, `Database MCP`), Token Monitoring, Audit Logs | *Citations build trust early; security before scale.* |
| **V2 Advanced** | **Add structure, synthesis & multi-agent workflows** | Ontology Graph, Knowledge Graph, Hybrid Search + Reranking, **LLM Wiki**, `Graph MCP`, Multiple Dept Agents, Query Routing | *Graphs need clean metadata & resolved entities first.* |
| **V3 Enterprise** | **Situational intelligence, lineage & cost mastery** | **Context Graph**, **Trust Graph** (provenance/freshness), GraphRAG, Semantic Caching, Context Compression, Small-Model Routing, `Workflow MCP` | *Now you optimize unit economics, institutional memory, and auditable autonomy.* |

---

## 3. Integrating Structured, Unstructured & Semi-Structured Data

Enterprises don't live in PDFs alone. Your **Integration Layer** unifies three data shapes through a **14-stage Knowledge Processing Pipeline**:

```
[Structured: Postgres/HRMS/ERP/CSV]  ──┐
[Unstructured: PDF/SOPs/Emails/Docs]──┼──► 1. Connectors → 2. Ingestion → 3. Parsing/OCR
[Semi-Structured: JSON/Logs/Tickets]──┘         │
                                                ▼
   4. Clean/Normalize → 5. Deduplicate → 6. Metadata & ACL Tagging [MUST HAVE]
                                                │
           ┌────────────────────────────────────┴────────────────────────────────────┐
           ▼ (Semantic Path)                                                         ▼ (Relational Path)
  11. Embedding → 12. Vector Indexing                                  7. Entity Extraction → 8. Entity Resolution
           │                                                           9. Ontology Mapping → 10. Relationship Extraction
           │                                                                         │
           └────────────────────────────► 13. Unified Storage ◄──────────────────────┘
                                                │
                                                ▼
                                   14. Permission-Filtered Retrieval
```

### Critical PM Rule: Metadata & Permissions Never Strip Out
Every ingested record—whether a Postgres row from `hr_employees`, a JSON IT ticket, or a Finance PDF chunk—carries a **mandatory governance envelope**:
- `owner`, `department`, `sensitivity` (`public | internal | confidential | restricted`), `allowed_roles`, `source_type`, `updated_at`, `checksum`.

---

## 4. The 6 Knowledge Layers (And How They Connect via MCP)

These six layers are **not interchangeable**—each answers a fundamentally different question:

| Layer | Question It Answers | Concrete Example |
| :--- | :--- | :--- |
| **1. Ontology Graph** *(Schema)* | *"What concepts, entity types, and rules exist in our business?"* | Defines `Employee`, `Department`, `Policy`, `Vendor`, `Ticket` and valid edges like `(Employee)-[:BELONGS_TO]->(Department)`. |
| **2. Knowledge Graph** *(Facts)* | *"Which real entities exist and how are they connected?"* | `(Alice)-[:OWNS]->(SOC2 Policy v3)` and `(Vendor: Acme)-[:SUPPLIES]->(Payroll System)`. |
| **3. Vector DB** *(Evidence)* | *"Which exact text passages match the user's meaning?"* | Semantic chunks from `HR_Leave_Policy.pdf` linked back to node `Policy: Leave_2026`. |
| **4. LLM Wiki** *(Synthesis)* | *"What is our curated, human-readable summary of this topic?"* | An LLM-maintained living page: *"Onboarding Runbook (Synthesized from 12 HR & IT docs)"*—cheap to read, fast to serve! |
| **5. Context Graph** *(Situational)* | *"Who uses what, when, and in what workflow?"* | Tracks that Finance Managers frequently pair `Q3_Budget.csv` with `Procurement_SOP.pdf` during quarterly close. |
| **6. Trust Graph** *(Lineage)* | *"Where did this fact come from, is it fresh, and who approved it?"* | `PROV-O` lineage: `Answer -> Claim -> Chunk#4 -> Doc v3 -> Approved by HR VP on 2026-10-01`. |

### How MCP (Model Context Protocol) Exposes Them to AI Agents
Instead of hardcoding custom glue code for every agent (HR, Finance, IT, Ops), **MCP** acts as the standardized "USB-C port" between AI Agents and your Knowledge Platform:

1. **Knowledge MCP** (`search_knowledge`, `get_document`, `read_llm_wiki`) → Queries Vector DB + LLM Wiki.
2. **Graph MCP** (`search_entities`, `query_knowledge_graph`, `get_ontology_definition`) → Traverses Ontology & Knowledge Graph.
3. **Database MCP** (`retrieve_department_context`) → Executes row-level-security-scoped SQL queries on structured tables.
4. **Trust & Workflow MCP** (`get_provenance_trace`, `trigger_approval_workflow`) → Verifies Trust Graph lineage and executes governed actions.

**Golden Security Rule:** Identity (`user_id`, `department`, `role`) propagates from the user → Orchestrator → MCP Client → MCP Server. **Permission filtering happens BEFORE retrieval and BEFORE tool execution.**

---

## 5. Industry Research Comparison: Glean, RAGFlow, OmniGraph & TrustGraph

Your Miro board highlights four real-world reference architectures. Here is how they map onto your platform design:

| Reference System | Core Strength & Architectural Idea | What You Borrow for Your Platform |
| :--- | :--- | :--- |
| **Glean (Enterprise Context Graph)** | Combines an **Enterprise Graph** (content + identity + SaaS connectors), **Personal Graph** (user behavior/preferences), and **Context Graph** (temporal traces of how work happens across Slack/Jira/Docs) with strict weakest-link ACL enforcement. | **Permission-aware retrieval + Context Graph**: Don't just index documents—capture *activity/usage signals* and enforce identity-scoped access at retrieval time. |
| **RAGFlow (InfiniFlow)** | **Deep Document Understanding (DDU)**: layout-aware parsing that keeps tables, headers, and multi-column PDFs intact, template-based chunking, hybrid search (Vector + BM25 + reranking), visual grounded citations, and compiling datasets into Wikis/Graphs. | **Stages 3–6 & 11–12 of your Pipeline**: Layout-aware parsing + hybrid search + exact visual/chunk citations so users can verify every claim. |
| **OmniGraph (Modern Relay)** | Object-storage-native typed knowledge graphs with **Git-style branching/merging** for agent writes, plus unified queries blending vector similarity, lexical search, and multi-hop Cypher traversal. | **Safe Agent Knowledge Updates**: When an LLM Wiki or KG worker extracts new knowledge, stage changes on a branch/review step before merging into production truth. |
| **TrustGraph** | Graph-native context runtime using **W3C standards (RDF, OWL, SHACL, PROV-O)** for **OntologyRAG**, storing extract-time lineage (`Doc -> Chunk -> Edge`) and query-time reasoning traces, exposed natively via **MCP**. | **Ontology-steered extraction + PROV-O Trust Graph + MCP interface**: Every edge and answer carries auditable lineage and ontology validation. |

---

## 6. How to Organize Knowledge & Cut Retrieval / Inference Costs

Compare **Naive Retrieval** vs. **Your Optimized Pipeline**:

- **Naive:** `Query` → Search all docs → Stuff 20 chunks (15,000 tokens) → Frontier LLM → **High cost, slow, noisy**
- **Optimized:** `Query` → **1. Semantic Cache** (hit = \$0 LLM cost!) → **2. Query Router** (simple FAQ? Check **LLM Wiki** first; structured metric? Route to **Database MCP**; multi-hop? **Graph MCP**) → **3. Pre-Filter (ACL + Dept Metadata)** → **4. Hybrid Search + Reranker** → **5. Context Compression** (1,500 tokens) → **6. Small-Model Routing** (use fast/cheap model for extraction & lookup, frontier model only for complex synthesis) → **Verified Cited Response**.

### Cost Levers Ranked by Impact
1. **Semantic Caching + LLM Wiki Reuse:** Pre-compiled wiki summaries answer 40–60% of recurring employee questions in <500 tokens without re-reading 20 raw PDFs.
2. **Pre-Retrieval ACL & Metadata Filtering:** Cuts vector/graph search space by 70–90% (and prevents leaks).
3. **Small-Model Routing:** Route classification, entity extraction, and simple lookups to lightweight models; reserve large reasoning models for cross-department synthesis.
4. **Reranking + Context Compression:** Send only top-3 reranked, deduplicated evidence snippets instead of top-20 raw chunks.
5. **Reusable Embeddings + Batch Ingestion:** Never re-embed unchanged documents (`checksum` check in Stage 5).
