# Sixth Man Advantage — Compatibility-Based Substitution Dashboard

USC Sports Data Analytics Competition submission: an interactive coaching decision tool that evaluates **1-to-5 player bench substitutions** by **Substitution Advantage** (proposed lineup Projected Net Rating minus active lineup Projected Net Rating, per 100 possessions) given the active teammates, opposing five, and game context.

## Live Dashboard

Open the public dashboard: **https://christiancabello-usc.github.io/Sports-Case-Comp/**

---

## Quick Start: Explore the Dashboard (Recommended for Teammates)

Precomputed JSON artifacts are already committed in `web/public/data/`, so **you do not need Python or the raw NBA play-by-play CSVs** to run and explore the dashboard locally.

### Prerequisites
- **Git**
- **Node.js 22+** and **npm** (Node 22+ is required if you also run the `npm test` TypeScript test suite)

### Run Locally

```bash
# 1. Clone the repo (or pull latest main if already cloned)
git clone https://github.com/christiancabello-usc/Sports-Case-Comp.git
cd Sports-Case-Comp
git checkout main
git pull origin main

# 2. Install frontend dependencies & start the dev server
cd web
npm install
npm run dev
```

Open **`http://localhost:3000`** in your browser.

### Useful Frontend Commands (from `web/`)

```bash
npm run dev        # Start local Next.js dev server (http://localhost:3000)
npm run build      # Production build check
npm run start      # Serve the production build locally
npm run lint       # ESLint check
npm run typecheck  # TypeScript check (tsc --noEmit)
npm test           # Client-side scoring engine & replay tests
```

> **Deploying to Vercel:** Connect this repository and set the **Root Directory** to `web`.

---

## What to Explore in the Dashboard

The app opens directly to the coaching workbench pre-loaded with a high-stakes 2026 Finals Game 5 Decision Moment across **4 main tabs**:

1. **`Lineup board`** — Interactive 2.5D half-court with 5 position-labeled slots (`PG`, `SG`, `SF`, `PF`, `C`). Drag-and-drop or tap bench players to swap 1–5 players, toggle `Available` / `Injured · Out` availability, inspect opponent lineups & game context, and review ranked substitution recommendations plus player court shooting heatmaps.
2. **`Breakdown`** — Deep lineup decomposition comparing the baseline and recommended/manual lineups across Projected Offensive & Defensive Rating, Teammate Compatibility (pair terms on vs. off), uncertainty / sample exposure, and separate Win-Probability Leverage context.
3. **`Replay`** — Step-by-step historical lineup replay across `32` real 2025–2026 game Decision Moments (Playoff, Play-In, Cup, and team moments), comparing actual vs. model-recommended substitutions at each checkpoint.
4. **`Evidence`** — Chronological whole-game 3-layer Ridge ablation metrics, out-of-sample validation/test results, and calibration diagnostics.

---

## Data Boundary & Compliance

- **Organizer-provided data only:** Built exclusively from the provided NBA play-by-play CSVs (`2024-2025_combined_stats.csv` and `2025-2026_combined_stats.csv`). No external APIs, scraping, or secondary player ratings are used.
- **Per-game starter vs. reserve rule:** Players in a game's Opening Lineup (`period == 1`, `remaining_time == "0:12:00"`) are starters for that game; all other participants are identified as reserves/substitutes.
- **Score reconciliation:** `2,643 / 2,643` games (`100.0%`) reconcile with `0` point discrepancy between reconstructed possessions and final game scores (`527,387` total possessions; `525,644` valid non-technical possessions modeled).

## Analytical Framework & Validation

- **Chronological whole-game splits (`docs/adr/0003-chronological-ablation-and-substitution-advantage-model.md`):**
  - **Train:** `2,110` games (`2024-10-22` to `2026-02-08`, `210`-day recency half-life)
  - **Validation:** `272` games (`2026-02-09` to `2026-03-21`)
  - **Held-out Test:** `261` games (`2026-03-22` to `2026-06-13`, including Play-In & Playoffs/Finals)
  - Final dashboard coefficients are fit through `2026-03-21` (`2,382` games) with `30` whole-game block-bootstrap resamples so Playoff/Finals Decision Moments remain out-of-sample.
- **3-Layer Ridge Regression Ablation:**
  1. **Layer 1 (Individual + Context):** `Val RMSE 1.185022` | `Test MAE 1.122884`
  2. **Layer 2 (+ Teammate Pairs):** `Val RMSE 1.185020` | `Test MAE 1.122803` — **Retained**
  3. **Layer 3a (+ Exact `player × player`):** `Val RMSE 1.185023` — **Rejected** (degraded validation error)
  4. **Layer 3b (+ `player × opponent defensive style`):** `Val RMSE 1.185000` | `Test MAE 1.122746` — **Selected**
- **Win-Probability Leverage:** Calibrated logistic model on chronological splits (`Test AUC 0.882`, `Test Brier 0.143`) surfaced strictly as a contextual stakes indicator, separate from Substitution Advantage.

---

## Repository Layout

```text
├── web/               # Next.js 15 + TypeScript + Tailwind dark-arena dashboard
│   └── public/data/   # Precomputed JSON artifacts (model, rosters, heatmaps, moments, validation)
├── pipeline/          # Offline Python ingestion, possessions, heatmaps, moments, Ridge ablation & JSON export
├── tests/             # Python unit & pipeline verification tests (unittest)
├── docs/              # Architecture Decision Records (ADRs), FRAMEWORK.md, DATA_CONTRACT.md
├── GLOSSARY.md        # Canonical domain vocabulary
└── requirements.txt   # Pinned Python dependencies for offline pipeline
```

---

## Reproducing the Offline Python Pipeline (Optional)

Only needed if you want to regenerate `web/public/data/*.json` from the raw competition CSVs.

Place `2024-2025_combined_stats.csv` and `2025-2026_combined_stats.csv` in `../CSVs/` relative to the repository root, then run:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Run unit & cache verification tests
python -m unittest discover -s tests -v

# Re-run full ingestion, possession reconstruction, ablation, and JSON export
python -m pipeline.run_all
```
