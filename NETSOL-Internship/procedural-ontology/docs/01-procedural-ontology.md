# Task 1: Understanding Procedural Ontology

> **Mental Model in One Sentence:**  
> If a *knowledge graph* stores **what things exist** (semantic memory) and a *log* stores **what happened** (episodic memory), a **Procedural Ontology** is the formal, machine-verifiable rulebook of **how work must be done**—modeling actions, prerequisites, auth gates, state transitions, and recovery paths as first-class graph citizens.

---

## 1. Why Traditional AI Memory Breaks Down in Production

Most early AI agents rely on two memory patterns:
1. **Flat conversational history** (context window): forgets rules as conversations grow and mixes instructions with untrusted data.
2. **Vector RAG (Embeddings)**: great at finding *topically similar* text chunks, terrible at enforcing *strict operational order*.

### The Three Failure Modes of Vector-Only Agents
* **Ordering & Prerequisite Violations:** Vector search might retrieve *"Step 4: Deploy to Production"* because it shares keywords with your prompt, while missing *"Step 2: Acquire OAuth Token with `deploy:write` scope"* or *"Step 3: Run Security Scan"*.
* **Coordination Drift in Multi-Agent Systems:** When Agent A (Microsoft Copilot) hands off a task to Agent B (Claude Managed Agent), raw prose instructions are interpreted probabilistically. Both agents drift into incompatible assumptions.
* **No Deterministic Error Recovery:** When an API returns `401 Unauthorized` or `403 Insufficient Scope`, vector search only finds similar error text. A graph lets the agent traverse a typed edge:  
  `Error(401) --[remediatedBy]--> Procedure(OAuth_Discovery_And_Token_Exchange)`.

---

## 2. The Three Pillars of Agent Memory

| Memory Type | Analogy | What It Stores | Example |
| :--- | :--- | :--- | :--- |
| **Semantic Memory** | Encyclopedia | Entities, facts, domain concepts | *"Service X exposes `/tools/refund` and requires `billing:write`."* |
| **Episodic Memory** | Diary / Audit Log | Timestamped past executions & outcomes | *"At 14:02 UTC, Agent-42 called `refund` and succeeded."* |
| **Procedural Memory** | Runbook + State Machine | **Skills, preconditions, control flow, auth gates, fallbacks** | *"To issue a refund: verify ticket -> obtain RFC 8707 token -> elicit human approval if > \$500 -> invoke tool."* |

A **Procedural Ontology** formalizes procedural memory with an **ontology** (a strict schema of allowed node types, edge types, and invariants) so an LLM cannot hallucinate invalid transitions.

---

## 3. Anatomy of a Procedural Ontology

In our PoC (`src/ontology.js`), we model a Procedural Ontology as a typed directed graph with strict invariants:

### Core Classes (Node Types)
1. **`Procedure`**: Top-level goal (e.g., `CrossOrgIncidentRemediation`).
2. **`Step`**: An atomic operational unit with preconditions (`requiresState`, `requiresContext`) and postconditions (`producesContext`).
3. **`AuthGate`**: A mandatory security checkpoint attached to a step (e.g., `OAuth21_PKCE`, `WAG_WorkloadGrant`, `HumanElicitation`).
4. **`MCPTool`**: External capability invoked over MCP (`tools/call`), bound to a specific canonical Resource URI (`https://mcp.incidents.local`).
5. **`FallbackRoutine`**: Deterministic recovery node reached when a step fails with a specific error class (`401_TOKEN_EXPIRED`, `403_INSUFFICIENT_SCOPE`).
6. **`ContextArtifact`**: Portable or private output produced by a step (aligned with Microsoft's Interoperable Context model).

### Core Predicates (Edge Types)
* `hasEntryStep`: `Procedure -> Step`
* `nextStep`: `Step -> Step` (sequential dependency)
* `requiresAuth`: `Step -> AuthGate` (blocks execution until verified credential exists)
* `invokesTool`: `Step -> MCPTool`
* `onFailure`: `Step -> FallbackRoutine`
* `producesContext`: `Step -> ContextArtifact`

---

## 4. How Procedural Ontology Connects to MCP Authentication

Think of **Procedural Ontology** as the *brain's execution contract* and **MCP Auth** as the *cryptographic enforcement boundary*:

1. **Before** calling a sensitive MCP tool, the Procedural Ontology checks the graph: *"Does this step have a `requiresAuth` edge?"*
2. If yes, the agent cannot skip straight to `tools/call`. The ontology forces a transition through the `AuthGate` node (e.g., discovering Protected Resource Metadata via `RFC 9728`, acquiring an audience-bound token via `RFC 8707`, or requesting a short-lived **WAG** token).
3. When sharing results across platforms (e.g., Microsoft Interoperable Context), the ontology tags each `ContextArtifact` as **`portable`** (skills, incident summary, tool manifest) or **`private`** (raw chat transcripts, credentials, PII), ensuring secrets never leak across agent boundaries.

---

## 5. Ontology Graph Diagram (Visual Overview)

```mermaid
flowchart TD
    Goal(["Procedure: Cross-Org Incident Remediation"]) -->|hasEntryStep| S1["Step 1: Fetch Context Bundle"]
    S1 -->|requiresAuth| A1{{"AuthGate: Entra / OAuth 2.1 Token\naud: mcp.context.local"}}
    A1 -->|verified| S2["Step 2: Diagnose via MCP Tool"]
    S2 -->|requiresAuth| A2{{"AuthGate: Claude WAG Grant\nRFC 7523 + scope: incidents:read"}}
    A2 -->|verified| S3["Step 3: Apply Remediation"]
    S3 -->|requiresAuth| A3{{"AuthGate: Step-Up / Human Elicitation\nscope: incidents:write"}}
    A3 -->|approved| S4["Step 4: Export Portable Context"]
    S4 -->|producesContext| C1["ContextArtifact: Incident Runbook\nclassification: PORTABLE"]
    S4 -.->|blocked by Agent 365 DLP| C2["Private Chat & Credentials\nclassification: PRIVATE (Stripped)"]

    S2 -.->|"onFailure (401/403)"| F1["Fallback: Re-run RFC 9728 Discovery\n& Refresh Scoped Token"]
    F1 -.-> S2
```
