# Procedural Ontology & Next-Gen MCP Authentication
### Presentation Deck & Mentor Walkthrough

---

## Slide 1: Title & Core Thesis
**From Fragile Prompts & Static Keys to Governed Agent Systems**
* **Task 1:** Procedural Ontology — deterministic workflow guardrails in knowledge graphs
* **Task 2:** MCP Authentication — OAuth 2.1, per-API scoping, Microsoft Interoperable Context, and Anthropic Claude WAG

*Speaker Note:* Today's AI agents don't fail because LLMs lack intelligence—they fail because they lack **structural workflow constraints** (Procedural Ontology) and **cryptographic identity boundaries** (MCP Auth).

---

## Slide 2: The Problem — Why Vector RAG & API Keys Fail Together
| Layer | Legacy Pattern | Failure Mode in Production |
| :--- | :--- | :--- |
| **Agent Memory** | Vector RAG + Chat Logs | Hallucinated step order, coordination drift, no deterministic error recovery |
| **Tool Auth** | Static API Keys in `.env` | Over-privileged blast radius, zero per-agent audit trail, prompt-injection risk |
| **Context Sharing** | Copy-paste prompts | Vendor lock-in or accidental leakage of private chat history & credentials |

---

## Slide 3: What Is a Procedural Ontology?
* **Semantic Memory:** *What exists* (services, schemas, facts)
* **Episodic Memory:** *What happened* (logs, past runs)
* **Procedural Ontology:** *How work must be executed* — processes, preconditions, **AuthGates**, and fallback routines modeled as typed graph nodes & edges.
* **Key Payoff:** An agent cannot invoke a write tool until the graph's prerequisite verification and `AuthGate` nodes are satisfied.

---

## Slide 4: MCP Transport Split — Local vs. Remote Security
* **`stdio` Transport (Local):**
  * Runs as a local child process for a single user.
  * Credentials come from local environment variables/keyrings.
* **Streamable HTTP Transport (Remote):**
  * Multi-tenant, crosses network boundaries.
  * Standardizes on **OAuth 2.1** with dynamic metadata discovery (`RFC 9728` / `RFC 8414`).

---

## Slide 5: Migrating from API Keys to OAuth 2.1 (and Per-API Auth)
1. **Challenge:** Server returns `401 Unauthorized` + `WWW-Authenticate: Bearer resource_metadata="..."`.
2. **Discovery:** Client reads `/.well-known/oauth-protected-resource` to find the trusted Authorization Server.
3. **PKCE (`S256`):** Mandatory proof-key exchange prevents authorization code interception.
4. **Per-API Audience Binding (`RFC 8707`):** Client requests `resource=https://mcp.billing.local`. Token `aud` is locked to that exact server—stopping cross-API replay.
5. **Downstream API Delegation (`RFC 8693`):** MCP server exchanges incoming token for a narrower downstream API token (never raw passthrough).

---

## Slide 6: Authentication (AuthN) vs. Authorization (AuthZ)
* **Authentication (AuthN — "Who are you?"):**
  * Validating user identity (OIDC / Entra SSO) or workload identity (Claude WAG signed JWT).
  * Failure = `401 Unauthorized`.
* **Authorization (AuthZ — "What may you do?"):**
  * Enforcing `aud == serverURI`, granular `scope` (`incidents:read` vs `incidents:write`), Conditional Access, and **Human-in-the-Loop Elicitation** for destructive actions.
  * Failure = `403 Forbidden`.

---

## Slide 7: Microsoft's Context Sharing Release (2026)
* **Interoperable Context Initiative (Dec 2026):** Microsoft, OpenAI, NVIDIA, and Notion standardizing portable agent context atop **MCP**, **`AGENTS.md`**, and **Agent Skills**.
  * **Portable:** Skills, tool manifests, shared artifacts/runbooks.
  * **Private:** Personal memories, raw chat histories, credentials.
* **Enterprise Governance (Copilot Studio + Work IQ + Agent 365):**
  * Copilot agents exposed as Entra-authenticated MCP / A2A channels.
  * **Agent 365 & Purview DLP** filter Sensitive Information Types (SITs) before context crosses agent boundaries.

---

## Slide 8: Anthropic's Claude Agent Release — WAG
* **WAG (Workload Authorization Grant — `draft-carleton-workload-authz-grant`):**
  * Co-authored by Anthropic, OpenAI, Okta, Defakto, Ping Identity.
  * Used in **Claude Managed Agents** and **Claude Tag**.
* **How it works:**
  * Platform acts as Workload IdP and signs a **short-lived JWT** per agent instance (`sub: agent:claude:worker-42`).
  * Agent exchanges WAG (`RFC 7523`) at the MCP Authorization Server for a scoped access token.
  * **Result:** Zero static API keys, full per-agent auditability, instant single-agent revocation.

---

## Slide 9: Architecture & Auth Flow Diagram
```mermaid
flowchart LR
    Start([Agent Needs MCP Tool]) --> Transport{Transport?}
    Transport -->|stdio| Env[Local Env Key]
    Transport -->|HTTP| Discover["401 -> RFC 9728 Discovery"]
    Discover --> Mode{Flow?}
    Mode -->|Human User| PKCE["OAuth 2.1 + PKCE + RFC 8707"]
    Mode -->|Managed Agent| WAG["Claude WAG (RFC 7523)"]
    Mode -->|Enterprise SSO| XAA["XAA / ID-JAG (RFC 8693)"]
    PKCE --> Token[Scoped Audience-Bound JWT]
    WAG --> Token
    XAA --> Token
    Token --> AuthZ["Verify AuthN + aud + scope"]
    AuthZ -->|Pass| Exec[Execute MCP Tool]
    Exec --> Filter["Microsoft Interoperable Context + Agent 365 DLP Filter"]
```

---

## Slide 10: End-to-End Sequence Diagram
```mermaid
sequenceDiagram
    participant Host as Copilot / Host
    participant Ont as Procedural Ontology
    participant Agent as Claude Agent (WAG)
    participant AS as Auth Server (IdP)
    participant MCP as Remote MCP Server

    Host->>Ont: Execute Procedure
    Ont-->>Agent: Require AuthGate (incidents:read)
    Agent->>MCP: POST /mcp (unauthenticated)
    MCP-->>Agent: 401 + RFC 9728 metadata URL
    Agent->>AS: Present WAG JWT + resource=mcp.incidents.local
    AS-->>Agent: Scoped JWT (aud=mcp.incidents.local)
    Agent->>MCP: POST /mcp + Bearer JWT
    MCP-->>Agent: Verified Tool Output
    Agent->>Ont: Package ContextArtifact
    Ont-->>Host: Share Portable Bundle (Private Data Stripped)
```

---

## Slide 11: Live PoC Architecture (What We Built)
Our local Node.js PoC demonstrates all four concepts with real HTTP endpoints and real cryptographic JWT verification:
1. **Procedural Ontology Engine:** Enforces step prerequisites, `AuthGate` checks, and `onFailure` fallbacks.
2. **OAuth 2.1 + PKCE + RFC 9728/8707 Server:** Live `401` discovery and cross-API audience-replay rejection.
3. **Claude WAG Token Exchange:** Real RSA-signed workload grant exchanged for scoped MCP tokens with per-agent revocation.
4. **Microsoft Interoperable Context Exporter:** Exports portable `AGENTS.md` + ontology skills while Agent 365 DLP strips secrets/PII.

---

## Slide 12: Next Steps & Hands-On Checklist
1. Start the demo app: `npm start` -> open `http://localhost:3000`.
2. Step through the **Presentation & Diagrams** tab.
3. Run the **Procedural Ontology** workflow and intentionally trigger a `401` fallback.
4. Test **API Key vs. OAuth 2.1 vs. Claude WAG vs. Context Sharing** in the live simulator and inspect the HTTP headers & JWT claims.
