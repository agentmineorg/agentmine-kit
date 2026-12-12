# agentmine-kit

**Layer-1 (`$0` token) reusable web, edge, browser, media, MCP, workflow, and QA framework monorepo for AgentMine applications.**

Instead of repeating thousands of lines of boilerplate and dozens of LLM debugging turns across every vertical app, `agentmine-kit` extracts every battle-tested pattern across all 15 AgentMine repositories into **23 zero-dependency Layer-1 ESM packages** composed cleanly through `@agentmine/framework`.

## Composable Packages (23)

| Package | Purpose |
|---|---|
| [`@agentmine/framework`](./packages/framework) | **Unified Full-Stack App Compiler (`defineAgentMineApp`)** — composes server, auth/RBAC, encrypted BYOK keys, single+batch CRUD + Undo, 6-skin mobile UI, 3-layer AI router, Site Intelligence, SSE realtime, **auto-generated Streamable HTTP MCP (`POST /mcp`)**, and `/llms.txt` + `/SKILL.md` in `<60` lines of config. |
| [`@agentmine/app-starter`](./packages/app-starter) | Golden App Starter CLI (`agentmine-new <slug> [--framework]`) scaffolding Minute-1 QA-passing apps with `.githooks/pre-push` gate. |
| [`@agentmine/auth-sdk`](./packages/auth-sdk) | Universal Node + Edge SSO cookie/Bearer verifier, isolated QA-bot account (`owner:qa-bot`), fine-grained RBAC + domain policy, separation of duties, PKCE, and 1-tap reversible Closed-Vocabulary Mode Machine (`Signed Out` / `Cloud` / `Local`). |
| [`@agentmine/webauthn-totp`](./packages/webauthn-totp) | Zero-dep RFC 6238 replay-protected TOTP 2FA and WebAuthn Passkey cryptographic helpers (`derToP1363`, `parseAuthenticatorData`, `validateSignCount`, `resolveRpId`). |
| [`@agentmine/secrets-local`](./packages/secrets-local) | Zero-exposure AES-256-GCM envelope encryption (per-secret AAD), host-pinning exfiltration guard, multi-owner masked BYOK provider key store, and log redactor. |
| [`@agentmine/crud-store`](./packages/crud-store) | Portable single + batch CRUD engine (`memory`, atomic `json`, Node `node:sqlite`, and Cloudflare DO SQLite via `wrapDoSql`) with 1-tap Undo stack, owner partitioning, bounded queries, CSV/JSON export, and 1-line REST handler generator. |
| [`@agentmine/server-kit`](./packages/server-kit) | Zero-dep Node HTTP primitives: 0ms SSR `am_ui` cookie pre-paint, SHA-256 `?v=` cache-busting, HTTP 206 Range media streaming, safe subpath guard, per-owner SSE event bus, SWR cache, rate limiter, and `/llms.txt` + `/SKILL.md` builders. |
| [`@agentmine/worker-kit`](./packages/worker-kit) | Zero-dep Cloudflare Worker & Edge kit: micro-router, `withEdgeCache` SWR wrapper, KV/memory rate limiter, stateless zero-secret OAuth redirect relay, and WebCrypto HKDF AES-256-GCM KV vault. |
| [`@agentmine/mcp-kit`](./packages/mcp-kit) | Zero-dep Model Context Protocol (MCP) JSON-RPC 2.0 server toolkit supporting both Streamable HTTP (`POST /mcp`) and Stdio transports for Node and Edge Workers. |
| [`@agentmine/workflow-dag`](./packages/workflow-dag) | Resilient Layer-1 DAG pipeline executor with parallel stage concurrency, retries, crash-resumable JSON checkpoints, `AbortSignal` cancellation, and FIFO resource mutex (`createResourceMutex`). |
| [`@agentmine/data-grid`](./packages/data-grid) | SQL-for-humans query engine & progressive-disclosure UI with built-in **Single Create/Edit Modal, Fixed-Slot 2-Zone Edit/Delete, Inline Batch Field Editor, 2-Tap Batch Delete, 1-Tap Undo, AI Auto-Fill hook, and CSV/JSON export**. |
| [`@agentmine/ui-shell`](./packages/ui-shell) | Adaptive Dark/Light mode, 6 WCAG-AA skins (`x`, `tiktok`, `google`, `reddit`, `facebook`, `microsoft`), Left/Right thumb-arc mirroring + swipe gesture, fixed scroll-reveal top bar, bottom thumb-zone sub-tabs, and zero-emoji monochrome SVGs. |
| [`@agentmine/ui-charts`](./packages/ui-charts) | Zero-dependency adaptive SVG visualizations (sparklines, timeline bar charts, Pareto scatter plots, KPI rings) styled with CSS theme tokens. |
| [`@agentmine/ai-router`](./packages/ai-router) | Strict 3-Layer execution router (`L1 $0` → `L2 non-autoregressive ML` → `L3 capped LLM`), runtime L2 boundary guard, L3→L1 distillation store, provider health circuit breaker, semantic SHA-256 cache, and Elo-per-dollar model registry. |
| [`@agentmine/autonomy-core`](./packages/autonomy-core) | Glass-Box `DecisionLadder`, `CausalAuditLedger` (detected/resolved timestamps + causal link), `sanitizeUiPatch`, `AutonomyModeController`, and `createRbacEngine`. |
| [`@agentmine/content-gates`](./packages/content-gates) | Deterministic Layer-1 (`$0`) content quality evaluator: AI slop buzzword detector, 6-axis emotion vector classifier, 7-word verbatim copy & first-person impersonation guard, spoken-script pacing scorer, and creator taste scorer. |
| [`@agentmine/context-guard`](./packages/context-guard) | Layer-1 (`$0`) token budget, context-window occupancy, KV prompt-cache hit-rate & cold-drop detector, health scorer, and compact session handoff synthesizer. |
| [`@agentmine/site-intelligence`](./packages/site-intelligence) | Declarative per-site Browser Extension customization registry (6 built-in adapters: X, YouTube, TikTok, Reddit, Instagram, GitHub + custom JSON adapters), bilingual anti-bot/login-wall detector, SSRF-safe URL validator, nuance analyzer, and longitudinal **Time-Series Entity Velocity & Breakout Tracker**. |
| [`@agentmine/browser-sdk`](./packages/browser-sdk) | Canonical default-deny domain safety policy (payments/banking/account-deletion hard blocks) + unified Local & Cloud Relay (`bridge.agentmine.org`) remote browser discovery & RPC client. |
| [`@agentmine/qa-founder`](./packages/qa-founder) | Universal Playwright mobile (`390×844`) & live URL Founder QA engine + CLI (`agentmine-qa`): 17+ Layer-1 (`$0`) invariants + 12-combo (`6 skins × 2 themes`) WCAG AA contrast matrix + weighted flow simulation. |
| [`@agentmine/media-kit`](./packages/media-kit) | Layer-1 short-form video primitives: 9:16 kinetic ASS caption builder, smart dead-air audio trim planner, DP cheapest-clip duration solver, FFprobe media QA gate, and crash-resumable scene checkpoints. |
| [`@agentmine/colab-runner`](./packages/colab-runner) | Safe Google Colab GPU batch runner with 4-layer anti-leak protection (`runtime.unassign()`, startup sweeper, watchdog, emergency stop), short per-item exec + VRAM cache, `T4` default, and rolling benchmarks. |
| [`@agentmine/vertical-player`](./packages/vertical-player) | App-agnostic mobile vertical video player chassis (`<16ms` pre-warmed lockstep deck, 60 Hz `audioMaster` sync, modal video isolation, 2px hairline scrubber, zero Firefox Android tap-highlight flash). |

## Quick Usage

```bash
# Run all 100+ Layer-1 unit, security, concurrency & benchmark tests across all 23 packages
npm test

# Execute and verify all 23/23 runnable package examples (examples/basic.mjs)
npm run verify:examples

# Regenerate drift-free per-package README.md docs from live exports + examples
npm run docs:sync

# Scaffold a new full-stack app in ~35 lines powered by @agentmine/framework (with REST + SSE + Auto-MCP)
node packages/app-starter/bin/agentmine-new.mjs my-app --framework --title "My App"

# Audit any deployed mobile web app live ($0 tokens)
npm run qa:live -- --url https://your-app.example --viewport 390x844
```

## Live Interactive Studio & Playground

Browse all 23 packages with searchable API docs, copyable code examples, and a live 5-lab Layer-1 Playground (`Content`, `Charts`, `Router & DAG`, `Security & TOTP`, `MCP & App Recipes`) at **[`https://kit.agentmine.org`](https://kit.agentmine.org)**.
