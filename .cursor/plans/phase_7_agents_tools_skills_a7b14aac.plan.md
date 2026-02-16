---
name: Phase 7 agents tools skills
overview: "A structured plan to understand Phase 7 (Agents, tools, and skills) of the OpenClaw codebase in depth: agent scope/config, tool registration and policy, skills loading and prompt injection, and the Pi embedded runner with gateway run tracking."
todos: []
isProject: false
---

# Phase 7 In-Depth: Agents, Tools, and Skills

This plan deepens the codebase review plan’s Phase 7 so you can trace agent identity, workspace resolution, tool construction and policy, skills snapshot/prompt flow, and the embedded runner lifecycle.

---

## 1. Agent scope and config

**Goal:** Know how agent ID and workspace are resolved from config and session key, and how identity (name, emoji, messages) is applied.

### 1.1 Agent scope (source of truth)

- **[src/agents/agent-scope.ts](src/agents/agent-scope.ts)** (not `.js` in repo; built as `.js`):
  - `listAgents(cfg)` → filtered `agents.list` entries.
  - `resolveDefaultAgentId(cfg)` → first `default: true` or first agent; fallback `DEFAULT_AGENT_ID` from [src/routing/session-key.ts](src/routing/session-key.ts).
  - `resolveSessionAgentIds({ sessionKey, config })` → `defaultAgentId` + `sessionAgentId` (from parsing `sessionKey` via `parseAgentSessionKey`).
  - `resolveSessionAgentId` → single ID for the session (used by tools and runner).
  - `resolveAgentConfig(cfg, agentId)` → `ResolvedAgentConfig`: name, workspace, agentDir, model, skills, memorySearch, humanDelay, heartbeat, identity, groupChat, subagents, sandbox, tools.
  - `resolveAgentWorkspaceDir(cfg, agentId)`:
    - If agent has `workspace` → `resolveUserPath(configured)`.
    - Else if agent is default → `agents.defaults.workspace` or `resolveDefaultAgentWorkspaceDir(process.env)`.
    - Else → `{stateDir}/workspace-{id}`.
  - `resolveAgentDir(cfg, agentId)` → `agentDir` from config or `{stateDir}/agents/{id}/agent`.
  - `resolveAgentSkillsFilter`, `resolveAgentModelPrimary`, `resolveAgentModelFallbacksOverride`, `resolveEffectiveModelFallbacks` also live here.

### 1.2 Identity (messages, reactions, prefixes)

- **[src/agents/identity.ts](src/agents/identity.ts)**:
  - `resolveAgentIdentity(cfg, agentId)` → `IdentityConfig` from agent config.
  - `resolveAckReaction` → L1 account ackReaction → L2 channel ackReaction → L3 `messages.ackReaction` → L4 agent identity emoji → default "👀".
  - `resolveIdentityNamePrefix`, `resolveIdentityName`, `resolveMessagePrefix`, `resolveResponsePrefix` (channel/account/global/agent precedence).
  - `resolveHumanDelayConfig`, `resolveEffectiveMessagesConfig` (used for typing/delays and message formatting).

**Check:** From `getReplyFromConfig` in [src/auto-reply/reply/get-reply.ts](src/auto-reply/reply/get-reply.ts): trace `resolveSessionAgentId` → `resolveAgentWorkspaceDir` → `ensureAgentWorkspace`; then trace `resolveAgentIdentity` / `resolveMessagePrefix` where the reply is built or routed.

---

## 2. Tools: registration, session tools, and policy

**Goal:** See how the tool list is built for an agent run, where session tools live, and how allow/deny and owner-only policy are applied.

### 2.1 Tool list construction (two layers)

- **Gateway/auto-reply path (full coding tools):**  
  [src/agents/pi-tools.ts](src/agents/pi-tools.ts) → `createOpenClawCodingTools()`. This:
  - Resolves sandbox context, workspace, agent dir, and tool policy (see below).
  - Builds **built-in Pi/coding tools** (exec, read, write, edit, apply_patch, process, etc.) and then appends **OpenClaw tools** via `createOpenClawTools()`.
- **OpenClaw tools (no exec/read/write):**  
  [src/agents/openclaw-tools.ts](src/agents/openclaw-tools.ts) → `createOpenClawTools()`. Returns a flat list that includes:
  - Session tools: `createSessionsListTool`, `createSessionsHistoryTool`, `createSessionsSendTool`, `createSessionsSpawnTool`, `createSessionStatusTool`.
  - Messaging: `createMessageTool`.
  - Other: `createAgentsListTool`, `createNodesTool`, `createCronTool`, `createGatewayTool`, `createSubagentsTool`, `createTtsTool`, `createBrowserTool`, `createCanvasTool`, web_search, web_fetch, image (if agentDir), plus **plugin tools** from `resolvePluginTools()`.
- **Where used:**
  - Auto-reply: [src/auto-reply/reply/agent-runner-execution.ts](src/auto-reply/reply/agent-runner-execution.ts) calls `runEmbeddedPiAgent()` with run params; tools are built inside the embedded runner.
  - Embedded run: [src/agents/pi-embedded-runner/run/attempt.ts](src/agents/pi-embedded-runner/run/attempt.ts) calls `createOpenClawCodingTools()` with exec overrides, session key, channel/group context, and sandbox; result is passed as `builtInTools` / `customTools` into the Pi session.
  - Context report (no exec): [src/auto-reply/reply/commands-context-report.ts](src/auto-reply/reply/commands-context-report.ts) builds a tool list with `createOpenClawCodingTools()` for the system prompt report only.
  - Inline skill→tool: [src/auto-reply/reply/get-reply-inline-actions.ts](src/auto-reply/reply/get-reply-inline-actions.ts) uses `createOpenClawTools()` (no coding tools) to run a single tool for a skill command.

### 2.2 Session tools (Agent-to-Agent)

- **Definitions:**
  - [src/agents/tools/sessions-list-tool.ts](src/agents/tools/sessions-list-tool.ts): `sessions_list` — calls gateway `sessions.list`, supports kinds/limit/activeMinutes/messageLimit; sandboxed context can restrict to spawned sessions.
  - [src/agents/tools/sessions-history-tool.ts](src/agents/tools/sessions-history-tool.ts): `sessions_history` — fetches transcript for another session; caps and strips large payloads.
  - [src/agents/tools/sessions-send-tool.ts](src/agents/tools/sessions-send-tool.ts): `sessions_send` — send message to another session (fire-and-forget or wait); uses `agent-step` for running the target agent.
- **Helpers:** [src/agents/tools/sessions-helpers.ts](src/agents/tools/sessions-helpers.ts) (e.g. `resolveSandboxedSessionToolContext`, `classifySessionKind`, `createAgentToAgentPolicy`), [src/agents/tools/agent-step.ts](src/agents/tools/agent-step.ts) (run agent step for sessions_send).

### 2.3 Tool policy

- **[src/agents/tool-policy.ts](src/agents/tool-policy.ts):**  
  `TOOL_GROUPS` (e.g. `group:sessions`, `group:openclaw`), `TOOL_PROFILES` (minimal, coding, messaging, full), `applyOwnerOnlyToolPolicy`, and pipeline entry points.
- **[src/agents/pi-tools.policy.ts](src/agents/pi-tools.policy.ts):**  
  `resolveEffectiveToolPolicy()` (config + session + model provider/id), allow/deny and plugin allowlist; subagent depth policy (e.g. deny `sessions_list`/`sessions_history` at leaf).  
  `createOpenClawCodingTools()` uses this to produce the final allowlist and passes it as `pluginToolAllowlist` into `createOpenClawTools()`.
- **[src/agents/tool-policy-pipeline.ts](src/agents/tool-policy-pipeline.ts):**  
  Applies profile + allow/deny + plugin allowlist (e.g. `applyToolPolicyPipeline()` used from pi-tools).
- **Sandbox:** [src/agents/sandbox/constants.ts](src/agents/sandbox/constants.ts) and sandbox tool policy restrict session tools in sandboxed runs; [src/agents/sandbox/tool-policy.ts](src/agents/sandbox/tool-policy.ts) resolves sandbox-specific policy.

**Check:** Trace one invocation: e.g. `openclaw agent --message "Hello"` (CLI uses embedded runner with tools disabled per [src/agents/cli-runner.ts](src/agents/cli-runner.ts) “Tools are disabled”). For a channel message, trace: `getReplyFromConfig` → `runPreparedReply` → `followupRun.run` (includes `skillsSnapshot`, no tools there) → `runReplyAgent` → `runAgentTurnWithFallback` → `runEmbeddedPiAgent` → `runEmbeddedAttempt` in attempt.ts where `createOpenClawCodingTools()` is called and tools are passed into the Pi session. Open [src/agents/tools/sessions-list-tool.ts](src/agents/tools/sessions-list-tool.ts) and see `name: "sessions_list"`, `execute` calling `callGateway({ method: "sessions.list", ... })`.

---

## 3. Skills: loading, snapshot, and prompt injection

**Goal:** Understand where skills are loaded from (bundled, managed, workspace, plugin), how a snapshot is built and filtered, and how the skills prompt is injected into the system prompt.

### 3.1 Skill entries and snapshot

- **[src/agents/skills/workspace.ts](src/agents/skills/workspace.ts):**
  - `loadSkillEntries(workspaceDir, opts)` — loads from extra (config), bundled, managed (`~/.openclaw/skills`), agents-skills (personal/project), and workspace `skills`; merges by name with precedence: extra &lt; bundled &lt; managed &lt; agents-skills-personal &lt; agents-skills-project &lt; workspace.
  - `buildWorkspaceSkillSnapshot(workspaceDir, opts)` — uses `loadSkillEntries` (or provided `entries`), filters by `skillFilter` and eligibility, returns `SkillSnapshot` with `prompt` and `skills`/`resolvedSkills`.
  - `buildWorkspaceSkillsPrompt(workspaceDir, opts)` — builds the text blob for the system prompt from eligible entries (formats with `formatSkillsForPrompt`).
  - `resolveSkillsPromptForRun({ skillsSnapshot, entries, config, workspaceDir })` — returns `skillsSnapshot.prompt` if available, else builds from `entries`/workspace; used by embedded runner and compact.
- **Public API:** [src/agents/skills.ts](src/agents/skills.ts) re-exports `buildWorkspaceSkillSnapshot`, `buildWorkspaceSkillsPrompt`, `resolveSkillsPromptForRun`, `loadWorkspaceSkillEntries`, etc., and types from [src/agents/skills/types.ts](src/agents/skills/types.ts).

### 3.2 Where snapshot is produced and stored

- **Auto-reply run:**  
  In [src/auto-reply/reply/get-reply-run.ts](src/auto-reply/reply/get-reply-run.ts), `ensureSkillSnapshot()` is called (from [src/auto-reply/reply/session-updates.ts](src/auto-reply/reply/session-updates.ts)) with `workspaceDir`, `skillFilter` (from agent + opts), and session/store. It returns `skillsSnapshot` (and may persist it on `sessionEntry`). That `skillsSnapshot` is placed on `followupRun.run.skillsSnapshot` and passed into `runReplyAgent` → `runEmbeddedPiAgent`.
- **ensureSkillSnapshot** (session-updates.ts): Uses `buildWorkspaceSkillSnapshot(workspaceDir, { config, skillFilter, eligibility: { remote: getRemoteSkillEligibility() }, snapshotVersion })`; optionally writes back to session store and triggers system sent state.

### 3.3 Skills prompt in system prompt

- **[src/agents/system-prompt.ts](src/agents/system-prompt.ts):**
  - `buildSkillsSection({ skillsPrompt, isMinimal, readToolName })` — if not minimal and `skillsPrompt` is non-empty, adds “## Skills (mandatory)” and instructions to read SKILL.md with the read tool; then appends `skillsPrompt`.
  - `buildAgentSystemPrompt(params)` accepts `skillsPrompt?: string`; passes it into `buildSkillsSection` and embeds it in the full system prompt.
- **Embedded runner:**  
  [src/agents/pi-embedded-runner/run/attempt.ts](src/agents/pi-embedded-runner/run/attempt.ts) calls `resolveSkillsPromptForRun({ skillsSnapshot: params.skillsSnapshot, workspaceDir, config })` to get `skillsPrompt` and passes it to `buildEmbeddedSystemPrompt()` in [src/agents/pi-embedded-runner/system-prompt.ts](src/agents/pi-embedded-runner/system-prompt.ts), which forwards to `buildAgentSystemPrompt({ skillsPrompt, ... })`.

**Check:** Run a test in [src/agents/skills.resolveskillspromptforrun.e2e.test.ts](src/agents/skills.resolveskillspromptforrun.e2e.test.ts) or [src/agents/skills.build-workspace-skills-prompt.prefers-workspace-skills-managed-skills.e2e.test.ts](src/agents/skills.build-workspace-skills-prompt.prefers-workspace-skills-managed-skills.e2e.test.ts). Trace: `ensureSkillSnapshot` → `buildWorkspaceSkillSnapshot` → `resolveSkillsPromptForRun` → `buildEmbeddedSystemPrompt` → `buildAgentSystemPrompt` and confirm the “Skills (mandatory)” block appears when `skillsPrompt` is set.

### 3.4 Docs

- [docs/tools/skills.md](docs/tools/skills.md): Locations (bundled, managed, workspace), precedence, per-agent vs shared, ClawHub, plugin skills.
- [docs/tools/creating-skills.md](docs/tools/creating-skills.md): Creating a skill (SKILL.md, frontmatter, optional tools).

---

## 4. Pi embedded runner and gateway run tracking

**Goal:** See how an embedded agent run is started, how tools and system prompt are applied, and how the gateway tracks active runs for restart safety.

### 4.1 Entry and parameters

- **runEmbeddedPiAgent:** [src/agents/pi-embedded-runner/run.ts](src/agents/pi-embedded-runner/run.ts) (or main export) and params in [src/agents/pi-embedded-runner/run/params.ts](src/agents/pi-embedded-runner/run/params.ts). High-level flow: resolve workspace, model, auth; then call into run/attempt.
- **runEmbeddedAttempt:** [src/agents/pi-embedded-runner/run/attempt.ts](src/agents/pi-embedded-runner/run/attempt.ts):
  - Resolves workspace, agent dir, model, auth profile.
  - Builds tools: `createOpenClawCodingTools()` with full run context (exec overrides, session key, channel/group, sandbox, policy).
  - Gets `skillsPrompt` via `resolveSkillsPromptForRun({ skillsSnapshot, workspaceDir, config })`.
  - Creates Pi session with `builtInTools` and `customTools` (and client tools if any); applies system prompt override that includes skills.
  - Runs the model loop (streaming, tool calls, etc.) and returns result.

### 4.2 Active run tracking (restart safety)

- **[src/agents/pi-embedded-runner/runs.ts](src/agents/pi-embedded-runner/runs.ts):**
  - `ACTIVE_EMBEDDED_RUNS` = `Map<sessionId, EmbeddedPiQueueHandle>` (queueMessage, isStreaming, isCompacting, abort).
  - `registerEmbeddedRun(sessionId, handle)` → `ACTIVE_EMBEDDED_RUNS.set(sessionId, handle)`; on run end, `ACTIVE_EMBEDDED_RUNS.delete(sessionId)` and notifies waiters.
  - `getActiveEmbeddedRunCount()` → `ACTIVE_EMBEDDED_RUNS.size`.
  - `queueEmbeddedPiMessage`, `abortEmbeddedPiRun`, `isEmbeddedPiRunActive`, `isEmbeddedPiRunStreaming`, `waitForEmbeddedPiRunEnd`.
- **Gateway use:**  
  [src/gateway/server.impl.ts](src/gateway/server.impl.ts) and [src/gateway/server-reload-handlers.ts](src/gateway/server-reload-handlers.ts) import `getActiveEmbeddedRunCount`; reload/session-delete logic can block or warn when `embeddedRuns > 0` so the gateway doesn’t tear down while runs are active.

**Check:** In runs.ts, find where `registerEmbeddedRun` is called (from attempt.ts or the code that starts the Pi session). Then run `openclaw gateway run` and send a message that triggers an agent run; inspect logs or add a temporary log to confirm the run is registered and then removed on completion. Optionally trigger a reload and confirm the handler considers `getActiveEmbeddedRunCount()`.

---

## 5. End-to-end flow (recap)

```mermaid
sequenceDiagram
  participant Channel
  participant Dispatch
  participant GetReply
  participant RunPrepared
  participant RunAgent
  participant EmbeddedRunner
  participant PiSession
  participant RunsRegistry

  Channel->>Dispatch: inbound message
  Dispatch->>GetReply: getReplyFromConfig
  GetReply->>GetReply: resolveSessionAgentId, resolveAgentWorkspaceDir
  GetReply->>RunPrepared: runPreparedReply
  RunPrepared->>RunPrepared: ensureSkillSnapshot -> skillsSnapshot
  RunPrepared->>RunAgent: runReplyAgent(followupRun with skillsSnapshot)
  RunAgent->>EmbeddedRunner: runEmbeddedPiAgent(followupRun.run)
  EmbeddedRunner->>RunsRegistry: registerEmbeddedRun(sessionId, handle)
  EmbeddedRunner->>EmbeddedRunner: createOpenClawCodingTools, resolveSkillsPromptForRun
  EmbeddedRunner->>PiSession: create session with tools + system prompt (skillsPrompt)
  PiSession->>PiSession: model loop (tool calls, streaming)
  PiSession->>EmbeddedRunner: done
  EmbeddedRunner->>RunsRegistry: unregister run
```

---

## 6. Suggested order and checks

1. **Agent scope:** Read [src/agents/agent-scope.ts](src/agents/agent-scope.ts) and [src/agents/identity.ts](src/agents/identity.ts); trace from `getReplyFromConfig` (agentId, workspaceDir, identity usage).
2. **Tools:** Read [src/agents/openclaw-tools.ts](src/agents/openclaw-tools.ts) (list of tools), then [src/agents/pi-tools.ts](src/agents/pi-tools.ts) (how coding + OpenClaw tools are combined and policy applied). Trace one session tool (e.g. `sessions_list`) from definition to `createOpenClawTools` and into `runEmbeddedAttempt`.
3. **Skills:** Read [src/agents/skills/workspace.ts](src/agents/skills/workspace.ts) (`loadSkillEntries`, `buildWorkspaceSkillSnapshot`, `buildWorkspaceSkillsPrompt`, `resolveSkillsPromptForRun`). Trace `ensureSkillSnapshot` in get-reply-run → `followupRun.run.skillsSnapshot` → `resolveSkillsPromptForRun` in attempt.ts → `buildAgentSystemPrompt(skillsPrompt)`.
4. **Pi embedded runner:** Read [src/agents/pi-embedded-runner/runs.ts](src/agents/pi-embedded-runner/runs.ts) and the tool/skills wiring in [src/agents/pi-embedded-runner/run/attempt.ts](src/agents/pi-embedded-runner/run/attempt.ts); confirm gateway usage of `getActiveEmbeddedRunCount` in server-reload-handlers and server.impl.

Final check: Run `openclaw agent --message "Hello"` and trace which agent id and workspace are used (agent-scope + workspace resolution); then open one tool definition (e.g. [src/agents/tools/sessions-list-tool.ts](src/agents/tools/sessions-list-tool.ts)) and follow its registration in `createOpenClawTools` and invocation path from the Pi session.
