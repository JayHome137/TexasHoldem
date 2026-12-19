# Velvet Hold'em — System Architecture (Agent & Engineer Reference)

> **Audience**: Software engineers and AI coding agents contributing to Velvet Hold'em.
> **Hardware Invariant**: The entire application — poker engine, local multi-street CFR+ & RNR bot AI, worker thread pool, Bayesian opponent profiler, 3-tier solver, SQLite WAL persistence, test suite, and Docker image — is **CPU-only by default**. Zero GPU is required for development, CI, testing, or production deployment.

---

## 1. High-Level Topology

Velvet Hold'em runs as a **single-port Node.js 22 service** (`server.ts` compiled to `dist/server.mjs`, alongside `dist/decision-worker.mjs` for background postflop CFR+ solves) that serves:
1. **Static React 19 / Three.js SPA** (`dist/` built by Vite 8).
2. **REST APIs** (`/api/*`) partitioned into modular route registers (`server/http/authRoutes.ts`, `server/http/gtoRoutes.ts`, and room/review endpoints in `server.ts`).
3. **WebSocket Real-Time Table Hub** (`/ws`, with `perMessageDeflate` compression and incremental `handHistory` sync) handling room membership, betting actions, stepped all-in runouts, solo-vs-bots global pause/resume, chat, nudges, and live broadcasts.
4. **Native SQLite Persistence** (`node:sqlite` `DatabaseSync` in WAL mode, stored under `DATA_DIR/velvet_holdem.sqlite`).

```text
Browser (React 19 + Three.js WebGL / 2D Fallback)
   │  REST (/api/*) + WebSocket (/ws, perMessageDeflate + incremental handHistory sync)
   ▼
Express + ws Server (server.ts)
   ├── server/http/authRoutes.ts      Pure Email 6-Digit OTP Auth & Session Revocation
   ├── server/http/gtoRoutes.ts       GTO Workbench, Bayesian Node-Lock, Session Audit, Persona AI
   ├── server/handPersistence.ts      Idempotent Multi-Hand SQLite Replay Persistence
   ├── server/botAi.ts                Preflop GTO/Squeeze + Unified Postflop Strategy + RNR Exploitation
   ├── server/riverCfr.ts             Local Flop / Turn / River Vector CFR+ Subgame Solver (CPU)
   ├── server/postflopStrategy.ts     Shared Postflop Decision, Blocker/Draw & EV Grading Engine
   ├── server/preflopShowdown.ts      Stratified 8,192-Draw Preflop All-In Equity Estimator
   ├── server/opponentLines.ts        Public Action-Line Tracker for Dynamic Range Conditioning
   ├── server/decisionPool.ts         Bounded 2-Worker Pool (queue <= 16) -> decisionWorker.ts / localDecision.ts
   ├── server/botAiAdvisor.ts         Optional Multi-Provider AI Overlay (3.3s timeout, 4.45s turn budget, 1%-pot EV guardrails)
   ├── server/botModel.ts             Multi-Provider Chat Completions Transport + HTTPS/Loopback SSRF Guardrails
   ├── server/botReads.ts             Session-Scoped Async Opponent Range Reads & Strategy Mode Caps
   ├── server/opponentProfiler.ts     Beta-Binomial Bayesian Profiler & RNR Counter-Strategy
   ├── server/gtoSolver.ts            CPU GTO Solver (Blueprint / Local CFR+ / Heuristic / Optional External CPU Binary)
   ├── server/gtoIsomorphism.ts       Suit Isomorphism (22,100 -> 1,755 flops) & LRU Cache
   ├── server/personaAi.ts            Dual-Provider 6-Axis Persona Radar (Gemini / DeepSeek)
   ├── server/handReview.ts           Per-Street Decision Evidence & Review Report Generator
   └── server/db.ts                   Node 22 Native SQLite (WAL) + Idempotent Migrations
```

---

## 2. Shared Game Rules Engine (`src/shared/`)

The deterministic Texas Hold'em state machine lives in `src/shared/` and is shared verbatim by server authority and frontend UI helpers:

- **`src/shared/pokerEngine.ts`**:
  - Cryptographically secure shuffling (`crypto.randomInt` on server).
  - 2–22 seat NLHE betting rounds (`preflop`, `flop`, `turn`, `river`, `showdown`), blind posting, heads-up button rules, WSOP Rule 47 short all-in re-open checks, multi-tier side pot itemization (`computeSidePots`), uncalled bet refunds, dead-money conservation when players leave mid-hand, optional `botAutoReveal`, solo-vs-bots pause freeze, and stepped all-in runouts.
  - Appends each completed hand to `state.handHistory` via `.push()` (bounded to `MAX_HAND_HISTORY`).
  - `sanitizeTableForPlayer(state, viewerId)` guarantees unrevealed opponent hole cards are stripped before every WS broadcast.
- **`src/shared/handEvaluator.ts`**: Exact 5-of-7 poker hand evaluator used for authoritative showdown payouts.
- **`src/shared/handReplay.ts` & `src/shared/handExport.ts` & `src/shared/cardNotation.ts`**:
  - Reconstructs exact pre-decision betting state (`potBefore`, `contestablePot`, `toCall`, `effectiveStack`, `canRaise`, `priorBarrels`) strictly from public actions without consulting future folds or private cards.
  - Exports browser-local anonymized JSON (`schemaVersion: 1`, seat indices instead of PII, unrevealed opponent hole cards redacted to `null`) for external AI review.
- **`src/shared/handHistorySync.ts`**: Incremental `handHistory` delta tracking for WebSocket table broadcasts.
- **`src/shared/gtoWorkbench.ts`**: Shared frontend-backend TypeScript contract for the 13×13 GTO strategy matrix, 5-tier EV Loss grading (plus `unavailable` for unpriced off-tree sizings), blocker removal, range geometry, and Bayesian Node-Lock workbench.
- **`src/shared/playerInsights.ts`**: 6-axis player radar math (`vpip`, `pfr`, `aggPct`, `cbet`, `showdown`, `discipline`), behavior stat aggregation, and deterministic local persona generation.

---

## 3. Poker AI: Local Multi-Street CFR+ + Bayesian Profiling + RNR Safe Exploitation

All core bot decisions run **100% on CPU** with zero GPU dependencies. Preflop decisions execute synchronously in `< 5 ms`; postflop decisions offload local CFR+ solving to a bounded `worker_threads` pool (`server/decisionPool.ts`, up to 2 workers, max queue 16) under a strict `4.45 s` end-to-end turn budget (or earlier near `turnDeadline`):

### 3.1 GTO Baseline & Local Multi-Street CFR+ (`server/gtoRanges.ts`, `server/riverCfr.ts`, `server/postflopStrategy.ts`, `server/botAi.ts`)
- **Preflop**: 169-hand 6-max & Heads-Up mixed-frequency charts by position (`UTG`, `HJ`, `CO`, `BTN`, `SB`, `BB`), `<= 15 BB` Nash push/fold tables, range-uniform open/iso sizing, stack-aware multiway squeeze engine, and 8,192-draw stratified preflop all-in showdown pricing (`server/preflopShowdown.ts`).
- **Bitwise 7-Card Evaluator**: Zero-allocation lookup-table evaluator (`evaluateCardsFast`, 32 KiB kicker LUT + 8 KiB straight LUT, verified 100% order-equivalent to `evaluateBestHand` across 1,600 random 5–7 card matchups) powering both CFR+ range evaluation and Monte Carlo equity (`estimatePostflopEquity`).
- **Local Vector CFR+ (`server/riverCfr.ts`)**: Shared by bots and desktop hand review for heads-up postflop spots where raising is legal, `<= 1` bet occurred on the street, and the pot is not a certified split. Uses alternating vector CFR+ with delayed linear averaging across:
  - **Flop**: 12 buckets, 49 deterministic cyclic turn/river samples, 128–384 iterations, position/SPR equity realization adjustment.
  - **Turn**: 6 buckets (split into 2 sub-buckets on river), full 48-river enumeration (45,540 legal opponent-hand × river combos) grouped into 8 board classes, 64–128 iterations.
  - **River**: 12 or 24 buckets (`>= 24 BB` pots), full 990-combo enumeration, 192–3,072 iterations.
- **Structural Fallbacks**: Multiway pots, re-raised streets, and OOP flop donk spots use unified `postflopStrategy` heuristics (board range/nut advantage, turn probes/scare cards, blockers, position/price defense, geometric sizing).

### 3.2 Bayesian Opponent Profiling (`server/opponentProfiler.ts`, `server/opponentLines.ts`)
- Tracks per-room live session metrics: `VPIP`, `PFR`, `Limp`, `3-Bet`, `Fold-to-3Bet`, `C-Bet`, `Fold-to-CBet`, `Fold-to-Bet`, `WTSD`, `W$SD`, `Turn Barrel`, `AF`, overbets, and showdown bluff evidence.
- Applies **Beta-Binomial / Dirichlet Prior Shrinkage** toward 6-max GTO population priors $\pi_{\text{GTO}}$ with pseudo-count $\kappa$ and per-metric evidence confidence:
  $$\hat{\theta}_{\text{post}} = \frac{\kappa \pi_{\text{GTO}} + c}{\kappa + n}$$
- Classifies 7 live archetypes (`balanced`, `overfolder_nit`, `calling_station`, `maniac_bluffer`, `cbet_spammer`, `fit_or_fold`, `limp_passive`) plus human-readable `leakTags`.
- Supports low-weight prior warm-start (`seedPriorFromBehaviorStats`, capped at 3 pseudo-hands) when known players sit down so live table dynamics always dominate.

### 3.3 Restricted Nash Response (RNR) Safe Exploitation
- Inspired by Johanson, Zinkevich & Bowling (NIPS 2007) and Bard et al. (2013):
  $$\sigma_{\text{RNR}} = (1 - \lambda w)\,\sigma_{\text{GTO}} + \lambda w\,\sigma_{\text{BR}}(\hat{\theta}_{\text{post}})$$
- Safety coefficient $\lambda \in [0.72, 0.95]$ scales smoothly with sample size $n$, keeping bots near GTO on sparse observations while punishing confirmed leaks (e.g., cutting air bluffs & sizing up thin value vs calling stations; widening steals & barrels vs over-folders; slowplaying monsters & hero-calling lighter vs maniacs).

### 3.4 Optional AI Enhancement (`server/botAiAdvisor.ts`, `server/botModel.ts`, `server/botReads.ts`, `server/personaAi.ts`, `server/gtoCoach.ts`)
- **Bot Tactical Overlay**: Disabled by default (`AI_BOT_ENHANCEMENT=false`). Supports server-side OpenAI-compatible Chat Completions presets (`deepseek`, `openai`, `gemini`, `claude`, `ollama`, `lmstudio`, `qwen`, `custom`) with HTTPS/loopback SSRF validation and `redirect: 'error'`. `BOT_STRATEGY_MODE` (`gto` | `balanced` | `practice` | `exploit`) bounds per-category range tilts (`±16%` / `±23%` / `±30%`, or disabled in `gto`).
  - Only heads-up postflop pots (`>= 8 BB`, `canRaise`, not a certified split/lock) send anonymized public lines, bot hole cards, local tree options, and aggregate stats under a `3.3 s` model timeout (trimmed to leave re-solve headroom inside the `4.45 s` turn ceiling).
  - Practice rooms also refresh session-scoped opponent range priors asynchronously every ~12 observed hands (30-minute TTL, aggregate stats only).
  - External EVs and raw chip amounts are ignored: the local CFR+ engine re-solves with the same RNG roll, and action overrides require positive adjusted frequency plus `<= 1%` pot EV loss under **both** original and adjusted ranges. Any timeout, error, or guardrail rejection falls back to the local action.
- **Persona Radar AI**: `POST /api/persona/analyze` supports Google Gemini (`GEMINI_API_KEY`) with automatic fallback to DeepSeek (`DEEPSEEK_API_KEY`) and deterministic local 6-axis radar when no key is set.
- **GTO Workbench Solver** (`server/gtoSolver.ts`, `server/gtoIsomorphism.ts`):
  - **Layer 1 (`blueprint`)**: Preflop 169-hand matrices (`< 5 ms`, CPU) + stratified preflop all-in showdown equity.
  - **Layer 2 (`cfr` / `heuristic`)**: Suit-isomorphic canonicalized (`22,100 -> 1,755` flops) local multi-street CFR+ solver (heads-up eligible spots) or Monte Carlo + Range/Nut/Blocker engine with 512-entry LRU cache (CPU). Off-tree Hero bet sizes are explicitly marked `unpriced` / `evLossBB: null` rather than fabricating EV loss.
  - **Layer 3 (`texassolver`, optional)**: Spawns an external CPU `console_solver` binary if `TEXASSOLVER_BIN` is configured (`shell: false`, strict card token regex, 4.5s hard timeout). Never required.

---

## 4. Persistence, Auth & Security Boundaries

| Boundary | Enforcement Mechanism |
| :--- | :--- |
| **Guest Play & Room Hosting** | Zero login required to join rooms, create custom rooms (`POST /api/rooms`), or play against GTO bots. |
| **Authentication** | Pure 6-digit email OTP (`POST /api/auth/send-code` + `verify-code`) with 60s resend cooldown, 5-attempt lockout, and HMAC-signed session tokens. Passwordless `POST /api/auth/quick-login` returns HTTP `410`. |
| **Session Revocation** | `POST /api/auth/logout` increments `token_version` in SQLite, immediately invalidating prior tokens. |
| **Room & Seat Ownership** | `X-Player-Id` + `X-Seat-Secret` verified in constant time (`server/roomAuth.ts`) before deleting custom rooms or exposing private Hero hole cards in hand reviews. |
| **Hand Replay Redaction** | `server/db.ts` strips unrevealed hole cards before persisting to `hand_history`. `server/handPersistence.ts` resolves hands by exact `handNumber` and upserts `(room_id, hand_number)` so consecutive hands and post-showdown card reveals persist cleanly without skipping or duplication. |
| **Anti-Spoofing** | Account stats (`points`, `netChips`, `handsPlayed`, `achievements`) are updated authoritatively on server showdown; client `/api/auth/sync-outcome` only syncs avatar preferences. |
| **Rate Limiting** | Sliding-window per-IP limiters (`server/rateLimiter.ts`) guard OTP sends/verifications, room creation, GTO solver calls, Persona AI, and WebSocket message floods. |
