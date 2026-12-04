import type {
  CompatibleTeammateEntry,
  EvaluateOptions,
  EvidenceStatus,
  GameContext,
  HeatmapsArtifact,
  Lineup5,
  ModelArtifact,
  OpenSlotsOptions,
  PairEvidenceDetail,
  PlayerProfile,
  RosterPlayer,
  SubstitutionEvaluationResult,
  SubstitutionFlag,
  SubstitutionOption,
  SupportingPossessionsSummary,
  UncertaintyInterval,
  WinProbCoefficients,
} from "../types/dashboard";

const DEFAULT_SCORE_MARGIN_DIVISOR = 15;
const DEFAULT_PACE_MEAN = 98;
const DEFAULT_PACE_STD = 6;
const DEFAULT_LATE_PERIOD = 4;
const DEFAULT_MAX_RESULTS = 15;
const FULL_REGULATION_SEC = 4 * 720; // 2880 seconds
const Z_95 = 1.96;

export interface LineupBreakdown {
  projectedOffRating: number;
  projectedDefRating: number;
  projectedNetRating: number;
  teammateCompatibility: number;
  teammateCompatibilityOff: number;
  teammateCompatibilityDef: number;
  matchupContribution: number;
  contextContribution: number;
}

/**
 * Returns the canonical alphabetically sorted `|`-joined pair key matching
 * `docs/DATA_CONTRACT.md` (`"Player A|Player B"`).
 */
export function canonicalPairKey(playerA: string, playerB: string): string {
  return playerA <= playerB ? `${playerA}|${playerB}` : `${playerB}|${playerA}`;
}

export const MIN_SHARED_POSSESSIONS = 20;

export function getPairFit(model: ModelArtifact, player: string, teammate: string) {
  const key = canonicalPairKey(player, teammate);
  const offPairPer100 = roundTo((model.pairOff[key] ?? 0) * 100);
  const defPairPer100 = roundTo(-(model.pairDef[key] ?? 0) * 100);
  return {
    offPairPer100,
    defPairPer100,
    netPairPer100: roundTo(offPairPer100 + defPairPer100),
    pairPossessions: model.pairPossessions[key] ?? 0,
    modeled: key in model.pairOff || key in model.pairDef,
  };
}

/**
 * Enumerates all 10 unordered teammate pairs in a 5-player lineup.
 */
export function getLineupPairs(lineup: readonly string[]): [string, string][] {
  const pairs: [string, string][] = [];
  for (let i = 0; i < lineup.length; i += 1) {
    const a = lineup[i];
    if (!a) continue;
    for (let j = i + 1; j < lineup.length; j += 1) {
      const b = lineup[j];
      if (!b) continue;
      pairs.push([a, b]);
    }
  }
  return pairs;
}

function assertValidLineup(lineup: readonly string[], label: string): Lineup5 {
  if (lineup.length !== 5) {
    throw new Error(`${label} must contain exactly 5 players (got ${lineup.length}).`);
  }
  const unique = new Set(lineup.map((p) => p.trim()).filter(Boolean));
  if (unique.size !== 5) {
    throw new Error(`${label} must contain 5 distinct non-empty player IDs.`);
  }
  return [lineup[0]!, lineup[1]!, lineup[2]!, lineup[3]!, lineup[4]!];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Generates all `k`-sized combinations from `items` in deterministic order.
 */
function combinations<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  const results: T[][] = [];
  const current: T[] = [];

  function backtrack(startIdx: number) {
    if (current.length === k) {
      results.push([...current]);
      return;
    }
    const needed = k - current.length;
    for (let i = startIdx; i <= items.length - needed; i += 1) {
      current.push(items[i]!);
      backtrack(i + 1);
      current.pop();
    }
  }

  backtrack(0);
  return results;
}

/**
 * Computes the pre-possession Game Context linear contribution in points per possession
 * from the offensive team's perspective (`offenseIsUs = true` for our offense,
 * `false` when the opponent is attacking us).
 */
export function computeContextTerm(
  model: ModelArtifact,
  context: GameContext,
  offenseIsUs: boolean
): number {
  const cw = model.contextWeights;
  const scaling = model.contextScaling;

  const isHomeOff = offenseIsUs ? (context.isHome ? 1 : 0) : context.isHome ? 0 : 1;
  const offScoreMargin = offenseIsUs ? context.scoreMargin : -context.scoreMargin;

  const marginDivisor = scaling?.scoreMarginDivisor ?? DEFAULT_SCORE_MARGIN_DIVISOR;
  const scoreMarginScaled = marginDivisor !== 0 ? offScoreMargin / marginDivisor : 0;

  const latePeriod = scaling?.latePeriodThreshold ?? DEFAULT_LATE_PERIOD;
  const isLatePeriod =
    context.period >= latePeriod &&
    (scaling?.lateRemainingSec === undefined ||
      context.remainingSec <= scaling.lateRemainingSec);
  const periodLate = isLatePeriod ? 1 : 0;

  const paceMean = scaling?.recentPaceMean ?? DEFAULT_PACE_MEAN;
  const paceStd = scaling?.recentPaceStd ?? DEFAULT_PACE_STD;
  const recentPaceScaled = paceStd !== 0 ? (context.recentPace - paceMean) / paceStd : 0;

  return (
    isHomeOff * cw.isHome +
    scoreMarginScaled * cw.scoreMarginScaled +
    periodLate * cw.periodLate +
    recentPaceScaled * cw.recentPaceScaled
  );
}

/**
 * Computes the matchup interaction sum (points per possession) between an offensive
 * unit and a defensive unit according to `model.matchupMode`.
 */
export function computeMatchupTerm(
  model: ModelArtifact,
  offLineup: readonly string[],
  defLineup: readonly string[]
): number {
  if (model.matchupMode === "none") {
    return 0;
  }

  let total = 0;
  const styles = model.playerStyles;

  if (model.matchupMode === "player_x_style" || model.matchupMode === "style") {
    for (const offPlayer of offLineup) {
      for (const defPlayer of defLineup) {
        const defStyle = styles?.[defPlayer];
        if (!defStyle) continue;
        total += model.matchup[`${offPlayer}|${defStyle}`] ?? 0;
      }
    }
    return total;
  }

  if (model.matchupMode === "style_x_style") {
    for (const offPlayer of offLineup) {
      const offStyle = styles?.[offPlayer];
      if (!offStyle) continue;
      for (const defPlayer of defLineup) {
        const defStyle = styles?.[defPlayer];
        if (!defStyle) continue;
        total += model.matchup[`${offStyle}|${defStyle}`] ?? 0;
      }
    }
    return total;
  }

  // Default: player_x_player ("OffPlayer|DefPlayer")
  for (const offPlayer of offLineup) {
    for (const defPlayer of defLineup) {
      total += model.matchup[`${offPlayer}|${defPlayer}`] ?? 0;
    }
  }
  return total;
}

export interface PredictionToggles {
  includeOurPairs?: boolean;
  includeOppPairs?: boolean;
  includeMatchups?: boolean;
  includeContext?: boolean;
}

/**
 * Evaluates predicted points per possession for `offLineup` attacking `defLineup`.
 */
export function predictPointsPerPossession(
  model: ModelArtifact,
  offLineup: readonly string[],
  defLineup: readonly string[],
  context: GameContext,
  offenseIsUs: boolean,
  toggles: PredictionToggles = {}
): number {
  const {
    includeOurPairs = true,
    includeOppPairs = true,
    includeMatchups = true,
    includeContext = true,
  } = toggles;

  let ppp = model.intercept;

  for (const offPlayer of offLineup) {
    ppp += model.playerOff[offPlayer] ?? 0;
  }
  for (const defPlayer of defLineup) {
    ppp += model.playerDef[defPlayer] ?? 0;
  }

  const includeOffPairs = offenseIsUs ? includeOurPairs : includeOppPairs;
  const includeDefPairs = offenseIsUs ? includeOppPairs : includeOurPairs;

  if (includeOffPairs) {
    for (const [a, b] of getLineupPairs(offLineup)) {
      ppp += model.pairOff[canonicalPairKey(a, b)] ?? 0;
    }
  }

  if (includeDefPairs) {
    for (const [a, b] of getLineupPairs(defLineup)) {
      ppp += model.pairDef[canonicalPairKey(a, b)] ?? 0;
    }
  }

  if (includeMatchups) {
    ppp += computeMatchupTerm(model, offLineup, defLineup);
  }

  if (includeContext) {
    ppp += computeContextTerm(model, context, offenseIsUs);
  }

  return ppp;
}

/**
 * Evaluates a 5-player lineup against `opposingLineup` and `context`, decomposing
 * Offensive Rating, Defensive Rating, Net Rating, Teammate Compatibility (our pair
 * terms ON minus OFF), Matchup contribution, and Context contribution (all pts/100 poss).
 */
export function evaluateLineup(
  model: ModelArtifact,
  lineup: Lineup5,
  opposingLineup: Lineup5,
  context: GameContext
): LineupBreakdown {
  const offPpp = predictPointsPerPossession(model, lineup, opposingLineup, context, true);
  const defPpp = predictPointsPerPossession(model, opposingLineup, lineup, context, false);

  const offPppNoOurPairs = predictPointsPerPossession(
    model,
    lineup,
    opposingLineup,
    context,
    true,
    { includeOurPairs: false }
  );
  const defPppNoOurPairs = predictPointsPerPossession(
    model,
    opposingLineup,
    lineup,
    context,
    false,
    { includeOurPairs: false }
  );

  const projectedOffRating = 100 * offPpp;
  const projectedDefRating = 100 * defPpp;
  const projectedNetRating = projectedOffRating - projectedDefRating;

  const teammateCompatibilityOff = 100 * (offPpp - offPppNoOurPairs);
  // Positive compatibilityDef means our defensive pairs *lower* opponent scoring, raising Net Rating.
  const teammateCompatibilityDef = -100 * (defPpp - defPppNoOurPairs);
  const teammateCompatibility = teammateCompatibilityOff + teammateCompatibilityDef;

  const offMatchupPpp = computeMatchupTerm(model, lineup, opposingLineup);
  const defMatchupPpp = computeMatchupTerm(model, opposingLineup, lineup);
  const matchupContribution = 100 * (offMatchupPpp - defMatchupPpp);

  const offContextPpp = computeContextTerm(model, context, true);
  const defContextPpp = computeContextTerm(model, context, false);
  const contextContribution = 100 * (offContextPpp - defContextPpp);

  return {
    projectedOffRating,
    projectedDefRating,
    projectedNetRating,
    teammateCompatibility,
    teammateCompatibilityOff,
    teammateCompatibilityDef,
    matchupContribution,
    contextContribution,
  };
}

/**
 * Evaluates logistic win probability (0..1) from `model.winProb` for our team.
 */
export function computeWinProbability(
  winProb: WinProbCoefficients,
  scoreMargin: number,
  gameSecRemaining: number
): number {
  const timeRemainingFrac = clamp(gameSecRemaining / FULL_REGULATION_SEC, 0, 1);
  const logit =
    winProb.intercept +
    winProb.margin * scoreMargin +
    winProb.timeRemainingFrac * timeRemainingFrac +
    winProb.marginXTime * (scoreMargin * timeRemainingFrac);

  if (logit >= 0) {
    const z = Math.exp(-logit);
    return 1 / (1 + z);
  }
  const z = Math.exp(logit);
  return z / (1 + z);
}

/**
 * Computes Win-Probability Leverage (change in WP per +2 points) strictly as a
 * contextual stakes indicator, separate from Substitution Advantage.
 */
export function computeWinProbLeverage(
  winProb: WinProbCoefficients,
  scoreMargin: number,
  gameSecRemaining: number
): { winProbCurrent: number; wpLeverage: number } {
  const winProbCurrent = computeWinProbability(winProb, scoreMargin, gameSecRemaining);
  const winProbPlusTwo = computeWinProbability(winProb, scoreMargin + 2, gameSecRemaining);
  return {
    winProbCurrent,
    wpLeverage: winProbPlusTwo - winProbCurrent,
  };
}

function buildSupportingPossessions(
  model: ModelArtifact,
  lineup: Lineup5,
  incomingPlayers: readonly string[]
): SupportingPossessionsSummary {
  const incomingSet = new Set(incomingPlayers);
  const pairs = getLineupPairs(lineup);

  const pairDetails: PairEvidenceDetail[] = pairs.map(([a, b]) => {
    const key = canonicalPairKey(a, b);
    return {
      key,
      players: a <= b ? [a, b] : [b, a],
      possessions: model.pairPossessions[key] ?? 0,
      involvesIncoming: incomingSet.has(a) || incomingSet.has(b),
    };
  });

  pairDetails.sort((x, y) => x.possessions - y.possessions);

  const minPairPossessions =
    pairDetails.length > 0 ? Math.min(...pairDetails.map((d) => d.possessions)) : 0;
  const avgPairPossessions =
    pairDetails.length > 0
      ? pairDetails.reduce((acc, d) => acc + d.possessions, 0) / pairDetails.length
      : 0;

  const incomingPairs = pairDetails.filter((d) => d.involvesIncoming);
  const minIncomingPairPossessions =
    incomingPairs.length > 0
      ? Math.min(...incomingPairs.map((d) => d.possessions))
      : null;
  const totalIncomingPairPossessions = incomingPairs.reduce(
    (acc, d) => acc + d.possessions,
    0
  );

  const minPlayerPossessions = Math.min(
    ...lineup.map((player) => model.playerPossessions[player] ?? 0)
  );

  return {
    minPairPossessions,
    avgPairPossessions,
    minIncomingPairPossessions,
    totalIncomingPairPossessions,
    minPlayerPossessions,
    pairDetails,
  };
}

function computeUncertainty(
  model: ModelArtifact,
  lineup: Lineup5,
  outgoingPlayers: readonly string[],
  incomingPlayers: readonly string[],
  fixedTeammates: readonly string[],
  projectedNetRating: number,
  substitutionAdvantage: number
): UncertaintyInterval {
  let lineupVariance = 0;
  for (const player of lineup) {
    const se = model.playerStdErr[player] ?? 0;
    lineupVariance += se * se;
  }
  for (const [a, b] of getLineupPairs(lineup)) {
    const se = model.pairStdErr[canonicalPairKey(a, b)] ?? 0;
    lineupVariance += se * se;
  }
  const stdErrNet = 100 * Math.sqrt(lineupVariance);

  // Only changed players and changed pairs contribute variance to (Proposed - Baseline).
  let diffVariance = 0;
  for (const player of [...outgoingPlayers, ...incomingPlayers]) {
    const se = model.playerStdErr[player] ?? 0;
    diffVariance += se * se;
  }

  const changedPairs = new Set<string>();
  for (const outPlayer of outgoingPlayers) {
    for (const fixed of fixedTeammates) {
      changedPairs.add(canonicalPairKey(outPlayer, fixed));
    }
  }
  for (let i = 0; i < outgoingPlayers.length; i += 1) {
    for (let j = i + 1; j < outgoingPlayers.length; j += 1) {
      changedPairs.add(canonicalPairKey(outgoingPlayers[i]!, outgoingPlayers[j]!));
    }
  }
  for (const inPlayer of incomingPlayers) {
    for (const fixed of fixedTeammates) {
      changedPairs.add(canonicalPairKey(inPlayer, fixed));
    }
  }
  for (let i = 0; i < incomingPlayers.length; i += 1) {
    for (let j = i + 1; j < incomingPlayers.length; j += 1) {
      changedPairs.add(canonicalPairKey(incomingPlayers[i]!, incomingPlayers[j]!));
    }
  }

  for (const key of changedPairs) {
    const se = model.pairStdErr[key] ?? 0;
    diffVariance += se * se;
  }
  const advantageStdErr = 100 * Math.sqrt(diffVariance);

  return {
    stdErrNet,
    ci95Low: projectedNetRating - Z_95 * stdErrNet,
    ci95High: projectedNetRating + Z_95 * stdErrNet,
    advantageStdErr,
    advantageCi95Low: substitutionAdvantage - Z_95 * advantageStdErr,
    advantageCi95High: substitutionAdvantage + Z_95 * advantageStdErr,
  };
}

function classifyEvidenceStatus(
  summary: SupportingPossessionsSummary,
  isBaseline: boolean,
  minPairThreshold: number,
  strongPairThreshold: number,
  minPlayerThreshold: number
): EvidenceStatus {
  if (summary.minPlayerPossessions < minPlayerThreshold) {
    return "low_evidence";
  }

  const relevantPairMin =
    !isBaseline && summary.minIncomingPairPossessions !== null
      ? Math.min(summary.minPairPossessions, summary.minIncomingPairPossessions)
      : summary.minPairPossessions;

  if (relevantPairMin < minPairThreshold) {
    return "low_evidence";
  }

  if (
    relevantPairMin < strongPairThreshold ||
    summary.avgPairPossessions < strongPairThreshold
  ) {
    return "moderate";
  }

  return "strong";
}

interface Thresholds {
  minPairPossessions: number;
  strongPairPossessions: number;
  minPlayerPossessions: number;
  tieMarginPtsPer100: number;
}

function extractThresholds(options: EvaluateOptions = {}): Thresholds {
  return {
    minPairPossessions: options.minPairPossessionsThreshold ?? MIN_SHARED_POSSESSIONS,
    strongPairPossessions: options.strongPairPossessionsThreshold ?? 75,
    minPlayerPossessions: options.minPlayerPossessionsThreshold ?? 50,
    tieMarginPtsPer100: options.tieMarginPtsPer100 ?? 1.0,
  };
}

function buildOptionFromLineup(
  model: ModelArtifact,
  resultingLineup: Lineup5,
  opposingLineup: Lineup5,
  context: GameContext,
  baselineNetRating: number,
  outgoingPlayers: string[],
  incomingPlayers: string[],
  fixedTeammates: string[],
  thresholds: Thresholds,
  isManual = false
): SubstitutionOption {
  const isBaseline = outgoingPlayers.length === 0 && incomingPlayers.length === 0;
  const breakdown = evaluateLineup(model, resultingLineup, opposingLineup, context);
  const substitutionAdvantage = isBaseline
    ? 0
    : breakdown.projectedNetRating - baselineNetRating;

  const supportingPossessions = buildSupportingPossessions(
    model,
    resultingLineup,
    incomingPlayers
  );

  const uncertainty = computeUncertainty(
    model,
    resultingLineup,
    outgoingPlayers,
    incomingPlayers,
    fixedTeammates,
    breakdown.projectedNetRating,
    substitutionAdvantage
  );

  const evidenceStatus = classifyEvidenceStatus(
    supportingPossessions,
    isBaseline,
    thresholds.minPairPossessions,
    thresholds.strongPairPossessions,
    thresholds.minPlayerPossessions
  );

  const advantageInTieBand =
    !isBaseline &&
    substitutionAdvantage > -thresholds.tieMarginPtsPer100 &&
    substitutionAdvantage < thresholds.tieMarginPtsPer100;

  const ciStraddlesZero =
    !isBaseline &&
    substitutionAdvantage > 0 &&
    uncertainty.advantageStdErr > 0 &&
    uncertainty.advantageCi95Low <= 0 &&
    substitutionAdvantage < 1.5 * uncertainty.advantageStdErr;

  const lowEvidencePositive =
    !isBaseline &&
    evidenceStatus === "low_evidence" &&
    substitutionAdvantage > 0 &&
    (uncertainty.advantageStdErr === 0 || uncertainty.advantageCi95Low <= 0);

  const noClearEdge =
    !isBaseline && (advantageInTieBand || ciStraddlesZero || lowEvidencePositive);

  const flags: SubstitutionFlag[] = [];
  if (isBaseline) {
    flags.push("BASELINE");
  }
  if (isManual) {
    flags.push("MANUAL");
  }
  if (evidenceStatus === "low_evidence") {
    flags.push("LOW_EVIDENCE");
  }
  if (noClearEdge) {
    flags.push("NO_CLEAR_EDGE");
  }

  const sortedOut = [...outgoingPlayers].sort();
  const sortedIn = [...incomingPlayers].sort();
  const baseId = isBaseline
    ? "keep"
    : `out:${sortedOut.join(",")}|in:${sortedIn.join(",")}`;
  const id = isManual ? `manual:${baseId}` : baseId;

  return {
    id,
    isBaseline,
    isManual,
    substitutionCount: outgoingPlayers.length as 0 | 1 | 2 | 3 | 4 | 5,
    outgoingPlayers,
    incomingPlayers,
    fixedTeammates,
    resultingLineup,
    projectedOffRating: roundTo(breakdown.projectedOffRating),
    projectedDefRating: roundTo(breakdown.projectedDefRating),
    projectedNetRating: roundTo(breakdown.projectedNetRating),
    substitutionAdvantage: roundTo(substitutionAdvantage),
    teammateCompatibility: roundTo(breakdown.teammateCompatibility),
    teammateCompatibilityOff: roundTo(breakdown.teammateCompatibilityOff),
    teammateCompatibilityDef: roundTo(breakdown.teammateCompatibilityDef),
    matchupContribution: roundTo(breakdown.matchupContribution),
    contextContribution: roundTo(breakdown.contextContribution),
    supportingPossessions,
    uncertainty: {
      stdErrNet: roundTo(uncertainty.stdErrNet),
      ci95Low: roundTo(uncertainty.ci95Low),
      ci95High: roundTo(uncertainty.ci95High),
      advantageStdErr: roundTo(uncertainty.advantageStdErr),
      advantageCi95Low: roundTo(uncertainty.advantageCi95Low),
      advantageCi95High: roundTo(uncertainty.advantageCi95High),
    },
    evidenceStatus,
    noClearEdge,
    flags,
  };
}

function buildOption(
  model: ModelArtifact,
  activeLineup: Lineup5,
  opposingLineup: Lineup5,
  context: GameContext,
  baselineNetRating: number,
  outgoingPlayers: string[],
  incomingPlayers: string[],
  thresholds: Thresholds
): SubstitutionOption {
  const outgoingSet = new Set(outgoingPlayers);
  const fixedTeammates = activeLineup.filter((p) => !outgoingSet.has(p));

  let incomingIdx = 0;
  const resultingList = activeLineup.map((player) => {
    if (outgoingSet.has(player)) {
      const replacement = incomingPlayers[incomingIdx];
      incomingIdx += 1;
      return replacement!;
    }
    return player;
  });
  const resultingLineup = assertValidLineup(resultingList, "Resulting lineup");

  return buildOptionFromLineup(
    model,
    resultingLineup,
    opposingLineup,
    context,
    baselineNetRating,
    outgoingPlayers,
    incomingPlayers,
    fixedTeammates,
    thresholds,
    false
  );
}

/**
 * Evaluates a coach's manual slot-by-slot custom 5-man lineup against `activeLineup`
 * under the exact same `opposingLineup` and `context`, returning a `SubstitutionOption`
 * (`isManual: true`) for head-to-head comparison with ranked recommendations.
 */
export function evaluateCustomLineup(
  model: ModelArtifact,
  activeLineupInput: readonly string[],
  proposedLineupInput: readonly string[],
  opposingLineupInput: readonly string[],
  context: GameContext,
  options: Pick<
    EvaluateOptions,
    | "minPairPossessionsThreshold"
    | "strongPairPossessionsThreshold"
    | "minPlayerPossessionsThreshold"
    | "tieMarginPtsPer100"
  > = {}
): SubstitutionOption {
  const activeLineup = assertValidLineup(activeLineupInput, "Active lineup");
  const proposedLineup = assertValidLineup(proposedLineupInput, "Proposed lineup");
  const opposingLineup = assertValidLineup(opposingLineupInput, "Opposing lineup");

  const activeSet = new Set(activeLineup);
  const proposedSet = new Set(proposedLineup);

  const outgoingPlayers = activeLineup.filter((p) => !proposedSet.has(p));
  const incomingPlayers = proposedLineup.filter((p) => !activeSet.has(p));
  const fixedTeammates = activeLineup.filter((p) => proposedSet.has(p));

  const baselineBreakdown = evaluateLineup(model, activeLineup, opposingLineup, context);
  const thresholds = extractThresholds(options);

  return buildOptionFromLineup(
    model,
    proposedLineup,
    opposingLineup,
    context,
    baselineBreakdown.projectedNetRating,
    outgoingPlayers,
    incomingPlayers,
    fixedTeammates,
    thresholds,
    true
  );
}

/**
 * Evaluates keeping the Active Lineup plus 1-to-5 player bench substitutions (`k = 1..5`)
 * from `availableReserves` against `opposingLineup` and `context`.
 * Results are ranked descending by `substitutionAdvantage` (pts / 100 poss) and capped
 * to `maxResults` (default 15), always retaining the `baseline` Keep Current Lineup option.
 */
export function evaluateSubstitutions(
  model: ModelArtifact,
  activeLineupInput: readonly string[],
  opposingLineupInput: readonly string[],
  availableReservesInput: readonly string[],
  context: GameContext,
  options: EvaluateOptions = {}
): SubstitutionEvaluationResult {
  const activeLineup = assertValidLineup(activeLineupInput, "Active lineup");
  const opposingLineup = assertValidLineup(opposingLineupInput, "Opposing lineup");

  const activeSet = new Set(activeLineup);
  const reserves = Array.from(
    new Set(
      availableReservesInput
        .map((p) => p.trim())
        .filter((p) => p.length > 0 && !activeSet.has(p))
    )
  );

  const thresholds = extractThresholds(options);

  let allowedOutgoing: string[];
  if (options.outgoingFilter !== undefined) {
    allowedOutgoing = Array.from(
      new Set(options.outgoingFilter.filter((p) => activeSet.has(p)))
    );
  } else {
    allowedOutgoing = [...activeLineup];
  }

  const defaultMaxSubs = options.outgoingFilter
    ? (Math.min(5, Math.max(2, allowedOutgoing.length)) as 2 | 3 | 4 | 5)
    : 2;
  const maxSubs = options.maxSubs ?? defaultMaxSubs;

  if (options.outgoingExact && options.maxSubs !== undefined && allowedOutgoing.length > maxSubs) {
    throw new Error(
      `outgoingExact is true with ${allowedOutgoing.length} outgoing players, exceeding maxSubs=${maxSubs}.`
    );
  }

  const baselineBreakdown = evaluateLineup(model, activeLineup, opposingLineup, context);
  const baseline = buildOption(
    model,
    activeLineup,
    opposingLineup,
    context,
    baselineBreakdown.projectedNetRating,
    [],
    [],
    thresholds
  );

  const candidates: SubstitutionOption[] = [baseline];

  const maxK = Math.min(maxSubs, allowedOutgoing.length, reserves.length);
  const startK = options.outgoingExact ? allowedOutgoing.length : 1;
  const endK = options.outgoingExact
    ? allowedOutgoing.length <= Math.min(maxSubs, reserves.length)
      ? allowedOutgoing.length
      : 0
    : maxK;

  for (let k = startK; k <= endK; k += 1) {
    if (k < 1 || k > 5) continue;
    const outgoingCombos = options.outgoingExact
      ? [allowedOutgoing]
      : combinations(allowedOutgoing, k);
    const incomingCombos = combinations(reserves, k);

    for (const outGroup of outgoingCombos) {
      for (const inGroup of incomingCombos) {
        candidates.push(
          buildOption(
            model,
            activeLineup,
            opposingLineup,
            context,
            baselineBreakdown.projectedNetRating,
            outGroup,
            inGroup,
            thresholds
          )
        );
      }
    }
  }

  candidates.sort((a, b) => {
    if (b.substitutionAdvantage !== a.substitutionAdvantage) {
      return b.substitutionAdvantage - a.substitutionAdvantage;
    }
    if (b.teammateCompatibility !== a.teammateCompatibility) {
      return b.teammateCompatibility - a.teammateCompatibility;
    }
    return a.id.localeCompare(b.id);
  });

  const totalCandidatesEvaluated = candidates.length;
  const maxResults = Math.max(1, options.maxResults ?? DEFAULT_MAX_RESULTS);

  let cappedOptions = candidates.slice(0, maxResults);
  if (!cappedOptions.some((opt) => opt.isBaseline)) {
    cappedOptions = [...candidates.slice(0, Math.max(0, maxResults - 1)), baseline].sort(
      (a, b) => {
        if (b.substitutionAdvantage !== a.substitutionAdvantage) {
          return b.substitutionAdvantage - a.substitutionAdvantage;
        }
        if (b.teammateCompatibility !== a.teammateCompatibility) {
          return b.teammateCompatibility - a.teammateCompatibility;
        }
        return a.id.localeCompare(b.id);
      }
    );
  }

  const nonBaseline = candidates.filter((c) => !c.isBaseline);
  const topOption = nonBaseline[0] ?? null;
  const runnerUp = nonBaseline[1] ?? null;

  const topTwoTooClose =
    topOption !== null &&
    runnerUp !== null &&
    topOption.substitutionAdvantage - runnerUp.substitutionAdvantage <
      Math.max(0.25, 0.5 * topOption.uncertainty.advantageStdErr);

  const noClearPreferredOption =
    topOption === null ||
    topOption.substitutionAdvantage <= 0 ||
    topOption.noClearEdge ||
    topOption.evidenceStatus === "low_evidence" ||
    topTwoTooClose;

  const { winProbCurrent, wpLeverage } = computeWinProbLeverage(
    model.winProb,
    context.scoreMargin,
    context.gameSecRemaining
  );

  return {
    baseline,
    options: cappedOptions,
    totalCandidatesEvaluated,
    recommendedOption: noClearPreferredOption ? null : topOption,
    noClearPreferredOption,
    winProbCurrent: roundTo(winProbCurrent, 5),
    wpLeverage: roundTo(wpLeverage, 5),
  };
}

function sameLineupMembers(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((player) => setB.has(player));
}

function sortOptionsDescending(options: SubstitutionOption[]): SubstitutionOption[] {
  return [...options].sort((a, b) => {
    if (b.substitutionAdvantage !== a.substitutionAdvantage) {
      return b.substitutionAdvantage - a.substitutionAdvantage;
    }
    if (b.teammateCompatibility !== a.teammateCompatibility) {
      return b.teammateCompatibility - a.teammateCompatibility;
    }
    return a.id.localeCompare(b.id);
  });
}

/**
 * Coach-first open-slot solver: given `lockedPlayers` (0 to 5 unique players already
 * pinned on the court, including any dragged/locked bench players), fills the remaining
 * `openCount = 5 - lockedPlayers.length` slots from `candidatePool` and evaluates every
 * lineup relative to `originalLineup` (`Keep Current`).
 *
 * - When `openCount === 0`: evaluates the exact `lockedPlayers` 5-man lineup vs
 *   `originalLineup` (and if `lockedPlayers` matches `originalLineup`, computes top
 *   1-player swap suggestions from `candidatePool`).
 * - When `openCount >= 1`: evaluates all `C(pool, openCount)` combinations, ranks by
 *   `substitutionAdvantage`, and returns the top `maxResults` (default 3) choices
 *   alongside the preserved `baseline` option.
 */
export function evaluateOpenSlots(
  model: ModelArtifact,
  originalLineupInput: readonly string[],
  lockedPlayersInput: readonly string[],
  opposingLineupInput: readonly string[],
  candidatePoolInput: readonly string[],
  context: GameContext,
  options: OpenSlotsOptions = {}
): SubstitutionEvaluationResult {
  const originalLineup = assertValidLineup(originalLineupInput, "Original lineup");
  const opposingLineup = assertValidLineup(opposingLineupInput, "Opposing lineup");

  const lockedPlayers = Array.from(
    new Set(lockedPlayersInput.map((p) => p.trim()).filter(Boolean))
  );
  if (lockedPlayers.length > 5) {
    throw new Error(
      `Locked players cannot exceed 5 (got ${lockedPlayers.length}).`
    );
  }

  const lockedSet = new Set(lockedPlayers);
  const candidatePool = Array.from(
    new Set(
      candidatePoolInput
        .map((p) => p.trim())
        .filter((p) => p.length > 0 && !lockedSet.has(p))
    )
  );

  const thresholds = extractThresholds(options);
  const maxResults = Math.max(1, options.maxResults ?? 3);

  const baselineBreakdown = evaluateLineup(
    model,
    originalLineup,
    opposingLineup,
    context
  );
  const baseline = buildOptionFromLineup(
    model,
    originalLineup,
    opposingLineup,
    context,
    baselineBreakdown.projectedNetRating,
    [],
    [],
    [...originalLineup],
    thresholds,
    false
  );

  const originalSet = new Set(originalLineup);
  const openCount = 5 - lockedPlayers.length;
  const nonBaselineCandidates: SubstitutionOption[] = [];

  if (openCount === 0) {
    const lockedFive = assertValidLineup(lockedPlayers, "Locked lineup");
    if (sameLineupMembers(lockedFive, originalLineup)) {
      // Same 5 players as original lineup -> surface quick 1-player swap suggestions
      for (const outPlayer of originalLineup) {
        const fixedFour = originalLineup.filter((p) => p !== outPlayer);
        for (const inPlayer of candidatePool) {
          if (originalSet.has(inPlayer)) continue;
          const proposed = assertValidLineup(
            originalLineup.map((p) => (p === outPlayer ? inPlayer : p)),
            "Suggested lineup"
          );
          nonBaselineCandidates.push(
            buildOptionFromLineup(
              model,
              proposed,
              opposingLineup,
              context,
              baselineBreakdown.projectedNetRating,
              [outPlayer],
              [inPlayer],
              fixedFour,
              thresholds,
              false
            )
          );
        }
      }
    } else {
      const outgoingPlayers = originalLineup.filter((p) => !lockedSet.has(p));
      const incomingPlayers = lockedFive.filter((p) => !originalSet.has(p));
      const fixedTeammates = originalLineup.filter((p) => lockedSet.has(p));
      nonBaselineCandidates.push(
        buildOptionFromLineup(
          model,
          lockedFive,
          opposingLineup,
          context,
          baselineBreakdown.projectedNetRating,
          outgoingPlayers,
          incomingPlayers,
          fixedTeammates,
          thresholds,
          true
        )
      );
    }
  } else if (candidatePool.length >= openCount) {
    const combos = combinations(candidatePool, openCount);
    for (const combo of combos) {
      const proposedList = [...lockedPlayers, ...combo];
      const proposedFive = assertValidLineup(proposedList, "Proposed open-slot lineup");
      if (sameLineupMembers(proposedFive, originalLineup)) {
        continue;
      }
      const proposedSet = new Set(proposedFive);
      const outgoingPlayers = originalLineup.filter((p) => !proposedSet.has(p));
      const incomingPlayers = proposedFive.filter((p) => !originalSet.has(p));
      const fixedTeammates = originalLineup.filter((p) => proposedSet.has(p));

      nonBaselineCandidates.push(
        buildOptionFromLineup(
          model,
          proposedFive,
          opposingLineup,
          context,
          baselineBreakdown.projectedNetRating,
          outgoingPlayers,
          incomingPlayers,
          fixedTeammates,
          thresholds,
          false
        )
      );
    }
  }

  const sortedNonBaseline = sortOptionsDescending(nonBaselineCandidates);
  const topChoices = sortedNonBaseline.slice(0, maxResults);
  const combinedOptions = sortOptionsDescending([...topChoices, baseline]);

  const topOption = sortedNonBaseline[0] ?? null;
  const runnerUp = sortedNonBaseline[1] ?? null;

  const topTwoTooClose =
    topOption !== null &&
    runnerUp !== null &&
    topOption.substitutionAdvantage - runnerUp.substitutionAdvantage <
      Math.max(0.25, 0.5 * topOption.uncertainty.advantageStdErr);

  const noClearPreferredOption =
    topOption === null ||
    topOption.substitutionAdvantage <= 0 ||
    topOption.noClearEdge ||
    topOption.evidenceStatus === "low_evidence" ||
    topTwoTooClose;

  const { winProbCurrent, wpLeverage } = computeWinProbLeverage(
    model.winProb,
    context.scoreMargin,
    context.gameSecRemaining
  );

  return {
    baseline,
    options: combinedOptions,
    totalCandidatesEvaluated: nonBaselineCandidates.length + 1,
    recommendedOption: noClearPreferredOption ? null : topOption,
    noClearPreferredOption,
    winProbCurrent: roundTo(winProbCurrent, 5),
    wpLeverage: roundTo(wpLeverage, 5),
  };
}

/**
 * Computes a PBP-only player scouting & compatibility profile for any player on a roster
 * against the active teammates and opposing lineup.
 */
export function getPlayerProfile(
  playerId: string,
  teamRoster: readonly RosterPlayer[],
  model: ModelArtifact,
  heatmaps: HeatmapsArtifact,
  activeLineup: readonly string[],
  opposingLineup: readonly string[],
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _context: GameContext
): PlayerProfile {
  const rosterEntry = teamRoster.find((p) => p.id === playerId || p.name === playerId);
  const heatmap = heatmaps[playerId];
  const activeSet = new Set(activeLineup);

  const offImpactPer100 = roundTo((model.playerOff[playerId] ?? 0) * 100);
  // Positive defImpactPer100 = better defense (lowers opponent points per 100 possessions).
  const defImpactPer100 = roundTo(-(model.playerDef[playerId] ?? 0) * 100);
  const netImpactPer100 = roundTo(offImpactPer100 + defImpactPer100);

  const offMatchup = computeMatchupTerm(model, [playerId], opposingLineup) * 100;
  const defMatchup = computeMatchupTerm(model, opposingLineup, [playerId]) * 100;
  const matchupFitPer100 = roundTo(offMatchup - defMatchup);

  const teammates: CompatibleTeammateEntry[] = teamRoster
    .filter((mate) => mate.id !== playerId)
    .map((mate) => {
      const fit = getPairFit(model, playerId, mate.id);
      return {
        playerId: mate.id,
        name: mate.name,
        roleHint: mate.roleHint,
        netPairPer100: fit.netPairPer100,
        offPairPer100: fit.offPairPer100,
        defPairPer100: fit.defPairPer100,
        pairPossessions: fit.pairPossessions,
        onActiveCourt: activeSet.has(mate.id),
      };
    });

  // Prioritize pairings with actual historical shared possessions, then sort by net pair fit.
  const withEvidence = teammates.filter((t) => t.pairPossessions > 0);
  const pool = withEvidence.length >= 3 ? withEvidence : teammates;
  pool.sort((a, b) => {
    if (b.netPairPer100 !== a.netPairPer100) {
      return b.netPairPer100 - a.netPairPer100;
    }
    if (b.pairPossessions !== a.pairPossessions) {
      return b.pairPossessions - a.pairPossessions;
    }
    return a.playerId.localeCompare(b.playerId);
  });

  return {
    playerId,
    name: rosterEntry?.name ?? playerId,
    team: rosterEntry?.team ?? "",
    nbaId: rosterEntry?.nbaId,
    roleHint: rosterEntry?.roleHint ?? "Rotation Player",
    ppgPer36: rosterEntry?.ppgPer36 ?? 0,
    efgPct: heatmap ? heatmap.efgPct : null,
    totalShots: heatmap ? heatmap.totalShots : 0,
    gamesPlayed: rosterEntry?.gamesPlayed ?? 0,
    starts: rosterEntry?.starts ?? 0,
    reserveGames: rosterEntry?.reserveGames ?? 0,
    possessions: rosterEntry?.possessions ?? model.playerPossessions[playerId] ?? 0,
    defaultStarter: rosterEntry?.defaultStarter ?? false,
    playerStyle: model.playerStyles?.[playerId] ?? null,
    offImpactPer100,
    defImpactPer100,
    netImpactPer100,
    topCompatibleTeammates: pool.slice(0, 3),
    matchupFitPer100,
  };
}
