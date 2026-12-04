# Pipeline & Frontend Data Contract

This document defines the exact schemas connecting the Python data pipeline (`pipeline/`) and the static Next.js frontend (`web/public/data/`).

## 1. Canonical Player & Team Identifiers
- **Player ID / Key:** Canonical full player name string (stripped of leading `NUMERIC_ID/` prefix present in `2025-2026`, e.g., `203500/Steven Adams` -> `Steven Adams`), disambiguated only if duplicate names exist in the dataset.
- **Team Key:** 3-letter NBA abbreviation (`OKC`, `BOS`, `NYK`, etc.).
- **Starter vs. Sub Rule (Per Game):** Players in the valid Opening Lineup (`period == 1`, `remaining_time == '0:12:00'`) are `starters` for that game; any other player appearing in `a1–a5`/`h1–h5` during that game is a `reserve` (substitute). No season `start_rate < 0.50` gating is applied.

## 2. Intermediate Cache (`pipeline/_cache/`)
- `possessions.pkl`: DataFrame with columns:
  - `season` (`"2024-2025"` | `"2025-2026"`), `game_id` (`str`), `date` (`str` YYYY-MM-DD), `game_type` (`"regular"` | `"playoff"` | `"playin"` | `"ist"`)
  - `period` (`int`), `remaining_sec` (`int`, seconds left in period), `game_sec_remaining` (`int`), `score_margin` (`int`, `off_score - def_score` before possession)
  - `off_team` (`str`), `def_team` (`str`), `is_home_off` (`int` 0/1)
  - `off_1..off_5` (`str`), `def_1..def_5` (`str`)
  - `points_scored` (`int`), `poss_duration_sec` (`float`), `recent_pace` (`float`, rolling team/game possessions per 48 min prior to this possession)
  - `had_sub_in_poss` (`bool`), `off_won` (`int` 0/1, whether `off_team` won the game, for Win-Probability training)

## 3. Frontend JSON Artifacts (`web/public/data/`)
1. **`rosters.json`**: All 30 `2025-2026` teams -> players (`id`, `name`, `team`, `gamesPlayed`, `starts`, `reserveGames`, `possessions`, `ppgPer36`, `roleHint` derived from PBP shot/assist/rebound profile, `defaultStarter`: bool based on most frequent opening lineup role).
2. **`heatmaps.json`**: Map `playerId -> { totalShots, totalPoints, efgPct, zones: [{ id, label, shots, made, points, shareOfPoints, fgPct }], grid: [[points]] }` (normalized half-court offensive coordinates: basket at `(50, 88)` or `(0..100, 0..100)` half-court orientation, plus standardized `area_detail` zones).
3. **`model.json`**:
   - `intercept`: baseline points per possession (`float`)
   - `contextWeights`: `{ isHome, scoreMarginScaled, periodLate, recentPaceScaled }`
   - `playerOff`: `{ [playerId]: float }` (points per possession)
   - `playerDef`: `{ [playerId]: float }` (points per possession allowed; positive = opponent scores more)
   - `pairOff`: `{ "Player A|Player B": float }` (alphabetically sorted `|`-joined key)
   - `pairDef`: `{ "Player A|Player B": float }`
   - `matchup`: `{ "OffPlayer|DefPlayer": float }` (or `styleMatchup` depending on ablation winner, documented in `matchupMode`)
   - `pairPossessions`: `{ "Player A|Player B": int }` (historical supporting possessions)
   - `playerPossessions`: `{ [playerId]: int }`
   - `playerStdErr`: `{ [playerId]: float }` & `pairStdErr`: `{ "Player A|Player B": float }` (from whole-game block bootstrap for uncertainty bands)
   - `winProb`: compact logistic / spline coefficients `{ intercept, margin, timeRemainingFrac, marginXTime }` to compute `wp` and `wpLeverage` (change in WP per +2 pts).
4. **`moments.json`**: 5–6 curated `2025-2026` high-stakes Decision Moments + Historical Replay timelines (`gameId`, `date`, `title`, `stage`, `awayTeam`, `homeTeam`, `targetTeam`, `momentIndex`, `snapshots[]` each with `period`, `clock`, `awayScore`, `homeScore`, `awayLineup[5]`, `homeLineup[5]`, `availableReserves[]`, `wpHome`, `wpLeverage`, `subEvent?`, `description`).
5. **`validation.json`**: Chronological ablation table (`layer`, `trainGames`, `valGames`, `testGames`, `valRmse`, `testRmse`, `valMae`, `testMae`, `deltaVsBase`), score-reconciliation accuracy stats, WP calibration Brier/AUC, and dataset coverage summary.
