# Procedural Ontology & Next-Gen MCP Authentication (Mentor Guide + PoC)

A complete learning module, presentation deck, and zero-dependency Node.js Proof of Concept covering:
1. **Task 1 — Procedural Ontology:** Encoding agent workflows, preconditions, `AuthGate` checkpoints, `MCPTool` bindings, `FallbackRoutine` recovery edges, and `ContextArtifact` boundaries in a typed graph.
2. **Task 2 — MCP Authentication Evolution:**
   - Local `stdio` vs. Remote Streamable HTTP OAuth 2.1 (`RFC 9728` + `RFC 8414` + mandatory `PKCE S256`)
   - Migrating from Static API Keys to OAuth 2.1 + per-API Audience Binding (`RFC 8707`) & Downstream Delegation (`RFC 8693`)
   - Authentication (`AuthN`) vs. Authorization (`AuthZ`) + Step-Up Human-in-the-Loop Elicitation
   - **Microsoft Context Sharing Release (2026):** Interoperable Context Initiative (`AGENTS.md`, skills, MCP manifests) + Copilot Studio / Work IQ / Agent 365 Purview DLP filtering
   - **Anthropic Claude Agent Release (WAG):** Workload Authorization Grant (`draft-carleton-workload-authz-grant`, `RFC 7523`) for Claude Managed Agents & Claude Tag

---

## Learning Materials & Presentation
* [docs/01-procedural-ontology.md](docs/01-procedural-ontology.md) — Task 1 deep dive + Ontology Mermaid diagram
* [docs/02-mcp-authentication-and-evolution.md](docs/02-mcp-authentication-and-evolution.md) — Task 2 deep dive + Flow & Sequence Mermaid diagrams
* [docs/03-presentation.md](docs/03-presentation.md) — 12-slide presentation deck with speaker notes

---

## Run the Interactive PoC App & Presentation

```powershell
# 1. Start the local server (Presentation + Diagrams + Ontology Runner + Live Auth Lab)
npm start
# Open http://localhost:3000 in your browser

# 2. Or run the self-contained CLI walkthrough
npm run demo

# 3. Run automated verification tests
npm test
```
