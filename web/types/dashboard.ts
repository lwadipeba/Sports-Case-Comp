/**
 * Canonical TypeScript data contract matching `docs/DATA_CONTRACT.md`, `GLOSSARY.md`,
 * and the exported JSON artifacts in `web/public/data/`.
 */

export type Lineup5 = [string, string, string, string, string];

export interface RosterPlayer {
  /** Canonical full player name (stripped of leading `NUMERIC_ID/` prefix). */
  id: string;
  name: string;
  /** 3-letter NBA team abbreviation (e.g., "OKC", "BOS"). */
  team: string;
  gamesPlayed: number;
  starts: number;
  reserveGames: number;
  possessions: number;
  ppgPer36: number;
  /** Role profile derived solely from play-by-play shot/assist/rebound profile. */
  roleHint: string;
  /** True when the player most frequently appeared in the team's Opening Lineup. */
  defaultStarter: boolean;
  /** NBA person ID for headshot portrait URL (falls back to JerseyBadge if missing/offline). */
  nbaId?: string;
}

/** `rosters.json`: All 30 `2025-2026` teams -> players. */
export type RostersArtifact = Record<string, RosterPlayer[]>;

export interface HeatmapZone {
  id: string;
  label: string;
  shots: number;
  made: number;
  points: number;
  shareOfPoints: number;
  fgPct: number;
}

export interface PlayerHeatmap {
  totalShots: number;
  totalPoints: number;
  efgPct: number;
  zones: HeatmapZone[];
  /** Normalized half-court offensive density grid (`[row][col]` points). */
  grid: number[][];
}

/** `heatmaps.json`: Map `playerId -> PlayerHeatmap`. */
export type HeatmapsArtifact = Record<string, PlayerHeatmap>;

export interface ModelContextWeights {
  isHome: number;
  scoreMarginScaled: number;
  periodLate: number;
  recentPaceScaled: number;
}

export interface ContextScalingConfig {
  /** Divisor applied to `offScore - defScore` before multiplying by `scoreMarginScaled`. */
  scoreMarginDivisor?: number;
  /** Mean possessions per 48 min subtracted from `recentPace`. */
  recentPaceMean?: number;
  /** Std dev divisor applied to centered `recentPace`. */
  recentPaceStd?: number;
  /** Period threshold (inclusive) or clutch cutoff for `periodLate`. */
  latePeriodThreshold?: number;
  /** Optional remaining seconds in period threshold (if set, requires `remainingSec <= lateRemainingSec`). */
  lateRemainingSec?: number;
}

export interface WinProbCoefficients {
  intercept: number;
  margin: number;
  timeRemainingFrac: number;
  marginXTime: number;
}

export type MatchupMode =
  | "player_x_player"
  | "player_x_style"
  | "style_x_style"
  | "none"
  | string;

/** `model.json`: Precomputed regularized possession-level regression & WP coefficients. */
export interface ModelArtifact {
  /** Baseline points per possession. */
  intercept: number;
  contextWeights: ModelContextWeights;
  /** Optional scaling constants matching Python feature standardization. */
  contextScaling?: ContextScalingConfig;
  /** Individual offensive effect in points per possession. */
  playerOff: Record<string, number>;
  /** Individual defensive effect in points per possession allowed (positive = opponent scores more). */
  playerDef: Record<string, number>;
  /** Offensive teammate-pair effect (`"Player A|Player B"`, alphabetically sorted). */
  pairOff: Record<string, number>;
  /** Defensive teammate-pair effect (`"Player A|Player B"`, positive = opponent scores more). */
  pairDef: Record<string, number>;
  /** Matchup interaction effect (`"OffPlayer|DefPlayer"` or style key per `matchupMode`). */
  matchup: Record<string, number>;
  /** Documents which matchup interaction formulation survived chronological ablation. */
  matchupMode: MatchupMode;
  /** Player -> defensive/lineup style cluster map used when `matchupMode` uses style interactions. */
  playerStyles?: Record<string, string>;
  /** Historical supporting possessions per alphabetically sorted pair key. */
  pairPossessions: Record<string, number>;
  /** Historical supporting possessions per player ID. */
  playerPossessions: Record<string, number>;
  /** Whole-game block bootstrap standard error per player (in points per possession). */
  playerStdErr: Record<string, number>;
  /** Whole-game block bootstrap standard error per pair (in points per possession). */
  pairStdErr: Record<string, number>;
  /** Compact logistic Win-Probability coefficients (contextual stakes only). */
  winProb: WinProbCoefficients;
}

export interface MomentSubEvent {
  team: string;
  out?: string[];
  in?: string[];
  entered?: string[];
  left?: string[];
  summary?: string;
}

export interface MomentSnapshot {
  period: number;
  clock: string;
  remainingSec?: number;
  awayScore: number;
  homeScore: number;
  awayLineup: Lineup5;
  homeLineup: Lineup5;
  availableReserves: string[];
  wpHome: number;
  wpLeverage: number;
  subEvent?: MomentSubEvent | null;
  description: string;
}

/** `moments.json`: Curated `2025-2026` high-stakes Decision Moments + Historical Replay timelines. */
export interface DecisionMoment {
  gameId: string;
  date: string;
  title: string;
  stage: string;
  awayTeam: string;
  homeTeam: string;
  targetTeam: string;
  momentIndex: number;
  isMarquee?: boolean;
  snapshots: MomentSnapshot[];
}

export type MomentsArtifact = DecisionMoment[];

export interface AblationRow {
  layer: string;
  layerKey?: string;
  trainGames: number;
  valGames: number;
  testGames: number;
  valMse?: number;
  testMse?: number;
  valRmse: number;
  testRmse: number;
  valMae: number;
  testMae: number;
  deltaVsBase: number;
  retained?: boolean;
  selected?: boolean;
  hyperparams?: Record<string, number>;
  notes?: string;
}

export interface ScoreReconciliationStats {
  status?: string;
  gamesChecked: number;
  exactMatches: number;
  withinTwoPoints: number;
  matchRate: number;
  maxAbsDiff: number;
}

export interface WpCalibrationBin {
  binMin: number;
  binMax: number;
  meanPred: number;
  empiricalRate: number;
  count: number;
}

export interface WpCalibrationStats {
  trainGames: number;
  valGames?: number;
  testGames: number;
  brierScore: number;
  auc: number;
  logLoss?: number;
  valBrier?: number;
  testBrier?: number;
  valAuc?: number;
  testAuc?: number;
  valLogLoss?: number;
  testLogLoss?: number;
  calibrationBins?: WpCalibrationBin[];
}

export interface DatasetCoverageSummary {
  seasons: string[];
  totalGames: number;
  totalPossessions: number;
  validPossessions: number;
  teamsCount: number;
  playersCount: number;
  playersModeled?: number;
  pairsModeled?: number;
  matchupTermsModeled?: number;
  dateRange: {
    start: string;
    end: string;
    min?: string;
    max?: string;
  };
  splitSummary?: {
    trainGames: number;
    valGames: number;
    testGames: number;
    trainDateRange: [string, string];
    valDateRange: [string, string];
    testDateRange: [string, string];
    bootstrapIterations?: number;
  };
}

/** `validation.json`: Chronological ablation, score reconciliation, WP calibration, and dataset coverage. */
export interface ValidationReport {
  ablation: AblationRow[];
  selectedLayer?: string;
  selectedLayerKey?: string;
  matchupMode?: string;
  scoreReconciliation: ScoreReconciliationStats;
  wpCalibration: WpCalibrationStats;
  coverage: DatasetCoverageSummary;
  generatedAt?: string;
}

/* -------------------------------------------------------------------------- */
/* Client-side Scoring Engine & Workbench Types                               */
/* -------------------------------------------------------------------------- */

export interface GameContext {
  /** True if our team is the home team. */
  isHome: boolean;
  /** Our score minus opponent score prior to the possession. */
  scoreMargin: number;
  /** Period number (1-4 regulation, 5+ OT). */
  period: number;
  /** Seconds remaining in the current period (0-720). */
  remainingSec: number;
  /** Total game seconds remaining in regulation (used for Win-Probability Leverage). */
  gameSecRemaining: number;
  /** Rolling team/game possessions per 48 min prior to the possession. */
  recentPace: number;
}

export interface PairEvidenceDetail {
  key: string;
  players: [string, string];
  possessions: number;
  /** True when the pair involves at least one incoming substitute. */
  involvesIncoming: boolean;
}

export interface SupportingPossessionsSummary {
  minPairPossessions: number;
  avgPairPossessions: number;
  minIncomingPairPossessions: number | null;
  totalIncomingPairPossessions: number;
  minPlayerPossessions: number;
  pairDetails: PairEvidenceDetail[];
}

export interface UncertaintyInterval {
  /** Bootstrap standard error of the lineup's Projected Net Rating (pts / 100 poss). */
  stdErrNet: number;
  ci95Low: number;
  ci95High: number;
  /** Bootstrap standard error of Substitution Advantage vs Active Lineup (pts / 100 poss). */
  advantageStdErr: number;
  advantageCi95Low: number;
  advantageCi95High: number;
}

export type EvidenceStatus = "strong" | "moderate" | "low_evidence";

export type SubstitutionFlag = "BASELINE" | "LOW_EVIDENCE" | "NO_CLEAR_EDGE" | "MANUAL";

export interface SubstitutionOption {
  id: string;
  isBaseline: boolean;
  /** True when generated from a coach's manual slot-by-slot custom lineup. */
  isManual?: boolean;
  substitutionCount: 0 | 1 | 2 | 3 | 4 | 5;
  outgoingPlayers: string[];
  incomingPlayers: string[];
  fixedTeammates: string[];
  resultingLineup: Lineup5;
  /** Predicted points scored per 100 offensive possessions. */
  projectedOffRating: number;
  /** Predicted points allowed per 100 defensive possessions (lower is better). */
  projectedDefRating: number;
  /** Projected Offensive Rating minus Projected Defensive Rating. */
  projectedNetRating: number;
  /** Headline metric: proposed Net Rating minus Active Lineup Net Rating. */
  substitutionAdvantage: number;
  /** Portion of Net Rating from teammate-pair terms (on minus off), in pts / 100 poss. */
  teammateCompatibility: number;
  /** Offensive teammate-pair contribution in pts / 100 poss. */
  teammateCompatibilityOff: number;
  /** Defensive teammate-pair contribution in pts / 100 poss (positive = helps Net Rating). */
  teammateCompatibilityDef: number;
  /** Portion of Net Rating from matchup interaction terms vs Opposing Lineup, in pts / 100 poss. */
  matchupContribution: number;
  /** Portion of Net Rating from Game Context terms, in pts / 100 poss. */
  contextContribution: number;
  supportingPossessions: SupportingPossessionsSummary;
  uncertainty: UncertaintyInterval;
  evidenceStatus: EvidenceStatus;
  /** True if advantage over baseline is within tie/uncertainty noise band. */
  noClearEdge: boolean;
  flags: SubstitutionFlag[];
}

export interface EvaluateOptions {
  /** Optional subset of Active Lineup players eligible to come out (1 to 5 players). */
  outgoingFilter?: string[];
  /** When true and `outgoingFilter` is provided, only replace the exact selected outgoing set. */
  outgoingExact?: boolean;
  /** Maximum simultaneous bench substitutions to evaluate (1 to 5; defaults to 2 or outgoingFilter length). */
  maxSubs?: 1 | 2 | 3 | 4 | 5;
  /** Cap returned candidate options (always keeping baseline). Defaults to 15. */
  maxResults?: number;
  /** Minimum pair possessions to avoid `low_evidence` (default 20). */
  minPairPossessionsThreshold?: number;
  /** Minimum pair possessions for `strong` evidence (default 75). */
  strongPairPossessionsThreshold?: number;
  /** Minimum player possessions to avoid `low_evidence` (default 50). */
  minPlayerPossessionsThreshold?: number;
  /** Minimum absolute Substitution Advantage (pts/100) to avoid `noClearEdge` (default 1.0). */
  tieMarginPtsPer100?: number;
}

export interface OpenSlotsOptions {
  /** Maximum number of non-baseline top choices to return (default 3; baseline is always preserved). */
  maxResults?: number;
  /** Minimum pair possessions to avoid `low_evidence` (default 20). */
  minPairPossessionsThreshold?: number;
  /** Minimum pair possessions for `strong` evidence (default 75). */
  strongPairPossessionsThreshold?: number;
  /** Minimum player possessions to avoid `low_evidence` (default 50). */
  minPlayerPossessionsThreshold?: number;
  /** Minimum absolute Substitution Advantage (pts/100) to avoid `noClearEdge` (default 1.0). */
  tieMarginPtsPer100?: number;
}

export interface SubstitutionEvaluationResult {
  baseline: SubstitutionOption;
  /** Ranked options (capped to `maxResults`, always including baseline), sorted by `substitutionAdvantage` desc. */
  options: SubstitutionOption[];
  /** Total number of candidate lineups evaluated before capping to `maxResults`. */
  totalCandidatesEvaluated: number;
  /** Best non-baseline substitution option when a clear preferred edge exists; otherwise null. */
  recommendedOption: SubstitutionOption | null;
  /** True when no non-baseline option clearly beats keeping the Active Lineup. */
  noClearPreferredOption: boolean;
  /** Contextual Win-Probability (0..1) for our team at the current Game Context. */
  winProbCurrent: number;
  /** Contextual stakes indicator: change in WP per +2 points (never merged into Substitution Advantage). */
  wpLeverage: number;
}

export interface CompatibleTeammateEntry {
  playerId: string;
  name: string;
  roleHint: string;
  /** `pairOff * 100 - pairDef * 100` (positive = net compatible fit). */
  netPairPer100: number;
  offPairPer100: number;
  /** `-pairDef * 100` (positive = lowers opponent scoring). */
  defPairPer100: number;
  pairPossessions: number;
  onActiveCourt: boolean;
}

export interface PlayerProfile {
  playerId: string;
  name: string;
  team: string;
  nbaId?: string;
  roleHint: string;
  ppgPer36: number;
  efgPct: number | null;
  totalShots: number;
  gamesPlayed: number;
  starts: number;
  reserveGames: number;
  possessions: number;
  defaultStarter: boolean;
  playerStyle: string | null;
  /** `+playerOff * 100` (pts / 100 poss; positive = boosts team offense). */
  offImpactPer100: number;
  /** `-playerDef * 100` (pts / 100 poss; positive = better defense / fewer points allowed). */
  defImpactPer100: number;
  netImpactPer100: number;
  /** Top 3 compatible teammates on the team roster by `pairOff - pairDef`. */
  topCompatibleTeammates: CompatibleTeammateEntry[];
  /** Net matchup fit (pts / 100 poss) against the current Opposing Lineup. */
  matchupFitPer100: number;
}

export interface WorkbenchScenarioSummary {
  stageLabel: string;
  ourTeam: string;
  oppTeam: string;
  isHome: boolean;
  ourScore: number;
  oppScore: number;
  period: number;
  clock: string;
  originalLineup: Lineup5;
  oppLineup: Lineup5;
}

export interface WorkbenchAnalysisSnapshot {
  scenario: WorkbenchScenarioSummary;
  evaluation: SubstitutionEvaluationResult;
  selectedOption: SubstitutionOption;
  inspectedPlayerId: string | null;
  inspectedProfile: PlayerProfile | null;
  activeLineup: Lineup5;
}

export interface DecisionWorkbenchProps {
  model: ModelArtifact;
  rosters: RostersArtifact;
  heatmaps: HeatmapsArtifact;
  moments: MomentsArtifact;
  activeMoment: DecisionMoment;
  onSelectMoment: (momentIndex: number, snapshotIndex?: number) => void;
  onAnalysisSnapshot?: (snapshot: WorkbenchAnalysisSnapshot) => void;
  onOpenDeepBreakdown?: (snapshot: WorkbenchAnalysisSnapshot) => void;
}

export interface DeepBreakdownProps {
  model: ModelArtifact;
  rosters: RostersArtifact;
  heatmaps: HeatmapsArtifact;
  snapshot: WorkbenchAnalysisSnapshot;
  onBackToCourt: () => void;
}
