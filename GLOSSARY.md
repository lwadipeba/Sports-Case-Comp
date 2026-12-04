# Sixth Man Compatibility Domain Glossary

Canonical domain vocabulary for the **Sixth Man Advantage: Compatibility-Based Substitution Dashboard**. All modeling, data preparation, dashboard UI, and pitch materials use these definitions consistently.

## Lineup & Player Roles

**Opening Lineup**:
The five players for a team on the court at the start of the first period (`period = 1`, `remaining_time = 0:12:00`, `elapsed = 0:00:00`).
_Avoid_: Starting roster, tip-off unit

**Game Starter**:
A player who appears in their team's Opening Lineup for a given game.
_Avoid_: Regular, first-stringer

**Game Reserve**:
A player who participates in a game without appearing in that game's Opening Lineup (`period = 1`, `remaining_time = 0:12:00`). Any player not starting that game is identified as a substitute/reserve for that game.
_Avoid_: Bench warmer, backup, non-starter

**Active Lineup**:
The five players currently on the court for our team at a given game state or proposed scenario.
_Avoid_: Current unit, on-floor group

**Opposing Lineup**:
The five players currently on the court for the opponent against whom all substitution candidates are evaluated.
_Avoid_: Enemy five, defense unit

**Fixed Teammates**:
The three or four players from our Active Lineup who remain on the court across all candidate substitution options in a comparison.
_Avoid_: Anchors, locked players

**Available Reserves**:
The Game Reserves on the team's active game roster who are eligible to enter in the current scenario, excluding players manually marked unavailable.
_Avoid_: Bench pool, full roster

## Game Flow & Events

**Possession**:
One continuous offensive turn with the ball for a team—starting when the team gains control and ending upon a made field goal, defensive rebound, turnover, final free throw make, or end of period (offensive rebounds extend the same Possession).
_Avoid_: Play, trip, sequence

**Stint**:
A continuous stretch of play during which the exact same ten players remain on the court between substitutions or period boundaries.
_Avoid_: Shift, rotation window

**Substitution**:
An official stoppage event where one or more players leave the court and an equal number of Available Reserves enter.
_Avoid_: Swap, sub event, rotation change

**Decision Moment**:
A frozen real game state from historical play-by-play data (score margin, period, clock, Active Lineup, Opposing Lineup, and Available Reserves) used as a starting point for substitution evaluation or post-substitution validation.
_Avoid_: Replay frame, snapshot, timestamp

## Evaluation & Decision Metrics

**Projected Offensive Rating**:
The model's predicted points scored by our proposed lineup per 100 offensive possessions against the selected Opposing Lineup and Game Context.
_Avoid_: Expected points, offensive score

**Projected Defensive Rating**:
The model's predicted points allowed to the Opposing Lineup per 100 opponent possessions given our proposed lineup and Game Context.
_Avoid_: Points against, defensive score

**Projected Net Rating**:
Projected Offensive Rating minus Projected Defensive Rating; positive values indicate an estimated scoring margin advantage per 100 possessions.
_Avoid_: Plus-minus, raw margin, efficiency gap

**Substitution Advantage**:
The single headline decision metric: a proposed lineup's Projected Net Rating minus the Active Lineup's Projected Net Rating under the exact same Opposing Lineup and Game Context.
_Avoid_: Replacement value, lineup lift, net delta

**Teammate Compatibility**:
The portion of a lineup's Projected Net Rating attributable to pairwise teammate terms (model prediction with offensive and defensive teammate-pair terms active minus the same prediction with those pair terms zeroed out).
_Avoid_: Chemistry score, synergy index

**Matchup Effect**:
The portion of a lineup's Projected Net Rating driven by interactions between our lineup and the Opposing Lineup.
_Avoid_: Guarding edge, opponent adjustment

**Game Context**:
Pre-possession situational variables—score margin, period, time remaining, and recent pace—used to adjust predictions and measure game stakes.
_Avoid_: Game state, situation flags

**Win-Probability Leverage**:
A contextual stakes indicator measuring how sensitive a team's estimated win probability is to a small scoring change at the current Game Context; never added to or relabeled as Substitution Advantage.
_Avoid_: Clutch score, win points

**Supporting Possessions**:
The observed historical possession count for a full five-player lineup or its constituent teammate pairs, reported alongside uncertainty to indicate evidence strength.
_Avoid_: Sample strength, confidence score
