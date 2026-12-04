# 0001 — Organizer-Provided Data Only and Two-Season Scope

**Status:** accepted

We will use **only** the organizer-provided play-by-play CSVs for the **`2024–2025`** and **`2025–2026`** seasons, explicitly rejecting live or historical external NBA APIs (`nba_api`, `hoopR`, `pbpstats`, etc.). The dashboard will showcase **`2025–2026`** teams, rosters, and curated real **Decision Moments** (including late-season / Playoff / Finals substitution checkpoints) while using `2024–2025` plus earlier `2025–2026` games with recency handling to strengthen parameter estimates and fit the Win-Probability context model.

## Considered Options

- **External APIs (`nba_api` / `hoopR` / `pbpstats`) for live or extra game data:** Rejected because the competition rules strictly prohibit external data scraping or secondary database blending, and no live NBA games are guaranteed to be in progress during the Friday pitch.
- **Single-season (`2025–2026` only):** Viable fallback, but using `2024–2025` alongside `2025–2026` doubles possession sample size for sparse teammate-pair and matchup effects while staying 100% inside the organizer-provided dataset.
- **All 24 seasons (`2002–2026`) in one compatibility regression:** Rejected because era drift (pace, 3-point volume) and ~6M+ possessions create unnecessary complexity before the Dec 3 noon lock.

## Consequences

- Our data ingestion layer must normalize both CSV schemas: the 44-column format (`2024–2025`, single-row `substitution` with post-sub lineups) and the 53-column format (`2025–2026`, two-row `left`/`entered` `substitution` events and `ID/Name` player fields).
- Player ability and pair coefficients must account for season/recency rather than assuming static ability across seasons.
