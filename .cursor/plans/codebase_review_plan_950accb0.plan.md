---
name: Codebase review plan
overview: "A structured, module-by-module plan for a future main developer to review and understand the OpenClaw codebase: entry points, CLI, config, gateway, channels, routing, auto-reply, agents, plugins, media, infra, extensions, apps, and docs."
todos: []
isProject: false
---

# OpenClaw Codebase Review Plan (Future Main Developer)

This plan walks through the repo **step by step, module by module**, so you can build a mental model of how the system fits together. Each phase focuses on one area and points to the key files and flows.

---

## Phase 0: Orientation

**Goal:** Know what the product is and how the repo is laid out.

- **Product:** OpenClaw is a _personal AI assistant_ you run locally. It connects to messaging channels (WhatsApp, Telegram, Slack, Discord, Signal, iMessage, etc.) and a single **Gateway** (control plane) at `ws://127.0.0.1:18789`. Clients: CLI, WebChat, macOS app, iOS/Android nodes.
- **Read:** [README.md](README.md) (sections “How it works”, “Key subsystems”), [AGENTS.md](AGENTS.md) (Project structure, Build/Test, Coding style).
- **Layout:**
  - **Source:** `src/` — all core TypeScript (CLI, gateway, channels, agents, config, media, infra).
  - **Entry:** `openclaw.mjs` → `dist/entry.js` (from [src/entry.ts](src/entry.ts)); entry normalizes argv, applies profile, then calls [src/cli/run-main.ts](src/cli/run-main.ts) `runCli()`.
  - **Extensions:** `extensions/*` — workspace packages (channel plugins, voice-call, memory, etc.); many channels live here and are loaded by the plugin runtime.
  - **Apps:** `apps/macos`, `apps/ios`, `apps/android` — native UIs; **UI:** `ui/` — Control UI (dashboard) and related frontend.
  - **Docs:** `docs/` — Mintlify site (root-relative links, no `.md` in links); `docs/zh-CN/` is generated (i18n).

**Check:** Run `pnpm install && pnpm build`, then `pnpm openclaw --help` and skim `pnpm openclaw status --help`.

---

## Phase 1: CLI and program structure

**Goal:** Understand how a command like `openclaw gateway run` or `openclaw agent` is registered and executed.

1. **Entry and bootstrap**

- [src/entry.ts](src/entry.ts): respawn for Node warning suppression, profile parsing (`--profile`), then `import("./cli/run-main.js").then(({ runCli }) => runCli(process.argv))`.
- [src/cli/run-main.ts](src/cli/run-main.ts): `runCli()` — normalize argv, optional early route (`tryRouteCli`), then build Commander program and parse.

2. **Program and command registration**

- [src/cli/program/build-program.ts](src/cli/program/build-program.ts) / [program.js](src/cli/program.js): `buildProgram()` creates the root Commander `program`.
- [src/cli/program/command-registry.ts](src/cli/program/command-registry.ts): **core commands** (e.g. `onboard`, `config`, `message`, `agent`, `status`, `doctor`, `gateway` is not here — it’s a subcli).
- [src/cli/program/register.subclis.ts](src/cli/program/register.subclis.ts): **subclis** (e.g. `gateway`, `daemon`, `node`, `models`, `pairing`, `channels`, `plugins`, `tui`, `sandbox`). Lazy registration by primary command name.
- [src/cli/route.ts](src/cli/route.ts): optional “route first” path that runs a separate process (e.g. `gateway run` via [src/cli/gateway-cli/run.ts](src/cli/gateway-cli/run.ts)) before the main program.

3. **Key CLI surfaces**

- Gateway: [src/cli/gateway-cli/register.ts](src/cli/gateway-cli/register.ts), [src/cli/gateway-cli/run.ts](src/cli/gateway-cli/run.ts) — `openclaw gateway run`, port, bind, etc.
- Agent: [src/cli/program/register.agent.js](src/cli/program/register.agent.js) (referenced from command-registry) — `openclaw agent`.
- Plugin CLI: [src/plugins/cli.js](src/plugins/cli.js) — registers plugin-provided commands; called from run-main after primary command is known.

**Check:** Trace one invocation: e.g. `openclaw status` (core) and `openclaw gateway run` (subcli + optional route).

---

## Phase 2: Config and schema

**Goal:** Know where config lives, how it’s validated, and how channels/agents/plugins are configured.

1. **Load and paths**

- [src/config/config.js](src/config/config.js): `loadConfig()`, `CONFIG_PATH`, migration, snapshot.
- [src/config/paths.ts](src/config/paths.ts): state dir, workspace, sessions, media, etc. (env-aware).

2. **Schema and types**

- [src/config/types.openclaw.ts](src/config/types.openclaw.ts): `OpenClawConfig` and validation result types.
- [src/config/zod-schema.core.ts](src/config/zod-schema.core.ts) and [zod-schema.providers-core.ts](src/config/zod-schema.providers-core.ts): core + provider (Telegram, Discord, Slack, Signal, iMessage, etc.) Zod schemas.
- [src/config/schema.ts](src/config/schema.ts): unified schema, UI hints, plugin/channel metadata.

3. **Sessions and bindings**

- [src/config/sessions/store.ts](src/config/sessions/store.ts): session store (lock, mutators, session entries).
- [src/config/sessions/paths.ts](src/config/sessions/paths.ts): session store paths.
- [src/routing/bindings.ts](src/routing/bindings.ts): agent bindings (channel/account/peer/guild/team) from config.

**Check:** Run `openclaw config get gateway.port` (or similar); open `~/.openclaw/openclaw.json` (or project config) and map a few keys to the schema.

---

## Phase 3: Gateway server and startup

**Goal:** See how the long-lived Gateway process starts, loads plugins/channels, and exposes the WebSocket/HTTP API.

1. **Startup sequence**

- [src/gateway/server.impl.ts](src/gateway/server.impl.ts): `startGatewayServer()` — load config, plugins, **channel manager**, gateway methods, cron, discovery, control UI, then listen.
- [src/gateway/server-startup.ts](src/gateway/server-startup.ts): `startGatewaySidecars()` — start channels, plugin services, browser control, memory backend, etc.

2. **Channel manager**

- [src/gateway/server-channels.ts](src/gateway/server-channels.ts): `createChannelManager()` — `startChannel(channelId, accountId)` uses `listChannelPlugins()` and each plugin’s `gateway.startAccount()` to run channel monitors (e.g. Telegram bot, WhatsApp Web client).

3. **Gateway methods and state**

- [src/gateway/server-methods-list.js](src/gateway/server-methods-list.js) / [server-methods.js](src/gateway/server-methods.js): RPC methods exposed over WebSocket (e.g. config, sessions, nodes, agent runs).
- [src/gateway/server-runtime-state.ts](src/gateway/server-runtime-state.ts): runtime state (bind, port, control UI, etc.).

4. **Plugins and channel list**

- [src/channels/plugins/index.ts](src/channels/plugins/index.ts): `listChannelPlugins()` from plugin registry; `getChannelPlugin(id)`.
- [src/plugins/runtime/index.ts](src/plugins/runtime/index.ts): plugin runtime; **heavy** — builds the full channel list and dependencies (monitors, send, probe, etc.).
- [src/channels/registry.ts](src/channels/registry.ts): `CHAT_CHANNEL_ORDER`, `ChatChannelId`, meta (labels, docs); core channel IDs; extension channels come from plugins.

**Check:** Run `OPENCLAW_SKIP_CHANNELS=1 pnpm gateway:dev` (or `pnpm openclaw gateway run --port 18789`), then inspect logs and see that channels are skipped; read `server.impl.ts` for where `startChannels` is called.

---

## Phase 4: Channels (core + extensions)

**Goal:** Understand one core channel and one extension channel: how they’re registered, how they receive messages, and how they send replies.

1. **Channel contract**

- [src/channels/plugins/types.ts](src/channels/plugins/types.ts): `ChannelPlugin`, `ChannelId`, config, gateway methods, `startAccount`, etc.
- [src/channels/dock.ts](src/channels/dock.ts) (if present) or shared “dock” logic: execution boundaries so reply/command logic doesn’t depend on full plugin loader everywhere.

2. **One core channel (e.g. Telegram)**

- `src/telegram/`: monitor (long-poll or webhook), send, probe; registered in plugin runtime as a core channel (see how `extensions/telegram` or in-repo registration adds it).
- Inbound path: Telegram update → monitor → normalized message/context → **auto-reply** (see Phase 5).

3. **WhatsApp (Web)**

- [src/web/](src/web): login (QR), session, inbound (monitor-inbox, extract, access-control), outbound, auto-reply integration. This is the “web provider” (AGENTS.md) for WhatsApp.

4. **Extension channel (e.g. Matrix or MSTeams)**

- `extensions/msteams/` or `extensions/matrix/`: `openclaw.plugin.json`, channel plugin export (`channel`, `config`, `gateway.startAccount`), monitor/send/probe. Same inbound path: monitor → context → auto-reply.

5. **Outbound delivery**

- [src/infra/outbound/deliver.js](src/infra/outbound/deliver.js): `deliverOutboundPayloads()` — route reply to the correct channel/send API (uses channel plugin or core send).

**Check:** Pick one channel (e.g. Telegram) and trace: config → `startAccount` → monitor loop → one inbound message → where it becomes a `MsgContext` and is dispatched.

---

## Phase 5: Routing and session keys

**Goal:** Know how a message is assigned to an agent and a session (session key).

1. **Resolution**

- [src/routing/resolve-route.ts](src/routing/resolve-route.ts): `resolveAgentRoute(cfg, channel, accountId, peer, guildId, teamId, memberRoleIds)` → `ResolvedAgentRoute` (agentId, sessionKey, mainSessionKey, matchedBy). Tiers: peer, guild+roles, guild, team, account, channel, default.

2. **Session keys**

- [src/routing/session-key.ts](src/routing/session-key.ts): `buildAgentSessionKey()`, `buildAgentPeerSessionKey()`, `buildAgentMainSessionKey()` — how channel/account/peer/agent and `dmScope` produce a string key used for session store and concurrency.

3. **Bindings**

- [src/routing/bindings.ts](src/routing/bindings.ts): `listBindings`, `buildChannelAccountBindings`, `getEvaluatedBindingsForChannelAccount` — feed into `resolveAgentRoute`.

**Check:** Add a binding in config (e.g. channel + peer) and follow a test in [src/routing/resolve-route.test.ts](src/routing/resolve-route.test.ts) to see the tier order.

---

## Phase 6: Auto-reply (inbound → agent → reply)

**Goal:** Follow the path from one inbound message to one agent reply and its delivery.

1. **Entry and dispatch**

- Channel monitor receives message → builds a context (e.g. `MsgContext`) → calls into auto-reply. Central dispatcher: [src/auto-reply/reply/dispatch-from-config.ts](src/auto-reply/reply/dispatch-from-config.ts) `dispatchReplyFromConfig()` — dedupe, hooks, routing to originating channel, then **getReplyFromConfig**.
- [src/auto-reply/reply/get-reply.ts](src/auto-reply/reply/get-reply.ts): `getReplyFromConfig()` — resolve session, agent, command vs normal message, **handleInlineActions** (commands, /status, etc.), then **runPreparedReply** (actual model call + tools).

2. **Agent run and delivery**

- [src/auto-reply/reply/get-reply-run.ts](src/auto-reply/reply/get-reply-run.ts): `runPreparedReply()` — stages sandbox media, calls agent runner.
- [src/auto-reply/reply/agent-runner.ts](src/auto-reply/reply/agent-runner.ts): `runReplyAgent()` — provider call, tool loop, streaming; produces reply payload(s).
- [src/auto-reply/reply/route-reply.ts](src/auto-reply/reply/route-reply.ts): `routeReply()` — normalize payload, then `deliverOutboundPayloads()` to channel.

3. **Dispatcher and typing**

- [src/auto-reply/reply/reply-dispatcher.ts](src/auto-reply/reply/reply-dispatcher.ts): per-session queue and typing; used by `dispatchReplyFromConfig`.
- Commands and inline actions: [src/auto-reply/reply/get-reply-inline-actions.ts](src/auto-reply/reply/get-reply-inline-actions.ts), [src/auto-reply/reply/commands-core.ts](src/auto-reply/reply/commands-core.ts).

**Check:** Run a test in `src/auto-reply/reply/dispatch-from-config.test.ts` or trace a single message in a test harness; follow `getReplyFromConfig` → `runPreparedReply` → `routeReply` → `deliverOutboundPayloads`.

---

## Phase 7: Agents, tools, and skills

**Goal:** Understand agent config, workspace, tools (including session tools), and skills.

1. **Agent scope and config**

- [src/agents/agent-scope.js](src/agents/agent-scope.js): `resolveDefaultAgentId()`, `resolveAgentWorkspaceDir()`.
- Agent config and identity: [src/agents/identity.js](src/agents/identity.js) (e.g. messages config, human delay).

2. **Tools**

- Tools are registered and invoked during agent run (see agent-runner). Session tools: `sessions_list`, `sessions_history`, `sessions_send` (see README “Agent to Agent”).
- [src/agents/tools/](src/agents/tools/): memory, slack-actions, etc.; provider-specific tools (e.g. browser, exec) live in infra or gateway.

3. **Skills**

- Skills (ClawHub, local skills) are loaded and exposed to the model; see [src/agents/skills/](src/agents/skills/) and docs (skills, creating-skills).

4. **Pi / embedded runner**

- [src/agents/pi-embedded-runner/](src/agents/pi-embedded-runner/): embedded agent runs (e.g. on Pi); gateway tracks active runs for restart safety.

**Check:** Run `openclaw agent --message "Hello"` and trace which agent id and workspace are used; open one tool definition and see how it’s registered and called.

---

## Phase 8: Plugin system (runtime and SDK)

**Goal:** How plugins are loaded, what they provide (channels, gateway methods, CLI), and how the SDK is used.

1. **Loading**

- Gateway loads plugins in [src/gateway/server-plugins.ts](src/gateway/server-plugins.ts) (e.g. `loadGatewayPlugins`); plugin registry is populated from `extensions/*` and config.
- [src/plugins/registry.js](src/plugins/registry.js): registry structure; [src/plugins/runtime/index.ts](src/plugins/runtime/index.ts): `requireActivePluginRegistry()` and construction of channel list + runtime deps.

2. **Plugin SDK**

- Package export: `openclaw/plugin-sdk` (see [package.json](package.json) exports); types and helpers for plugins.
- [src/plugin-sdk/index.ts](src/plugin-sdk/index.ts): public API for extensions (e.g. account-id, channel types).

3. **Channel plugin shape**

- Each channel plugin exports: id, config schema, `gateway.startAccount`, send, probe, optional gateway methods and CLI. Core channels (telegram, discord, slack, signal, imessage, web) are either in `src/` and registered via runtime or in `extensions/` with the same contract.

**Check:** List one extension (e.g. `extensions/matrix`) and see `openclaw.plugin.json` and the main export; then see where that plugin is loaded in server-plugins / runtime.

---

## Phase 9: Media pipeline

**Goal:** How media (images, audio, PDFs) is stored, parsed from model output, and served.

1. **Storage and serving**

- [src/media/store.ts](src/media/store.ts): `saveMediaBuffer()`, media dir; [src/media/server.ts](src/media/server.ts): `attachMediaRoutes()`, `/media/:id`, TTL cleanup.

2. **Parsing and normalization**

- [src/media/parse.ts](src/media/parse.ts): `splitMediaFromOutput()` — extract `MEDIA:...` tokens and optional `[[audio_as_voice]]` from agent output; normalize to text + mediaUrls.

3. **Input files and images**

- [src/media/input-files.ts](src/media/input-files.ts): PDF extraction, image extraction from base64/URL; limits and MIME allowlists.

4. **Image ops**

- [src/media/image-ops.ts](src/media/image-ops.ts): resize, convert (e.g. sips on macOS), used for thumbnails or provider constraints.

**Check:** Run a test in `src/media/parse.test.ts`; trace one reply that contains `MEDIA:...` through `splitMediaFromOutput` and then into `routeReply` / outbound.

---

## Phase 10: Infra and cross-cutting concerns

**Goal:** Ports, daemon, env, logging, outbound, and process/queue utilities.

1. **Infra**

- [src/infra/ports.js](src/infra/ports.js): port availability, owner detection.
- [src/infra/gateway-lock.ts](src/infra/gateway-lock.ts): single-instance lock (dist/entry.js gateway).
- [src/daemon/](src/daemon): program-args (entry path), install/uninstall (launchd/systemd).
- [src/infra/env.js](src/infra/env.js): normalize env; [src/infra/dotenv.js](src/infra/dotenv.js): loadDotEnv.

2. **Outbound**

- [src/infra/outbound/deliver.js](src/infra/outbound/deliver.js): `deliverOutboundPayloads()` — central delivery to channels; uses channel plugins and format helpers.

3. **Logging and process**

- [src/logging/subsystem.ts](src/logging/subsystem.ts): subsystem loggers (channel-scoped, etc.).
- [src/process/command-queue.ts](src/process/command-queue.ts): queue for serialized work; [src/process/exec.js](src/process/exec.js): runExec, timeouts.

**Check:** Run `openclaw doctor` and see which infra bits it touches; trace one `deliverOutboundPayloads` call from route-reply to a channel send.

---

## Phase 11: Extensions and apps (overview)

**Goal:** High-level map of extensions and native apps without deep code.

1. **Extensions**

- [extensions/](extensions): each has `package.json`, `openclaw.plugin.json`, and implements channel or service plugin contract. Notable: telegram, discord, slack, signal, imessage, googlechat, msteams, matrix, zalo, voice-call, memory-_, etc. AGENTS.md: keep plugin deps in extension `package.json`; avoid `workspace:_` in dependencies.

2. **Apps**

- [apps/macos/](apps/macos): menubar Gateway host, optional node mode; Swift/SwiftUI.
- [apps/ios/](apps/ios), [apps/android/](apps/android): mobile nodes (camera, notifications, etc.) that connect to the Gateway.
- [ui/](ui): Control UI (dashboard) and related assets; built and served by gateway.

**Check:** List `extensions/*/openclaw.plugin.json`; read [docs/platforms/mac/release.md](docs/platforms/mac/release.md) and version locations in AGENTS.md.

---

## Phase 12: Docs and testing

**Goal:** Where to document, how to run tests, and how to add regressions.

1. **Docs**

- [docs/](docs): Mintlify; root-relative links (e.g. `[Config](/configuration)`). No `.md` in links; avoid em dashes/apostrophes in headings (anchor issues). See AGENTS.md “Docs Linking (Mintlify)” and “Docs i18n (zh-CN)”.

2. **Testing**

- [docs/help/testing.md](docs/help/testing.md): unit/integration (`pnpm test`), e2e (`pnpm test:e2e`), live (`pnpm test:live`). Colocated `*.test.ts`; e2e `*.e2e.test.ts`.
- Vitest configs: `vitest.config.ts`, `vitest.e2e.config.ts`, extension configs; coverage: `pnpm test:coverage`.

**Check:** Run `pnpm test` (subset if needed); run `pnpm check` (format + ts + lint); open one channel test and one auto-reply test.

---

## Suggested order and time

- **Day 1:** Phase 0, 1, 2 (orientation, CLI, config).
- **Day 2:** Phase 3, 4 (gateway, channels).
- **Day 3:** Phase 5, 6 (routing, auto-reply).
- **Day 4:** Phase 7, 8 (agents/tools, plugins).
- **Day 5:** Phase 9, 10 (media, infra).
- **Day 6:** Phase 11, 12 (extensions/apps, docs/testing) and spot-deep dives (e.g. one full flow from Telegram message to reply).

End each phase with a small “check” (trace one code path or run one command) to reinforce the map. After that, you can prioritize by the areas you’ll own first (e.g. one channel, gateway methods, or agent/tools).
