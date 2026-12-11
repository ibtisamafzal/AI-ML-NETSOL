# KnowledgeOS — Enterprise Knowledge Platform & AI Agent Demo

An interactive, zero-dependency Node.js + SQLite demonstration application designed from a **Product Manager's perspective** to teach and showcase how an enterprise knowledge platform integrates structured and unstructured data, connects **LLM Wiki**, **Knowledge Graphs**, **Ontology Graphs**, **Context Graphs**, **Trust Graphs**, and **MCP (Model Context Protocol)**, and optimizes retrieval & inference costs.

## Quick Start

```bash
npm start
# Open http://127.0.0.1:3456
```

Run the automated test suite:

```bash
npm test
```

## What This App Demonstrates

1. **Product Strategy & Scope Phasing (Zone A & B):**
   - Switch between **5 Enterprise Personas** (`Employee`, `HR Manager`, `Finance Analyst`, `IT Support`, `Super Admin`) to watch RBAC + Department Isolation + Sensitivity Clearances enforce zero-leakage security across **ONE shared platform**.
   - Explore the **V1 MVP → V2 Advanced → V3 Enterprise** rollout rationale.
2. **14-Stage Data Integration & Knowledge Processing Pipeline (Zone B):**
   - Ingest Markdown/SOPs (Unstructured), JSON logs (Semi-Structured), or CSV tables (Structured) and watch all 14 stages execute: Connectors → Ingestion → Parsing → Cleaning → Checksum Deduplication → Metadata ACL Tagging → Entity Extraction → Entity Resolution → Ontology Mapping → Relationship Extraction → Embedding → Indexing → Storage → Retrieval Availability.
3. **The 6 Interconnected Knowledge Layers:**
   - **Ontology Graph:** Schema types & valid edge rules.
   - **Knowledge Graph:** Interactive SVG node-link graph of real entities & relationships.
   - **Vector DB:** Hybrid semantic + BM25 search over chunked passages.
   - **LLM Wiki:** Curated summaries cutting token consumption by ~80%.
   - **Context Graph:** Glean-style situational & co-usage traces.
   - **Trust Graph:** TrustGraph-style `PROV-O` lineage, freshness, and approvals.
4. **MCP Integration Architecture (Zone C):**
   - Live JSON-RPC 2.0 Inspector for `knowledge-mcp`, `graph-mcp`, `database-mcp` (with SQL Row-Level Security), and `workflow-mcp`, backed by a persistent Audit Log.
5. **Cost Optimization & Naive vs. Optimized Retrieval (Zone D):**
   - Side-by-side comparison of token counts, latency, small-model routing, LLM Wiki reuse, and scoped Semantic Caching (`$0` cache hits).
