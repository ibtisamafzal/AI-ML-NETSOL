# Task 2: MCP Authentication, OAuth 2.1, Microsoft Context Sharing & Claude WAG

> **Mentor Takeaway:**  
> Early AI prototypes treated tools like scripts: drop an API key in `.env` and let the model call everything. Production multi-user, multi-agent systems require **verifiable identity (AuthN)**, **least-privilege scoped access (AuthZ)**, **audience binding per API**, **portable context governance (Microsoft)**, and **ephemeral per-agent workload credentials (Claude WAG)**.

---

## 1. MCP Authentication Foundations: `stdio` vs. Remote HTTP

The **Model Context Protocol (MCP)** splits authentication rules cleanly by transport:

| Transport | Where It Runs | Auth Mechanism | Why |
| :--- | :--- | :--- | :--- |
| **`stdio`** | Local child process on user's machine | Environment variables / local OS keyring | Single user, no network boundary; OAuth browser dance is unnecessary. |
| **Streamable HTTP / SSE** | Remote server across network / enterprise | **OAuth 2.1** (mandatory PKCE `S256` + Metadata Discovery) | Multi-user, untrusted clients, enterprise SSO, auditability, revocation. |

---

## 2. The Evolution: From Static API Keys to OAuth 2.1 (and Per-API Auth)

### Why Static API Keys Break Down
1. **Over-broad blast radius:** A static key typically grants the permissions of whoever created it (often an admin) across *all* endpoints.
2. **No user or agent attribution:** Audit logs only see `api_key_991a`—never *which user* triggered the action or *which agent instance* executed it.
3. **Hard to revoke surgically:** Revoking one leaked or misbehaving agent's key breaks every other script or agent sharing that key.
4. **Prompt injection amplification:** If an untrusted document tricks an LLM into calling `delete_database`, a static key obeys unconditionally.

### How OAuth 2.1 Fixes This (Including Auth for Specific APIs)
The MCP Authorization Specification turns every remote MCP server into an **OAuth 2.1 Resource Server** paired with an **Authorization Server (AS)** (e.g., Microsoft Entra ID, Okta, Auth0, Keycloak):

1. **Dynamic Discovery (`RFC 9728` + `RFC 8414`):**  
   The client doesn't hardcode auth URLs. An unauthenticated request gets:
   ```http
   HTTP/1.1 401 Unauthorized
   WWW-Authenticate: Bearer resource_metadata="https://mcp.billing.example/.well-known/oauth-protected-resource", scope="billing:read"
   ```
   The client fetches that metadata to discover the trusted Authorization Server.
2. **Mandatory PKCE (`S256`):**  
   Prevents authorization code interception for desktop, CLI, and SPA MCP clients.
3. **Auth for Specific APIs via Resource Indicators (`RFC 8707`):**  
   Crucial for **confused-deputy & token-replay prevention**. When requesting a token, the MCP client sends:
   ```
   resource=https://mcp.billing.example
   scope=invoices:read
   ```
   The issued JWT contains `"aud": "https://mcp.billing.example"`. If a compromised client tries to replay that token against `https://mcp.repo.example`, the Repo MCP server rejects it (`403 invalid_audience`).
4. **Downstream API Delegation (Token Exchange `RFC 8693` / On-Behalf-Of):**  
   An MCP server often calls *another* downstream API (e.g., GitHub API, Microsoft Graph, Stripe). Rather than passing the raw incoming token blindly (*token passthrough*, an anti-pattern!), the MCP server exchanges its incoming token at the AS for a **narrower downstream token** targeted specifically at that downstream API.
5. **Enterprise-Managed Authorization (XAA / `ID-JAG`):**  
   Using `RFC 8693` + `RFC 7523`, corporate IdPs issue an **Identity Assertion JWT Authorization Grant (ID-JAG)** so employees get zero-touch SSO across approved MCP servers without consent-popup fatigue, while IT retains central revocation.

---

## 3. Authentication (AuthN) vs. Authorization (AuthZ) in MCP

Many developers blur these two—keep them strictly separated:

| Dimension | **Authentication (AuthN)** | **Authorization (AuthZ)** |
| :--- | :--- | :--- |
| **Core Question** | *"Who is calling?"* | *"What are they allowed to do right now?"* |
| **In MCP** | Verifying the human user (OIDC ID token / Entra SSO) and/or the agent workload identity (**WAG** signed JWT). | Checking JWT `aud` (Resource Indicator), `scope` (`incidents:write`), tool-level RBAC/ABAC, Conditional Access, and **Human-in-the-Loop Elicitation** for destructive writes. |
| **Failure Code** | `401 Unauthorized` (missing, expired, or invalid signature) | `403 Forbidden` (valid identity, but wrong `aud` or insufficient `scope`) |

---

## 4. Microsoft's Context Sharing Release (2026)

Microsoft's 2026 updates connect **cross-vendor interoperability** with **enterprise identity & DLP governance**:

1. **The "Interoperable Context" Initiative (December 2026):**  
   Launched by **Microsoft, OpenAI, NVIDIA, and Notion**, defining open standards atop **MCP**, **`AGENTS.md`**, **Agent Skills**, and **Agent Plugins** so operational context moves seamlessly across vendors.
   * **Portable Context (Shared):** Knowledge artifacts, reusable skills, tool/MCP manifests, `AGENTS.md` instructions, and structured summaries.
   * **Private Context (Isolated):** Personal conversation histories, user-specific memory weights, and raw credentials remain private to the originating platform.
2. **Microsoft Ecosystem Architecture:**
   * **Work IQ:** Gathers Microsoft 365 signals (emails, files, meetings) into structured organizational context.
   * **Copilot Studio MCP & A2A Channels:** Publishes Copilot agents as remote MCP servers secured by **Microsoft Entra ID** (`On-Behalf-Of` user identity).
   * **Agent 365 & Purview DLP:** Governs autonomous agents with **Entra Agent ID**, least-privilege **context filtering** (stripping unrelated deal data or Sensitive Information Types before prompt ingestion), and step-up human-in-the-loop elicitation for write actions in the Microsoft MCP Server for IT Admins.

---

## 5. Anthropic's Claude Agent Release: WAG (Workload Authorization Grant)

When Claude runs autonomously in the background (via **Claude Managed Agents** or **Claude Tag**), there may not be an interactive browser session for every sub-agent step. Historically, teams fell back to a single shared service-account API key.

**WAG (`draft-carleton-workload-authz-grant`)**—co-authored by Anthropic, OpenAI, Okta, Defakto, and Ping Identity—eliminates static secrets for agents:

1. **Agent Identity per Instance:** The agent runtime (e.g., Claude Managed Agents) acts as a **Workload Identity Provider** and signs a **short-lived JWT grant** (seconds to a few minutes TTL) identifying a specific agent instance (e.g., `sub: agent:claude-managed:triage-42`).
2. **Cryptographic Exchange (`RFC 7523` JWT Bearer Grant):** The agent presents this signed WAG to an MCP server's Authorization Server. Because the AS already trusts the platform's JWKS public key, it validates the workload grant and mints a **tightly scoped, short-lived MCP access token**.
3. **Why WAG Wins:**
   * **Zero static secrets** stored in agent sandboxes or prompt configs.
   * **Per-agent auditability:** Logs show *exactly* which agent instance invoked a tool.
   * **Surgical revocation:** Revoking `triage-42` leaves `triage-43` untouched.

---

## 6. Flow Diagram: Auth Decision & Context Governance

```mermaid
flowchart LR
    Start([Agent Needs MCP Tool]) --> Transport{Transport Type?}
    Transport -->|Local stdio| Env[Read Local Env / Keyring]
    Transport -->|Remote HTTP| HasToken{Has Valid Scoped Token\nfor Target Resource?}

    HasToken -->|No| Discover["GET /.well-known/oauth-protected-resource\n(RFC 9728)"]
    Discover --> Mode{Actor Type?}

    Mode -->|Interactive Human User| OAuth["OAuth 2.1 + PKCE (S256)\n+ Resource Indicator (RFC 8707)"]
    Mode -->|Managed Background Agent| WAG["Claude WAG: Sign Short-Lived\nWorkload JWT (RFC 7523)"]
    Mode -->|Enterprise SSO Zero-Touch| XAA["Enterprise XAA / ID-JAG\n(RFC 8693 Token Exchange)"]

    OAuth --> ValidateAS[AS Issues Audience-Bound Scoped Token]
    WAG --> ValidateAS
    XAA --> ValidateAS

    ValidateAS --> HasToken
    HasToken -->|Yes| AuthZ{"MCP Server AuthZ Check:\n1. Signature (AuthN)\n2. aud == Server URI\n3. scope covers Tool"}
    AuthZ -->|Fail| Reject["401 / 403 -> Trigger Ontology Fallback"]
    AuthZ -->|Pass| StepUp{Write / Destructive Action?}
    StepUp -->|Yes| Elicit[Human-in-the-Loop Elicitation]
    StepUp -->|No| Exec[Execute MCP Tool]
    Elicit -->|Approved| Exec

    Exec --> ContextFilter["Microsoft Agent 365 / Interoperable Context:\nStrip Private Memory & PII -> Export Portable Bundle"]
```

---

## 7. Sequence Diagram: End-to-End Handshake (OAuth 2.1 + WAG + Context Sharing)

```mermaid
sequenceDiagram
    autonumber
    participant User as Human / Copilot Host
    participant Ontology as Procedural Ontology Engine
    participant Agent as Claude Managed Agent (WAG Runtime)
    participant AS as Authorization Server (IdP / Entra / Okta)
    participant MCP as Remote MCP Server (Resource Server)

    User->>Ontology: Start "Cross-Org Incident Remediation"
    Ontology-->>Agent: Enforce AuthGate before tool call

    Agent->>MCP: POST /mcp/tools/call (no token)
    MCP-->>Agent: 401 Unauthorized + WWW-Authenticate (RFC 9728 metadata URL)

    Agent->>MCP: GET /.well-known/oauth-protected-resource
    MCP-->>Agent: { authorization_servers: [AS], resource: "https://mcp.incidents.local" }

    alt Interactive User Flow (OAuth 2.1 + PKCE)
        User->>AS: GET /authorize (code_challenge S256, resource, scope)
        AS-->>User: Authorization Code
        Agent->>AS: POST /token (code, code_verifier, resource)
    else Autonomous Agent Flow (Claude WAG)
        Agent->>Agent: Mint short-lived signed WAG JWT (sub: agent-42, exp: 60s)
        Agent->>AS: POST /token (grant_type=jwt-bearer, assertion=WAG_JWT, resource)
    end

    AS-->>Agent: Scoped Access Token (aud: mcp.incidents.local, scope: incidents:read)

    Agent->>MCP: POST /mcp/tools/call (Authorization: Bearer <token>)
    MCP->>MCP: Verify AuthN (JWT sig) + AuthZ (aud & scope)
    MCP-->>Agent: Tool Result + Raw Incident Data

    Agent->>Ontology: Produce ContextArtifact
    Ontology->>Ontology: Apply Interoperable Context + Agent 365 DLP Filter
    Note over Ontology,User: Portable bundle (AGENTS.md + sanitized summary) shared;<br/>private transcripts & secrets stripped.
```
