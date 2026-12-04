# Sixth Man Advantage: Compatibility-Based Substitution Dashboard

**Project:** USC Sports Data Analytics Case Competition — Internal MSBA Selection Round  
**Status:** Proposed project framework. No CSVs have been inspected or models fitted for this brief. All numerical examples are hypothetical.

## 1\. The idea

Build an interactive decision tool that answers:

> Given our current lineup, the opponent's current five players, and the game situation, which one- or two-player bench substitution offers the greatest estimated improvement?

The tool evaluates the complete proposed five-player lineup. It considers the players' individual contributions, how teammates work together, and how that lineup matches up against the opposing five.

A team can already have an established sixth man. The tool evaluates when that player or another reserve is the better estimated option for a particular situation.

**The one main decision metric is substitution advantage:** the proposed lineup's predicted scoring margin minus the current lineup's predicted scoring margin, evaluated against the same opposing five and game context.

Compatibility, offense, defense, and historical evidence explain that main result. They should support one clear decision rather than become separate, competing dashboards.

## 2\. How a coach would use it

| Step | Coach or analyst selection | Dashboard response |
| :---- | :---- | :---- |
| 1 | Select a team and a historical game moment | Load the score, clock, both lineups, and available game information. |
| 2 | Confirm the opponent's five players | Set the opposing lineup for the comparison. Allow a manual scenario change if the opponent is about to substitute. |
| 3 | Choose one or two players to take out | Keep the remaining four or three teammates in place for this comparison. |
| 4 | Confirm the available reserves | Generate permitted replacement players or pairs. |
| 5 | Compare the options | Rank proposed lineups by estimated substitution advantage, including keeping the current lineup as the baseline. |
| 6 | Inspect an option | Explain the contributions from teammate fit and the matchup, with supporting possessions and uncertainty. |

“Fixed” means staying in the lineup for the scenario being compared. It does not mean those players must remain in the game indefinitely.

For the first version, the coach selects who needs to come out. A later version could search over all permitted outgoing players as well.

### Example: replacing two players

Our current lineup is **A, B, C, D, E**. The coach wants to rest **D and E**. Available reserves are **F, G, H**.

| Option | Players staying | Incoming reserves | Resulting lineup |
| :---- | :---- | :---- | :---- |
| Keep current lineup | A, B, C | None | A, B, C, D, E |
| Option 1 | A, B, C | F and G | A, B, C, F, G |
| Option 2 | A, B, C | F and H | A, B, C, F, H |
| Option 3 | A, B, C | G and H | A, B, C, G, H |

Evaluate all options against the same selected opposing five. If the opponent changes players, update that lineup and recalculate.

Evaluate an incoming pair together: its members' fit with each other and with the three teammates staying matters.

## 3\. What the metrics mean

A **possession** is roughly one team's turn with the ball to try to score. Multiple play-by-play events can belong to one possession. An offensive rebound extends the same possession.

**Per 100 possessions** is a common comparison scale. If a lineup scores 24 points over 20 offensive possessions:

```
24 / 20 = 1.2 points per possession
1.2 × 100 = 120 points per 100 possessions
```

The lineup does not need to play 100 possessions before a rate can be calculated. Scaling to 100 also does not make a small sample reliable.

| Metric | Proposed definition | Interpretation |
| :---- | :---- | :---- |
| Projected offensive rating | Predicted points scored per offensive possession × 100 | Higher is better. Recalculate for the selected opposing five and context. |
| Projected defensive rating | Predicted opponent points per opponent possession × 100 | Lower is better. |
| Projected net rating | Projected offensive rating minus projected defensive rating | Estimated scoring advantage on a common possession scale. |
| Teammate compatibility component | The contribution of teammate-pair terms to the lineup's predicted net rating | Estimated extra fit within the chosen model, relative to its individual-player baseline. |
| **Substitution advantage** | Proposed lineup's projected net rating minus current lineup's projected net rating | The headline comparison. Positive means the model favors making the change. |
| Supporting possessions | Historical exposure for the full lineup and relevant pairs | Evidence about how much shared play supports an estimate. This is not itself a measure of quality. |

Keep shared possessions and uncertainty visible. More time together provides more evidence; it does not automatically imply better compatibility.

## 4\. Data boundary and preparation

Use only the organizer-provided play-by-play data. Do not scrape external data, import outside player ratings, or blend in secondary datasets.

Based on the supplied description, each season ZIP contains one CSV. Most seasons have 44 columns and 2025–26 has 53\. Normalize the common fields and inspect additional columns before depending on them.

### Required preparation

1. **Standardize identifiers and fields.** Use consistent game, team, and player identifiers across seasons; normalize clocks, scores, event types, and lineup fields.  
2. **Sort events correctly.** Use game, period, and play order. Check duplicated events, corrections, and missing lineup entries.  
3. **Check substitution timing.** Establish whether the lineup recorded on a substitution event represents the players before or after the change. Do not assume the answer from column names.  
4. **Reconstruct possessions.** Combine shots, rebounds, turnovers, and free throws into possessions using a documented convention. Check totals against game scores and handle substitutions occurring within a possession consistently.  
5. **Validate lineups.** Check for five distinct players per team and flag incomplete or inconsistent records. Do not silently manufacture missing players.  
6. **Identify reserves by game.** Infer starters from the first valid opening lineup, after validation. Classify other participants as reserves for that game. Positions in `a1–a5` or `h1–h5` do not identify starters or basketball positions.  
7. **Define availability.** Use the selected game's participants and information recoverable from the data. Let the scenario exclude players who should not be considered. A player appearing somewhere in a season is not proof that they were available for a particular game.

The training table should represent offensive possessions and include points scored, the offensive five, the defensive five, and context available before that possession. Explicitly document attribution or exclusions for possessions with lineup changes.

## 5\. Proposed model calculation

Start with **regularized regression with individual-player and teammate-pair effects**. Extend it with matchup and context interactions so recommendations can respond to the selected opponents and situation.

This is a proposed model specification, informed by adjusted plus-minus research; it is not a claim that a published model implements every feature below.

### A. Encode who is playing

For each training observation, include indicators such as:

| Feature | Value |
| :---- | :---- |
| A is on offense | 1 if present, otherwise 0 |
| F is on offense | 1 if present, otherwise 0 |
| A and F are on offense together | 1 if both are present, otherwise 0 |
| A selected opponent is defending | 1 if present, otherwise 0 |

Include individual and pair terms on both offense and defense. Every five-player lineup contains 10 unordered teammate pairs.

### B. Fit the prediction

Conceptually:

```
Predicted points per possession =
    baseline scoring rate
  + individual offensive-player effects
  + individual defending-player effects
  + offensive teammate-pair effects
  + defensive teammate-pair effects
  + matchup interaction effects
  + game-context effects and selected interactions
```

The regression learns these values from historical outcomes. Fit it to minimize prediction error, with penalties that discourage unsupported large effects. Tune the penalties on earlier/later game splits, using separate shrinkage strengths for player, pair, and matchup terms where practical.

For example, an estimated offensive pair coefficient of **\+0.02 points per possession** represents **\+2 points per 100 possessions** associated with that pairing within this model, after accounting for its other terms.

These coefficients are model-relative associations. Players who nearly always appear together can be difficult to separate, and changing the penalty or baseline can change the estimated split between individual contributions and compatibility.

### C. Make the opposing five affect the preferred substitution

Opponent indicators alone account for opponent strength. In a purely additive model, they can make every candidate's projection worse by the same amount while leaving the ranking unchanged.

To support a matchup-based recommendation, include **interactions between our lineup and the opposing lineup**. A starting option is strongly regularized offensive-player × opposing-player terms. These indicate shared court presence across teams; they do not prove that those players directly guarded one another.

If exact player interactions are too sparse, test a smaller set of lineup-style interactions derived entirely from earlier provided events, such as shooting and turnover tendencies. Compare these approaches on held-out games before selecting one. Do not combine a large collection of unvalidated interaction types simply because they are available.

### D. Include the game situation

Use score margin, period, time remaining, and pace estimated from preceding events. Include selected lineup/context interactions if the tool is intended to change its preferred substitution with the situation; context-only additive terms may also leave rankings unchanged.

The competition also calls for win-probability leverage. Plan to fit a win-probability model using only earlier provided games and estimate how sensitive the current winning chance is to a small scoring change. Use that as a context measure, with documented validation. Do not label projected net points as a win-probability increase.

Calculate historical player profiles, pace, and other derived features using information available before the prediction. Handle season changes and recency explicitly; do not assume a player's ability is constant across all seasons.

### E. Predict both sides and calculate the recommendation

Run the scoring model for our lineup attacking the opposing five and for the opposing lineup attacking ours. Use the appropriate score perspective in each prediction.

```
Projected offensive rating = 100 × predicted points per possession for us
Projected defensive rating = 100 × predicted points per possession for them
Projected net rating = offensive rating − defensive rating

Substitution advantage =
    proposed lineup's projected net rating
  − current lineup's projected net rating
```

Hold the opposing five and game situation constant while comparing our options. These are scoring-rate estimates for a selected scenario, not forecasts that the situation or lineups will remain unchanged for 100 possessions.

### F. Extract the compatibility explanation

For the proposed lineup, compare its net prediction with its own offensive and defensive teammate-pair terms included versus those same terms switched off, keeping the other fitted terms unchanged. The difference is the **pair-based compatibility component**.

It is a model decomposition, not a separate observed statistic or proof of causal chemistry. Use the full prediction, including matchup and context terms, to rank substitutions.

When two reserves enter, evaluate all affected pairs: each newcomer with the three players staying, plus the incoming pair with each other. The three pairs among the staying players remain the same.

## 6\. Example dashboard result

**Hypothetical scenario:** The opponent changes its lineup. Our coach wants to replace D and E while keeping A, B, and C.

| Option | Projected offensive rating | Projected defensive rating | Projected net rating | Advantage over keeping current lineup |
| :---- | ----: | ----: | ----: | ----: |
| Keep A, B, C, D, E | 112 | 111 | \+1 | 0 |
| Bring in F and G | 115 | 110 | \+5 | **\+4** |
| Bring in F and H | 118 | 116 | \+2 | \+1 |
| Bring in G and H | 110 | 112 | −2 | −3 |

Possible explanation:

> F and G have the largest estimated advantage against the selected opposing five. Their proposed lineup has a projected net rating of \+5, compared with \+1 for keeping the current lineup: an improvement of 4 points per 100 possessions.

Show the supporting possessions and uncertainty alongside this explanation. If the leading estimates are too similar or weakly supported, display that there is no clear preferred option.

An opponent's strong scorer leaving does not automatically mean our scoring becomes easier. Evaluate the replacement's defensive contribution and the entire updated lineup.

## 7\. Dashboard scope and layout

Keep the first version focused on one- and two-player bench substitutions. This is a project scope choice, not an NBA substitution limit.

- **Situation controls:** historical game moment, our five, opposing five, outgoing players, available reserves, and relevant game context.  
- **Main result:** a ranked list of substitution options with projected advantage over keeping the lineup.  
- **Selected-option explanation:** compatibility contribution, projected offense and defense, supporting exposure, and uncertainty.  
- **Historical replay:** advance through the provided game events and refresh the recorded lineups as substitutions occur. Label manually edited situations as hypothetical.

A hosted interactive app can demonstrate this workflow with historical data. A live NBA feed is unnecessary for this proposed version.

NBA context: substitutions occur at permitted opportunities with official approval, including timeouts and period breaks. Multiple players can be replaced. Do not present a recommendation as permission to substitute during active play or every stopped-clock situation.

## 8\. Validation and limits

Before presenting the model as useful decision support:

1. **Check the reconstructed data.** Verify scores, possessions, lineup validity, and substitution ordering on sampled games.  
2. **Split by whole games in time order.** Train on earlier games, tune on subsequent games, and reserve later games for final testing. Do not randomly split events from the same game across training and testing.  
3. **Compare model versions.** Test an individual-player/context baseline, then add teammate-pair effects, then matchup interactions. Keep additions that improve later-game predictions rather than assuming compatibility must help.  
4. **Measure prediction error.** Evaluate points-per-possession prediction and compare performance across exposure levels and important game situations.  
5. **Assess uncertainty.** Consider resampling whole games, rather than independent plays, and report instability in predictions or rankings. Sparse or unseen pairs should receive conservative estimates with limited-evidence labels.  
6. **Respect the counterfactual limit.** Historical games reveal what happened with the lineup actually used. They do not reveal what would have happened under every alternative substitution. Predictive accuracy does not prove the recommended swap would cause a better outcome.

Player-pair effects also simplify the game: three-player and larger interactions may exist but are not automatically captured by adding pair terms. Explain this approximation during Q\&A.

## 9\. Competition deliverables

Based on the supplied competition prompt:

- **Hosted interactive dashboard:** functioning web application with scenario filtering and a clear decision workflow.  
- **Documented GitHub repository:** source code, reproducible pipeline, dependencies, methodology, validation, and limitations. Commits lock **Thursday, December 3, 2026, at noon PST**.  
- **Executive deck:** PDF or PowerPoint due **Thursday, December 3, 2026, at noon PST**.  
- **Live pitch:** **Friday, December 4, 2026**; presentation of no more than five minutes, followed by a demonstration and Q\&A.

The internal round selects two USC MSBA teams for the external competition on **February 20, 2027**. Use the organizer-provided data exclusively. AI assistance is allowed, and the team must be able to explain and defend the framework.

## 10\. One-sentence pitch

> We help coaches identify which one- or two-player bench substitution best fits the teammates staying on court and the opponent's current five, using historical play-by-play data to estimate the advantage over keeping the current lineup.

## References and provenance

The project question, data boundaries, deliverables, dates, and judging priorities come from the competition prompt and data description supplied in the conversation. External references below support definitions and methodological choices; they do not supply project data or pretrained player ratings.

1. Josephs and Upton, **Hypergraph adjusted plus-minus**, particularly the discussion of player-pair interaction indicators and regularized estimation: [https\://arxiv.org/html/2403.20214v2](https://arxiv.org/html/2403.20214v2).  
2. Petridis and Pelechrinis, **Lineup Regularized Adjusted Plus-Minus (L-RAPM): Basketball Lineup Ratings with Informed Priors**, for possession-level prediction, opponent adjustment, sparse lineups, and chronological evaluation: [https\://arxiv.org/html/2601.15000v1](https://arxiv.org/html/2601.15000v1).  
3. Kubatko, Oliver, Pelton, and Rosenbaum, **A Starting Point for Analyzing Basketball Statistics**, for possessions and possession-based comparison: [https\://statsbylopez.com/wp-content/uploads/2016/01/jqas-2007-3-3-1070.pdf](https://statsbylopez.com/wp-content/uploads/2016/01/jqas-2007-3-3-1070.pdf).  
4. **NBA Official Rule 3**, for substitution procedures and restrictions: [https\://official.nba.com/rule-no-3-players-substitutes-and-coaches/](https://official.nba.com/rule-no-3-players-substitutes-and-coaches/).  
5. **NBA Official Rule 5**, for substitutions during timeouts: [https\://official.nba.com/rule-no-5-scoring-and-timing/](https://official.nba.com/rule-no-5-scoring-and-timing/).