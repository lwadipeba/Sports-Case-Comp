# 0003 — Chronological Ablation Validation and Metric Separation

**Status:** accepted

We will validate our possession-level regularized regression strictly via **whole-game chronological train/validation/test splits** across three incremental layers: (1) Individual + Game Context, (2) + Teammate Pairs (`Teammate Compatibility`), and (3) + Matchup Interactions (`our player × opponent player`, benchmarked against `our player × opponent lineup-style` if exact player cross-terms are too sparse). Each layer is retained only if it improves held-out later-game prediction error, and **Substitution Advantage** (points per 100 possessions) will remain strictly separate from **Win-Probability Leverage** (contextual stakes badge).

## Considered Options

- **Unvalidated all-terms model:** Forcing sparse `our player × opponent player` interactions regardless of held-out error risks overfitting to small samples and failing faculty Q&A.
- **Random play-level cross-validation:** Rejected because splitting possessions from the same game across train and test leaks game state and inflates apparent accuracy.
- **Merging Win Probability directly into Substitution Advantage:** Rejected to avoid confusing scoring-rate projections with win-probability forecasts over 100 possessions.

## Consequences

- The repository and pitch deck will include a transparent chronological ablation table comparing held-out possession MSE/MAE across layers.
- Low-evidence pairs/matchups will surface conservative shrinkage and explicit limited-evidence indicators in the dashboard.
