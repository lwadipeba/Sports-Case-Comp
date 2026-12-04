import type { DecisionMoment, GameContext, ModelArtifact, MomentSnapshot } from "../types/dashboard";
import { evaluateOpenSlots } from "./scoring.ts";

export function replayContext(moment: DecisionMoment, snap: MomentSnapshot): GameContext {
  const [minutes, seconds] = snap.clock.split(":").map(Number);
  const remainingSec = snap.remainingSec ?? ((minutes ?? 0) * 60 + (seconds ?? 0));
  const isHome = moment.targetTeam === moment.homeTeam;
  return {
    isHome,
    scoreMargin: (snap.homeScore - snap.awayScore) * (isHome ? 1 : -1),
    period: snap.period,
    remainingSec,
    gameSecRemaining: Math.max(0, 4 - snap.period) * 720 + remainingSec,
    recentPace: 98,
  };
}

export function compareMidgamePairs(moment: DecisionMoment, model: ModelArtifact) {
  const start = moment.snapshots[moment.momentIndex];
  const after = moment.snapshots[moment.momentIndex + 1];
  const sub = after?.subEvent;
  if (!start || start.period >= 4 || !after || after.period !== start.period ||
      after.clock !== start.clock || sub?.team !== moment.targetTeam ||
      sub.out?.length !== 2 || sub.in?.length !== 2) return null;

  const outgoing = sub.out;
  const incoming = sub.in;
  const context = replayContext(moment, start);
  const teamSide = context.isHome ? "homeLineup" : "awayLineup";
  const otherSide = context.isHome ? "awayLineup" : "homeLineup";
  const stayed = start[teamSide].filter(p => !outgoing.includes(p));
  if (stayed.length !== 3 || ![...stayed, ...incoming].every(p => after[teamSide].includes(p)) ||
      !start[otherSide].every(p => after[otherSide].includes(p))) return null;

  const pool = start.availableReserves;
  const ranking = evaluateOpenSlots(model, start[teamSide], stayed, start[otherSide],
    pool, context, { maxResults: pool.length * (pool.length - 1) / 2 });
  const pairs = ranking.options.filter(o => o.incomingPlayers.length === 2);
  const coachIndex = pairs.findIndex(o => incoming.every(p => o.incomingPlayers.includes(p)));
  const coach = pairs[coachIndex];
  const first = pairs[0];
  if (!coach || !first) return null;

  // The substitution checkpoint carries the score at the event, including any
  // free throw before it and excluding free throws after it at the same clock.
  const end = moment.snapshots.slice(moment.momentIndex + 2).find(s =>
    s.period === start.period && (s.subEvent || s.description.startsWith("End of Q")));
  if (!end) return null;
  const homePoints = end.homeScore - start.homeScore;
  const awayPoints = end.awayScore - start.awayScore;
  return {
    start, end, stayed, outgoing, coach, first, rankedPairs: pairs, coachRank: coachIndex + 1,
    pairCount: pairs.length, noClearEdge: ranking.noClearPreferredOption,
    teamStartScore: context.isHome ? start.homeScore : start.awayScore,
    opponentStartScore: context.isHome ? start.awayScore : start.homeScore,
    teamPoints: context.isHome ? homePoints : awayPoints,
    opponentPoints: context.isHome ? awayPoints : homePoints,
    opponent: context.isHome ? moment.awayTeam : moment.homeTeam,
    durationSeconds: context.remainingSec - replayContext(moment, end).remainingSec,
  };
}
