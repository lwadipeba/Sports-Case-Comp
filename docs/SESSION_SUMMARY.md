# Session Context Summary — Compatibility Substitution Dashboard

**Date:** Dec 2, 2026 (~14:07 PST)  
**Branch:** `feat/compatibility-dashboard`  
**Hard Deadline:** GitHub lock + Pitch Deck due **Thursday, Dec 3, 2026 at 12:00 Noon PST**; Live Pitch **Friday, Dec 4, 2026** (5 min + Q&A).

---

## 1. Existing Repo Context

- Early exploratory scripts on `main` (`analysis.py`, `codex.md`) established opening-lineup extraction (`period == 1`, `remaining_time == '0:12:00'`) and confirmed that external data/rules cannot be merged.
- **Updated Classification Rule:** We do **not** gate reserves by season `start_rate < 0.50`; any player who is not in a game's Opening Lineup is identified as a substitute (`Game Reserve`) for that game.

## 2. Settled Product & Technical Decisions

1. **Core Concept (from `sixth_man_compatibility_dashboard.md`):**
   - **Compatibility-Based Substitution Dashboard** answering: *"Given our Active Lineup, the Opposing Lineup, and Game Context, which 1- or 2-player bench substitution offers the highest Substitution Advantage over keeping the current lineup?"*
   - Headline metric: **Substitution Advantage** (`Proposed Lineup Projected Net Rating − Current Lineup Projected Net Rating`, per 100 possessions).
   - Supporting breakdown: Projected Offensive Rating, Projected Defensive Rating, **Teammate Compatibility** (pair terms on vs. off), Matchup/Context, Supporting Possessions, and Uncertainty.
2. **Data Scope & Compliance (ADR-0001):**
   - **No external APIs** (`nba_api`, `hoopR`, `pbpstats`, etc. are disallowed by the competition's Data Restriction rule).
   - Use **2 organizer-provided seasons**: **`2024–2025`** and **`2025–2026`**, showcasing `2025–2026` teams/rosters and curated real **Decision Moments** (e.g., marquee / Playoff / Finals games with step-by-step substitution checkpoints + a full 30-team custom scenario editor).
   - **Verified CSV Schema Differences:**
     - `2024–2025` (44 cols, 617,280 rows, 1,321 games): single-row `substitution` events with both `entered` and `left` populated and post-sub lineups.
     - `2025–2026` (53 cols, 762,154 rows, 1,322 games, through `2026-06-13`): two-row `substitution` events (`left` leaving a temporary `''` slot, followed by `entered` filling it), plus `away_team`, `home_team`, `team_possession`, `area`, `qualifiers1–4`, and `ID/Name` strings in `player`.
3. **Modeling & Validation (ADR-0003):**
   - Chronological whole-game train/val/test split (no random play-level splits).
   - Evidence-first ablation (`Base Individual+Context` → `+Teammate Pairs` → `+Regularized Matchups`), testing `our player × opponent player` and benchmarking `our player × opponent lineup-style` alongside it so only layers that improve held-out prediction survive.
   - Win-Probability model trained on earlier provided games surfaces **Win-Probability Leverage** as a **stakes/context indicator only** (kept strictly separate from Substitution Advantage pts/100 poss).
4. **Architecture & Collaboration (ADR-0002):**
   - Offline Python pipeline (`.venv` needed locally; `pandas`/`numpy`/`scikit-learn` not installed globally) → precomputed JSON artifacts → Next.js/React frontend deployed on **Vercel**.
   - Teammates are preparing the pitch deck in parallel.

## 3. Settled Dashboard & Build Scope (Implemented)

- **Entry & Navigation:** Direct-to-Workbench landing (pre-loaded & pre-analyzed on a high-stakes 2026 Finals Game 5 Decision Moment), with 4 clean tabs: `Coach Court` (ultra-clean `<1 min` timeout board), `Deep Breakdown` (Off/Def/CI/WP audit), `Historical Replay`, and `Model & Evidence`.
- **Coverage:** All 30 `2025–2026` teams (`32` auto-populated real game Decision Moments: `6` marquee Playoff/Play-In/Cup games + `26` compact team moments), plus collapsed `vs [OPP] Lineup (5)` and `Context / What-If` drawers.
- **Coach Interaction:** Huge center-stage 2.5D half-court with 5 position-labeled drop sockets (`PG`, `SG`, `SF`, `PF`, `C`), Pointer-Event touch + mouse drag-and-drop with floating ghost card, 1-tap open-slot assignment, `Available` / `Injured · Out` toggles, `Analyze Compatibility` CTA returning Top 3 compatibility choices, and inline Court Shooting Heatmap + compact Shot Profile strip on click.
- **Visual Direction (`design_inspo/`):** Dark arena glass UI with cyan (`Our Team / Compatibility Lift`) and amber (`Opponent / Caution / Low-Evidence`) accents, real NBA player headshots (`nbaId` extracted from `2025–2026` CSV with offline `JerseyBadge` fallback), and glowing capsule bars.
