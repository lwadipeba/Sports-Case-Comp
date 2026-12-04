import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  GameContext,
  HeatmapsArtifact,
  Lineup5,
  ModelArtifact,
  RosterPlayer,
} from "../../types/dashboard";
import {
  canonicalPairKey,
  computeContextTerm,
  computeWinProbLeverage,
  evaluateCustomLineup,
  evaluateLineup,
  evaluateOpenSlots,
  evaluateSubstitutions,
  getLineupPairs,
  getPlayerProfile,
} from "../scoring.ts";

function makeBaseModel(overrides: Partial<ModelArtifact> = {}): ModelArtifact {
  return {
    intercept: 1.1,
    contextWeights: {
      isHome: 0.02,
      scoreMarginScaled: -0.01,
      periodLate: -0.015,
      recentPaceScaled: 0.005,
    },
    contextScaling: {
      scoreMarginDivisor: 10,
      recentPaceMean: 100,
      recentPaceStd: 5,
      latePeriodThreshold: 4,
    },
    playerOff: {
      A: 0.04,
      B: 0.02,
      C: 0.01,
      D: -0.02,
      E: 0.0,
      F: 0.03,
      G: 0.02,
      H: -0.01,
      I: 0.015,
      J: 0.01,
      Opp1: 0.03,
      Opp2: 0.01,
      Opp3: 0.0,
      Opp4: -0.01,
      Opp5: 0.02,
    },
    playerDef: {
      A: -0.01,
      B: 0.0,
      C: -0.02,
      D: 0.03,
      E: 0.01,
      F: -0.02,
      G: -0.01,
      H: 0.02,
      I: -0.015,
      J: 0.0,
      Opp1: 0.0,
      Opp2: -0.01,
      Opp3: 0.01,
      Opp4: 0.0,
      Opp5: -0.02,
    },
    pairOff: {
      "A|F": 0.03, // strong offensive synergy (+3 pts/100)
      "F|G": 0.02,
      "A|D": -0.01,
      "F|I": 0.015,
      "G|I": 0.01,
    },
    pairDef: {
      "B|F": -0.02, // opponent scores 0.02 PPP LESS -> +2 pts/100 defensive compatibility
      "C|G": -0.01,
      "I|J": -0.015,
    },
    matchup: {
      "F|Opp1": 0.025,
      "Opp1|H": 0.04, // Opp1 cooks H
    },
    matchupMode: "player_x_player",
    pairPossessions: {
      "A|B": 350,
      "A|C": 320,
      "A|D": 240,
      "A|E": 200,
      "B|C": 310,
      "B|D": 220,
      "B|E": 190,
      "C|D": 210,
      "C|E": 180,
      "D|E": 170,
      "A|F": 150,
      "B|F": 140,
      "C|F": 120,
      "E|F": 115,
      "F|G": 95,
      "F|I": 90,
      "F|J": 85,
      "A|G": 110,
      "B|G": 100,
      "C|G": 90,
      "E|G": 85,
      "G|I": 88,
      "G|J": 82,
      "A|H": 85,
      "B|H": 80,
      "C|H": 80,
      "E|H": 75,
      "A|I": 95,
      "B|I": 90,
      "C|I": 85,
      "E|I": 80,
      "I|J": 90,
      "A|J": 85,
      "B|J": 80,
      "C|J": 80,
      "E|J": 78,
      "G|H": 75,
      "H|I": 76,
      "H|J": 75,
    },
    playerPossessions: {
      A: 1200,
      B: 1100,
      C: 1050,
      D: 900,
      E: 850,
      F: 600,
      G: 500,
      H: 400,
      I: 450,
      J: 420,
    },
    playerStdErr: {
      A: 0.01,
      B: 0.01,
      C: 0.01,
      D: 0.012,
      E: 0.012,
      F: 0.011,
      G: 0.011,
      H: 0.015,
      I: 0.012,
      J: 0.012,
    },
    pairStdErr: {
      "A|F": 0.008,
      "B|F": 0.008,
      "F|G": 0.01,
    },
    winProb: {
      intercept: 0.0,
      margin: 0.14,
      timeRemainingFrac: 0.0,
      marginXTime: -0.08,
    },
    ...overrides,
  };
}

const DEFAULT_CONTEXT: GameContext = {
  isHome: true,
  scoreMargin: 5,
  period: 4,
  remainingSec: 180,
  gameSecRemaining: 180,
  recentPace: 105,
};

const ACTIVE_FIVE: Lineup5 = ["A", "B", "C", "D", "E"];
const OPP_FIVE: Lineup5 = ["Opp1", "Opp2", "Opp3", "Opp4", "Opp5"];

describe("canonical keys and pair enumeration", () => {
  it("builds alphabetically sorted pair keys regardless of input order", () => {
    assert.equal(canonicalPairKey("Stephen Curry", "Draymond Green"), "Draymond Green|Stephen Curry");
    assert.equal(canonicalPairKey("Draymond Green", "Stephen Curry"), "Draymond Green|Stephen Curry");
  });

  it("enumerates all 10 unordered pairs of a 5-player lineup", () => {
    const pairs = getLineupPairs(ACTIVE_FIVE);
    assert.equal(pairs.length, 10);
    const keys = new Set(pairs.map(([x, y]) => canonicalPairKey(x, y)));
    assert.equal(keys.size, 10);
    assert.ok(keys.has("A|B"));
    assert.ok(keys.has("D|E"));
  });
});

describe("lineup evaluation and perspective-aware decomposition", () => {
  it("flips home indicator and score margin when opponent is on offense", () => {
    const model = makeBaseModel();
    const ourCtx = computeContextTerm(model, DEFAULT_CONTEXT, true);
    const oppCtx = computeContextTerm(model, DEFAULT_CONTEXT, false);

    assert.ok(Math.abs(ourCtx - 0.005) < 1e-12);
    assert.ok(Math.abs(oppCtx - -0.005) < 1e-12);
  });

  it("evaluates Off/Def/Net Rating and isolates Teammate Compatibility cleanly", () => {
    const model = makeBaseModel({
      pairOff: { "A|F": 0.03, "Opp1|Opp2": 0.09 },
      pairDef: { "B|F": -0.02, "Opp1|Opp2": -0.07 },
    });

    const lineupAF: Lineup5 = ["A", "B", "C", "F", "E"];
    const result = evaluateLineup(model, lineupAF, OPP_FIVE, DEFAULT_CONTEXT);

    assert.ok(Math.abs(result.teammateCompatibilityOff - 3.0) < 1e-9);
    assert.ok(Math.abs(result.teammateCompatibilityDef - 2.0) < 1e-9);
    assert.ok(Math.abs(result.teammateCompatibility - 5.0) < 1e-9);
    assert.ok(Math.abs(result.matchupContribution - 2.5) < 1e-9);
  });

  it("supports player_x_style matchup mode", () => {
    const model = makeBaseModel({
      matchupMode: "player_x_style",
      playerStyles: {
        Opp1: "DropBig",
        A: "Perimeter",
      },
      matchup: {
        "F|DropBig": 0.035,
      },
    });

    const lineupAF: Lineup5 = ["A", "B", "C", "F", "E"];
    const res = evaluateLineup(model, lineupAF, OPP_FIVE, DEFAULT_CONTEXT);
    assert.ok(Math.abs(res.matchupContribution - 3.5) < 1e-9);
  });
});

describe("substitution ranking (k=1..5), maxResults cap, uncertainty, and evidence flags", () => {
  it("ranks 1-player and 2-player substitutions by Substitution Advantage over baseline", () => {
    const model = makeBaseModel();
    const res = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      ["F", "G", "H", "A"],
      DEFAULT_CONTEXT,
      { outgoingFilter: ["D", "E"], outgoingExact: true, maxSubs: 2 }
    );

    assert.equal(res.options.length, 4);
    assert.equal(res.baseline.substitutionAdvantage, 0);
    assert.equal(res.options[0]?.id, "out:D,E|in:F,G");
    assert.ok(res.options[0]!.substitutionAdvantage > 10);
    assert.equal(res.recommendedOption?.id, "out:D,E|in:F,G");
    assert.equal(res.noClearPreferredOption, false);
  });

  it("supports 3-, 4-, and 5-player substitutions and caps output to maxResults while keeping baseline", () => {
    const model = makeBaseModel();
    const reserves = ["F", "G", "H", "I", "J"];

    // 3-player exact outgoing swap: C(5,3) = 10 incoming + 1 baseline = 11
    const res3 = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      reserves,
      DEFAULT_CONTEXT,
      { outgoingFilter: ["C", "D", "E"], outgoingExact: true }
    );
    assert.equal(res3.totalCandidatesEvaluated, 11);
    assert.ok(res3.options.every((o) => o.isBaseline || o.substitutionCount === 3));

    // 4-player exact outgoing swap: C(5,4) = 5 incoming + 1 baseline = 6
    const res4 = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      reserves,
      DEFAULT_CONTEXT,
      { outgoingFilter: ["B", "C", "D", "E"], outgoingExact: true }
    );
    assert.equal(res4.totalCandidatesEvaluated, 6);
    assert.ok(res4.options.some((o) => o.substitutionCount === 4));

    // 5-player full line-change swap: C(5,5) = 1 incoming + 1 baseline = 2
    const res5 = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      reserves,
      DEFAULT_CONTEXT,
      { outgoingFilter: ["A", "B", "C", "D", "E"], outgoingExact: true }
    );
    assert.equal(res5.totalCandidatesEvaluated, 2);
    assert.equal(res5.options.filter((o) => o.substitutionCount === 5).length, 1);

    // Full k=1..5 search with default maxResults=15: must evaluate many candidates, cap to 15, and still include baseline
    const resAll = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      reserves,
      DEFAULT_CONTEXT,
      { maxSubs: 5 }
    );
    assert.ok(resAll.totalCandidatesEvaluated > 15);
    assert.equal(resAll.options.length, 15);
    assert.ok(resAll.options.some((o) => o.isBaseline));
  });

  it("evaluates both 1-player and 2-player substitutions when outgoingExact is false", () => {
    const model = makeBaseModel();
    const res = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      ["F", "G"],
      DEFAULT_CONTEXT,
      { maxSubs: 2 }
    );

    assert.equal(res.options.length, 15);
    assert.equal(res.totalCandidatesEvaluated, 21);
    assert.ok(res.options.some((o) => o.isBaseline));
  });

  it("changes recommendation when the Opposing Lineup changes", () => {
    const model = makeBaseModel({
      pairOff: {},
      pairDef: {},
      playerOff: { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0 },
      playerDef: { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0 },
      matchup: {
        "F|Opp1": 0.06,
        "G|OppAlt": 0.07,
      },
    });

    const vsOpp1 = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      ["F", "G"],
      DEFAULT_CONTEXT,
      { outgoingFilter: ["D"], outgoingExact: true, maxSubs: 1 }
    );
    assert.equal(vsOpp1.options[0]?.incomingPlayers[0], "F");

    const vsOppAlt = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      ["OppAlt", "Opp2", "Opp3", "Opp4", "Opp5"],
      ["F", "G"],
      DEFAULT_CONTEXT,
      { outgoingFilter: ["D"], outgoingExact: true, maxSubs: 1 }
    );
    assert.equal(vsOppAlt.options[0]?.incomingPlayers[0], "G");
  });

  it("cancels fixed teammates out of advantageStdErr and flags low-evidence options", () => {
    const model = makeBaseModel({
      pairPossessions: {
        ...makeBaseModel().pairPossessions,
        "A|F": 8,
      },
    });

    const res = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      ["F"],
      DEFAULT_CONTEXT,
      { outgoingFilter: ["D"], outgoingExact: true, maxSubs: 1 }
    );

    const subF = res.options.find((o) => o.id === "out:D|in:F")!;
    assert.equal(subF.evidenceStatus, "low_evidence");
    assert.ok(subF.flags.includes("LOW_EVIDENCE"));
    assert.equal(subF.supportingPossessions.minIncomingPairPossessions, 8);
    assert.ok(subF.uncertainty.advantageStdErr < subF.uncertainty.stdErrNet);
    assert.equal(res.noClearPreferredOption, true);
    assert.equal(res.recommendedOption, null);
  });

  it("flags NO_CLEAR_EDGE when advantage is within tie band or CI straddles zero", () => {
    const model = makeBaseModel({
      playerOff: { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0.005 },
      playerDef: { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 },
      pairOff: {},
      pairDef: {},
      matchup: {},
    });

    const res = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      ["F"],
      DEFAULT_CONTEXT,
      { outgoingFilter: ["D"], outgoingExact: true, maxSubs: 1, tieMarginPtsPer100: 1.0 }
    );

    const subF = res.options.find((o) => o.id === "out:D|in:F")!;
    assert.equal(subF.substitutionAdvantage, 0.5);
    assert.equal(subF.noClearEdge, true);
    assert.ok(subF.flags.includes("NO_CLEAR_EDGE"));
    assert.equal(res.noClearPreferredOption, true);
  });
});

describe("evaluateCustomLineup and getPlayerProfile", () => {
  it("evaluates a custom manual lineup with exact metrics parity and MANUAL flag", () => {
    const model = makeBaseModel();
    const proposed: Lineup5 = ["A", "B", "C", "F", "G"];
    const manual = evaluateCustomLineup(
      model,
      ACTIVE_FIVE,
      proposed,
      OPP_FIVE,
      DEFAULT_CONTEXT
    );
    const ranked = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      ["F", "G"],
      DEFAULT_CONTEXT,
      { outgoingFilter: ["D", "E"], outgoingExact: true }
    );
    const autoMatch = ranked.options.find((o) => o.id === "out:D,E|in:F,G")!;

    assert.equal(manual.isManual, true);
    assert.ok(manual.flags.includes("MANUAL"));
    assert.deepEqual(manual.resultingLineup, proposed);
    assert.equal(manual.substitutionCount, 2);
    assert.equal(manual.projectedNetRating, autoMatch.projectedNetRating);
    assert.equal(manual.substitutionAdvantage, autoMatch.substitutionAdvantage);
    assert.equal(manual.teammateCompatibility, autoMatch.teammateCompatibility);
  });

  it("builds a complete PBP player profile with off/def impact, top 3 compatible teammates, and matchup fit", () => {
    const model = makeBaseModel({
      matchupMode: "player_x_style",
      playerStyles: {
        F: "stingy_fast",
        Opp1: "open_fast",
        Opp2: "stingy_grind",
      },
      matchup: {
        "F|open_fast": 0.02,
        "Opp1|stingy_fast": -0.01, // Opp1 scores 0.01 LESS vs F's style -> +1.0 def matchup fit
      },
    });

    const roster: RosterPlayer[] = [
      {
        id: "F",
        name: "F",
        team: "TST",
        gamesPlayed: 70,
        starts: 12,
        reserveGames: 58,
        possessions: 600,
        ppgPer36: 18.4,
        roleHint: "Sixth Man Scorer",
        defaultStarter: false,
      },
      {
        id: "A",
        name: "A",
        team: "TST",
        gamesPlayed: 75,
        starts: 75,
        reserveGames: 0,
        possessions: 1200,
        ppgPer36: 25.1,
        roleHint: "Primary Handler",
        defaultStarter: true,
      },
      {
        id: "B",
        name: "B",
        team: "TST",
        gamesPlayed: 72,
        starts: 72,
        reserveGames: 0,
        possessions: 1100,
        ppgPer36: 14.0,
        roleHint: "3-and-D Wing",
        defaultStarter: true,
      },
      {
        id: "G",
        name: "G",
        team: "TST",
        gamesPlayed: 64,
        starts: 4,
        reserveGames: 60,
        possessions: 500,
        ppgPer36: 13.5,
        roleHint: "Rim Protector",
        defaultStarter: false,
      },
      {
        id: "I",
        name: "I",
        team: "TST",
        gamesPlayed: 55,
        starts: 0,
        reserveGames: 55,
        possessions: 450,
        ppgPer36: 11.2,
        roleHint: "Energy Forward",
        defaultStarter: false,
      },
    ];

    const heatmaps: HeatmapsArtifact = {
      F: {
        totalShots: 450,
        totalPoints: 540,
        efgPct: 0.562,
        zones: [],
        grid: [],
      },
    };

    const profile = getPlayerProfile(
      "F",
      roster,
      model,
      heatmaps,
      ACTIVE_FIVE,
      OPP_FIVE,
      DEFAULT_CONTEXT
    );

    assert.equal(profile.roleHint, "Sixth Man Scorer");
    assert.equal(profile.ppgPer36, 18.4);
    assert.equal(profile.efgPct, 0.562);
    assert.equal(profile.gamesPlayed, 70);
    assert.equal(profile.starts, 12);
    assert.equal(profile.reserveGames, 58);
    assert.equal(profile.offImpactPer100, 3.0);
    // playerDef["F"] = -0.02 -> defImpactPer100 = +2.0 (positive = better defense)
    assert.equal(profile.defImpactPer100, 2.0);
    assert.equal(profile.topCompatibleTeammates.length, 3);
    assert.equal(profile.topCompatibleTeammates[0]?.playerId, "A");
    assert.equal(profile.topCompatibleTeammates[0]?.netPairPer100, 3.0);
    assert.equal(profile.topCompatibleTeammates[1]?.playerId, "B");
    assert.equal(profile.topCompatibleTeammates[1]?.netPairPer100, 2.0);
    // Matchup fit: F|open_fast (+2.0) - Opp1|stingy_fast (-1.0) = +3.0 pts/100
    assert.equal(profile.matchupFitPer100, 3.0);
  });
});

describe("evaluateOpenSlots coach-first solver", () => {
  it("solves 4 locked + 1 open slot and caps output to Top 3 + Keep Current baseline", () => {
    const model = makeBaseModel();
    const res = evaluateOpenSlots(
      model,
      ACTIVE_FIVE,
      ["A", "B", "C", "E"], // D is open
      OPP_FIVE,
      ["F", "G", "H", "I", "J"],
      DEFAULT_CONTEXT
    );

    // 5 candidates + 1 baseline = 6 evaluated, capped to Top 3 + 1 baseline = 4
    assert.equal(res.totalCandidatesEvaluated, 6);
    assert.equal(res.options.length, 4);
    assert.ok(res.options.some((o) => o.isBaseline));
    assert.equal(res.options.filter((o) => !o.isBaseline).length, 3);
    assert.equal(res.options[0]?.incomingPlayers[0], "F");
  });

  it("solves 3 locked + 2 open slots across C(pool, 2) and ranks Top 3", () => {
    const model = makeBaseModel();
    const res = evaluateOpenSlots(
      model,
      ACTIVE_FIVE,
      ["A", "B", "C"], // D & E open
      OPP_FIVE,
      ["F", "G", "H", "I"],
      DEFAULT_CONTEXT
    );

    // C(4, 2) = 6 + 1 baseline = 7 evaluated, capped to Top 3 + baseline = 4
    assert.equal(res.totalCandidatesEvaluated, 7);
    assert.equal(res.options.length, 4);
    assert.ok(res.options.some((o) => o.isBaseline));
    assert.equal(res.options[0]?.id, "out:D,E|in:F,G");
  });

  it("supports a bench player dragged & locked into the court with an open slot", () => {
    const model = makeBaseModel();
    // Coach dragged bench player F onto court and locked [A, B, C, F], leaving 1 open slot
    const res = evaluateOpenSlots(
      model,
      ACTIVE_FIVE,
      ["A", "B", "C", "F"],
      OPP_FIVE,
      ["E", "G", "H"], // E (unlocked original) + G, H
      DEFAULT_CONTEXT
    );

    // Candidates: [A,B,C,F,E] (1-sub), [A,B,C,F,G] (2-sub), [A,B,C,F,H] (2-sub) + baseline
    assert.equal(res.totalCandidatesEvaluated, 4);
    assert.equal(res.options.length, 4);
    const best = res.options[0]!;
    assert.equal(best.id, "out:D,E|in:F,G");
    assert.equal(best.substitutionCount, 2);
    assert.ok(best.resultingLineup.includes("F"));
    assert.ok(best.resultingLineup.includes("G"));
  });

  it("handles 5 locked players (0 open slots) both matching and differing from originalLineup", () => {
    const model = makeBaseModel();

    // Case 1: 5 locked == originalLineup -> top 3 1-player swap quick suggestions + baseline
    const sameRes = evaluateOpenSlots(
      model,
      ACTIVE_FIVE,
      ACTIVE_FIVE,
      OPP_FIVE,
      ["F", "G", "H"],
      DEFAULT_CONTEXT
    );
    assert.equal(sameRes.totalCandidatesEvaluated, 16); // 5 * 3 + 1
    assert.equal(sameRes.options.length, 4); // Top 3 + baseline
    assert.ok(sameRes.options.some((o) => o.isBaseline));

    // Case 2: 5 locked != originalLineup -> evaluates that exact custom lineup vs original
    const customFive: Lineup5 = ["A", "B", "C", "F", "G"];
    const diffRes = evaluateOpenSlots(
      model,
      ACTIVE_FIVE,
      customFive,
      OPP_FIVE,
      ["H", "I"],
      DEFAULT_CONTEXT
    );
    assert.equal(diffRes.totalCandidatesEvaluated, 2);
    assert.equal(diffRes.options.length, 2);
    const customOpt = diffRes.options.find((o) => !o.isBaseline)!;
    assert.equal(customOpt.isManual, true);
    assert.deepEqual(customOpt.resultingLineup, customFive);
    assert.equal(customOpt.substitutionCount, 2);
  });
});

describe("Win-Probability Leverage separation", () => {
  it("computes higher WP Leverage in close late games than in blowouts without altering Substitution Advantage", () => {
    const model = makeBaseModel();
    const closeLate = computeWinProbLeverage(model.winProb, 1, 60);
    const blowout = computeWinProbLeverage(model.winProb, 24, 60);

    assert.ok(closeLate.winProbCurrent > 0.5 && closeLate.winProbCurrent < 0.6);
    assert.ok(closeLate.wpLeverage > blowout.wpLeverage * 3);

    const evalClose = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      ["F"],
      { ...DEFAULT_CONTEXT, scoreMargin: 1, gameSecRemaining: 60 },
      { outgoingFilter: ["D"], outgoingExact: true, maxSubs: 1 }
    );
    const evalBlowout = evaluateSubstitutions(
      model,
      ACTIVE_FIVE,
      OPP_FIVE,
      ["F"],
      { ...DEFAULT_CONTEXT, scoreMargin: 24, gameSecRemaining: 60 },
      { outgoingFilter: ["D"], outgoingExact: true, maxSubs: 1 }
    );

    assert.ok(evalClose.wpLeverage > evalBlowout.wpLeverage);
    assert.equal(
      evalClose.options[0]!.substitutionAdvantage,
      evalBlowout.options[0]!.substitutionAdvantage
    );
  });
});

describe("input validation", () => {
  it("throws when active or opposing lineup does not have 5 distinct players", () => {
    const model = makeBaseModel();
    assert.throws(() =>
      evaluateSubstitutions(
        model,
        ["A", "B", "C", "D"],
        OPP_FIVE,
        ["F"],
        DEFAULT_CONTEXT
      )
    );
    assert.throws(() =>
      evaluateSubstitutions(
        model,
        ["A", "B", "C", "D", "D"],
        OPP_FIVE,
        ["F"],
        DEFAULT_CONTEXT
      )
    );
  });
});
