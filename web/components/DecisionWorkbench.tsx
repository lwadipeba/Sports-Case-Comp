"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  RotateCcw,
  SlidersHorizontal,
  Swords,
} from "lucide-react";
import {
  computeWinProbLeverage,
  evaluateOpenSlots,
} from "../lib/scoring";
import type {
  DecisionWorkbenchProps,
  GameContext,
  Lineup5,
  ModelArtifact,
  RosterPlayer,
  RostersArtifact,
  SubstitutionEvaluationResult,
  WorkbenchAnalysisSnapshot,
} from "../types/dashboard";
import { rankTimeoutLineups } from "../lib/timeout";
import ChemistryWeb from "./ChemistryWeb";
import CoachBoard from "./CoachBoard";
import PlayerAvatar from "./PlayerAvatar";

export interface DecisionWorkbenchComponentProps extends DecisionWorkbenchProps {
  activeSnapshotIndex?: number;
}

interface WorkbenchScenario {
  mode: "moment" | "team_preset";
  stageLabel: string;
  ourTeam: string;
  oppTeam: string;
  originalLineup: Lineup5;
  oppLineup: Lineup5;
  snapshotReserves: string[];
  isHome: boolean;
  ourScore: number;
  oppScore: number;
  period: number;
  clock: string;
  remainingSec: number;
  recentPace: number;
}

function parseClockSeconds(clock: string): number {
  const parts = clock.split(":").map((n) => Number(n));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return Math.max(0, parts[0]! * 60 + parts[1]!);
  }
  return 240;
}

function formatClock(sec: number): string {
  const clamped = Math.max(0, Math.round(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatSigned(val: number, decimals = 1): string {
  const rounded = Number(val.toFixed(decimals));
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(decimals)}`;
}

function pickTeamDefaultLineup(
  rosters: RostersArtifact,
  team: string
): { lineup: Lineup5; reserves: string[] } {
  const players = [...(rosters[team] ?? [])].sort((a, b) => {
    if (a.defaultStarter !== b.defaultStarter) return a.defaultStarter ? -1 : 1;
    if (b.starts !== a.starts) return b.starts - a.starts;
    return b.possessions - a.possessions;
  });

  const ids = players.map((p) => p.id);
  return {
    lineup: ids.slice(0, 5) as Lineup5,
    reserves: ids.slice(5),
  };
}

function momentPickerKey(moment: DecisionWorkbenchProps["activeMoment"]) {
  return `moment:${moment.gameId}:${moment.targetTeam}:${moment.title}`;
}

function scenarioFromMoment(
  moment: DecisionWorkbenchProps["activeMoment"],
  snapshotIndex: number
): WorkbenchScenario {
  const safeIdx = Math.min(
    Math.max(0, snapshotIndex),
    Math.max(0, moment.snapshots.length - 1)
  );
  const snap = moment.snapshots[safeIdx]!;
  const isHome = moment.targetTeam === moment.homeTeam;
  const ourTeam = moment.targetTeam;
  const oppTeam = isHome ? moment.awayTeam : moment.homeTeam;
  const originalLineup = (isHome ? snap.homeLineup : snap.awayLineup) as Lineup5;
  const oppLineup = (isHome ? snap.awayLineup : snap.homeLineup) as Lineup5;
  const ourScore = isHome ? snap.homeScore : snap.awayScore;
  const oppScore = isHome ? snap.awayScore : snap.homeScore;

  const onCourtSet = new Set(originalLineup);
  const seen = new Set<string>();
  const snapshotReserves: string[] = [];
  for (const r of snap.availableReserves) {
    if (!onCourtSet.has(r) && !seen.has(r)) {
      seen.add(r);
      snapshotReserves.push(r);
    }
  }
  return {
    mode: "moment",
    stageLabel: moment.stage,
    ourTeam,
    oppTeam,
    originalLineup,
    oppLineup,
    snapshotReserves,
    isHome,
    ourScore,
    oppScore,
    period: snap.period,
    clock: snap.clock,
    remainingSec: snap.remainingSec ?? parseClockSeconds(snap.clock),
    recentPace: 98,
  };
}

function scenarioFromTeamPreset(
  team: string,
  rosters: RostersArtifact
): WorkbenchScenario {
  const oppTeam = team === "OKC" ? "BOS" : "OKC";
  const our = pickTeamDefaultLineup(rosters, team);
  const opp = pickTeamDefaultLineup(rosters, oppTeam);
  return {
    mode: "team_preset",
    stageLabel: `${team} Opening Rotation`,
    ourTeam: team,
    oppTeam,
    originalLineup: our.lineup,
    oppLineup: opp.lineup,
    snapshotReserves: our.reserves,
    isHome: true,
    ourScore: 98,
    oppScore: 100,
    period: 4,
    clock: "04:00",
    remainingSec: 240,
    recentPace: 98,
  };
}

function buildContext(s: WorkbenchScenario): GameContext {
  const remainingRegPeriods = Math.max(0, 4 - s.period);
  const gameSecRemaining =
    s.period >= 5 ? 0 : remainingRegPeriods * 720 + s.remainingSec;
  return {
    isHome: s.isHome,
    scoreMargin: s.ourScore - s.oppScore,
    period: s.period,
    remainingSec: s.remainingSec,
    gameSecRemaining,
    recentPace: s.recentPace,
  };
}

function runOpenSlotEvaluation(
  model: ModelArtifact,
  scenario: WorkbenchScenario,
  slots: Array<string | null>,
  injuredIds: Set<string>
): SubstitutionEvaluationResult {
  const context = buildContext(scenario);
  const lockedPlayers = slots.filter((p): p is string => p !== null);
  const lockedSet = new Set(lockedPlayers);
  const openCount = 5 - lockedPlayers.length;

  const rawPool: string[] = [];
  const seen = new Set<string>();
  for (const id of scenario.snapshotReserves) {
    if (!lockedSet.has(id) && !injuredIds.has(id) && !seen.has(id)) {
      seen.add(id);
      rawPool.push(id);
    }
  }
  for (const id of scenario.originalLineup) {
    if (!lockedSet.has(id) && !injuredIds.has(id) && !seen.has(id)) {
      seen.add(id);
      rawPool.push(id);
    }
  }

  const poolLimit = openCount >= 3 ? 10 : rawPool.length;
  const candidatePool = rawPool.slice(0, poolLimit);

  return evaluateOpenSlots(
    model,
    scenario.originalLineup,
    lockedPlayers,
    scenario.oppLineup,
    candidatePool,
    context,
    { maxResults: 3 }
  );
}

export default function DecisionWorkbench({
  model,
  rosters,
  moments,
  activeMoment,
  activeSnapshotIndex,
  onSelectMoment,
  onAnalysisSnapshot,
  onOpenDeepBreakdown,
}: DecisionWorkbenchComponentProps) {
  const [gameTools, setGameTools] = useState(false);
  const effectiveSnapIdx = activeSnapshotIndex ?? activeMoment.momentIndex;

  const historical = useMemo(() => scenarioFromMoment(activeMoment, effectiveSnapIdx), [activeMoment, effectiveSnapIdx]);
  const [scenario, setScenario] = useState<WorkbenchScenario>(historical);
  const [slots, setSlots] = useState<Array<string | null>>([...historical.originalLineup]);
  const [chemistryChoice, setChemistryChoice] = useState("");
  const [injuredIds, setInjuredIds] = useState<Set<string>>(() => new Set());
  const [pickerValue, setPickerValue] = useState<string>(
    momentPickerKey(activeMoment)
  );

  // Game situation and opponent controls
  const [oppDrawerOpen, setOppDrawerOpen] = useState(false);
  const [contextDrawerOpen, setContextDrawerOpen] = useState(true);

  const evalResult = useMemo(
    () => runOpenSlotEvaluation(model, scenario, slots, injuredIds),
    [model, scenario, slots, injuredIds]
  );
  // Sync when parent switches activeMoment / snapshotIndex
  useEffect(() => {
    setScenario(historical);
    setSlots([...historical.originalLineup]);
    setInjuredIds(new Set());
    setPickerValue(momentPickerKey(activeMoment));

  }, [activeMoment, historical]);

  const allTeams = useMemo(() => Object.keys(rosters).sort(), [rosters]);

  const playerLookup = useMemo(() => {
    const map = new Map<string, RosterPlayer>();
    for (const list of Object.values(rosters)) {
      for (const p of list) map.set(p.id, p);
    }
    return map;
  }, [rosters]);

  const context = useMemo(() => buildContext(scenario), [scenario]);
  const liveWp = useMemo(
    () =>
      computeWinProbLeverage(
        model.winProb,
        context.scoreMargin,
        context.gameSecRemaining
      ),
    [model.winProb, context.scoreMargin, context.gameSecRemaining]
  );

  const selectedOption = evalResult.options.find(option => !option.isBaseline) ?? evalResult.baseline;

  const lockedPlayers = useMemo(
    () => slots.filter((p): p is string => p !== null),
    [slots]
  );
  const fullTeamRoster = useMemo(() => {
    const lockedSet = new Set(lockedPlayers);
    const eligible = new Set([...scenario.originalLineup, ...scenario.snapshotReserves]);
    const list = (rosters[scenario.ourTeam] ?? []).filter(p => eligible.has(p.id));
    const seen = new Set(list.map((p) => p.id));
    for (const rId of [...scenario.originalLineup, ...scenario.snapshotReserves]) {
      if (!seen.has(rId)) {
        seen.add(rId);
        list.push({
          id: rId,
          name: rId,
          team: scenario.ourTeam,
          gamesPlayed: 0,
          starts: 0,
          reserveGames: 0,
          possessions: model.playerPossessions[rId] ?? 0,
          ppgPer36: 0,
          roleHint: "Rotation Player",
          defaultStarter: false,
        });
      }
    }

    return list.sort((a, b) => {
      const aInj = injuredIds.has(a.id) ? 2 : lockedSet.has(a.id) ? 0 : 1;
      const bInj = injuredIds.has(b.id) ? 2 : lockedSet.has(b.id) ? 0 : 1;
      if (aInj !== bInj) return aInj - bInj;
      return b.possessions - a.possessions;
    });
  }, [rosters, scenario, lockedPlayers, injuredIds, model.playerPossessions]);

  // Build snapshot object for Deep Breakdown tab
  const currentAnalysisSnapshot: WorkbenchAnalysisSnapshot = useMemo(() => {
    const activeLineup = (
      lockedPlayers.length === 5
        ? lockedPlayers
        : selectedOption.resultingLineup
    ) as Lineup5;
    return {
      scenario: {
        stageLabel: scenario.stageLabel,
        ourTeam: scenario.ourTeam,
        oppTeam: scenario.oppTeam,
        isHome: scenario.isHome,
        ourScore: scenario.ourScore,
        oppScore: scenario.oppScore,
        period: scenario.period,
        clock: scenario.clock,
        originalLineup: scenario.originalLineup,
        oppLineup: scenario.oppLineup,
      },
      evaluation: evalResult,
      selectedOption,
      inspectedPlayerId: null,
      inspectedProfile: null,
      activeLineup,
    };
  }, [
    lockedPlayers,
    selectedOption,
    scenario,
    evalResult,

  ]);

  useEffect(() => {
    onAnalysisSnapshot?.(currentAnalysisSnapshot);
  }, [currentAnalysisSnapshot, onAnalysisSnapshot]);

  const handleAssignPlayerToSlot = useCallback(
    (playerId: string, targetSlotIdx: number) => {
      if (injuredIds.has(playerId)) return;
      setSlots((prev) => {
        const next = [...prev];
        const oldIdx = next.indexOf(playerId);
        if (oldIdx >= 0 && oldIdx !== targetSlotIdx) {
          next[oldIdx] = prev[targetSlotIdx] ?? null;
        }
        next[targetSlotIdx] = playerId;
        return next;
      });

    },
    [injuredIds]
  );

  // Handlers
  const handleMomentOrTeamPick = (val: string) => {
    setPickerValue(val);
    if (val.startsWith("moment:")) {
      const momentIdx = moments.findIndex(m => momentPickerKey(m) === val);
      const target = momentIdx >= 0 ? moments[momentIdx] : undefined;
      if (target) {
        onSelectMoment(momentIdx, target.momentIndex);
      }
      return;
    }
    if (val.startsWith("team:")) {
      const team = val.slice("team:".length);
      const nextScenario = scenarioFromTeamPreset(team, rosters);
      const nextSlots: Array<string | null> = [...nextScenario.originalLineup];

      setScenario(nextScenario);
      setSlots(nextSlots);
      setInjuredIds(new Set());

    }
  };

  const handleSitSlot = (slotIdx: number) => {
    setSlots((prev) => {
      const next = [...prev];
      next[slotIdx] = null;
      return next;
    });

  };

  const handleToggleInjured = (playerId: string) => {
    const willBeInjured = !injuredIds.has(playerId);
    setInjuredIds((prev) => {
      const next = new Set(prev);
      if (willBeInjured) next.add(playerId);
      else next.delete(playerId);
      return next;
    });
    if (willBeInjured) {
      setSlots((prev) => prev.map((p) => (p === playerId ? null : p)));
    }

  };

  const handleResetCourt = () => {
    const reset =
      scenario.mode === "moment"
        ? scenarioFromMoment(activeMoment, effectiveSnapIdx)
        : scenarioFromTeamPreset(scenario.ourTeam, rosters);
    const resetSlots: Array<string | null> = [...reset.originalLineup];

    setScenario(reset);
    setSlots(resetSlots);
    setInjuredIds(new Set());

  };

  const handleSwitchTeam = (side: "our" | "opp", newTeam: string) => {
    const picked = pickTeamDefaultLineup(rosters, newTeam);
    setScenario((prev) => {
      const next: WorkbenchScenario = {
        ...prev,
        mode: "team_preset",
        stageLabel: `${side === "our" ? newTeam : prev.ourTeam} vs ${side === "opp" ? newTeam : prev.oppTeam}`,
        ourTeam: side === "our" ? newTeam : prev.ourTeam,
        oppTeam: side === "opp" ? newTeam : prev.oppTeam,
        originalLineup: side === "our" ? picked.lineup : prev.originalLineup,
        oppLineup: side === "opp" ? picked.lineup : prev.oppLineup,
        snapshotReserves: side === "our" ? picked.reserves : prev.snapshotReserves,
      };
      if (side === "our") {
        setSlots([...picked.lineup]);
        setInjuredIds(new Set());
      }
      return next;
    });

  };

  const handleSwapOpponentSlot = (slotIdx: number, newPlayerId: string) => {
    setScenario((prev) => {
      if (prev.oppLineup.includes(newPlayerId)) return prev;
      const nextOpp = [...prev.oppLineup] as Lineup5;
      nextOpp[slotIdx] = newPlayerId;
      return { ...prev, oppLineup: nextOpp };
    });

  };

  const oppRosterOptions = rosters[scenario.oppTeam] ?? [];
  const bench = useMemo(() => fullTeamRoster.filter(p => !slots.includes(p.id) && !injuredIds.has(p.id)), [fullTeamRoster, slots, injuredIds]);
  const analyze = useCallback(() => rankTimeoutLineups(model, scenario.originalLineup, slots,
    bench.map(p => p.id), scenario.oppLineup, context), [model, scenario, slots, bench, context]);
  const historicalState = scenario.mode === "moment" && !injuredIds.size &&
    scenario.period === historical.period && scenario.remainingSec === historical.remainingSec &&
    scenario.ourScore === historical.ourScore && scenario.oppScore === historical.oppScore &&
    slots.every((id, i) => id === historical.originalLineup[i]) &&
    scenario.oppLineup.every((id, i) => id === historical.oppLineup[i]);
  function openTools(choiceId = "") {
    setChemistryChoice(choiceId);
    setGameTools(true);
  }
  return <>
    <div hidden={gameTools}>
    <CoachBoard
      key={scenario.ourTeam + pickerValue}
      team={scenario.ourTeam} opponent={scenario.oppTeam}
      score={scenario.ourScore} opponentScore={scenario.oppScore}
      period={scenario.period} clock={scenario.clock} stage={scenario.stageLabel}
      slots={slots} historical={historicalState} evaluation={evalResult}
      bench={bench} roster={fullTeamRoster} injured={injuredIds}
      opponentFive={scenario.oppLineup} opponentRoster={oppRosterOptions}
      onOpponentChange={handleSwapOpponentSlot}
      onBench={handleSitSlot} onInjuryChange={handleToggleInjured}
      onAnalyze={analyze}
      onApply={lineup => setSlots([...lineup])}
      onAssign={handleAssignPlayerToSlot} onReset={handleResetCourt}
      onSettings={openTools}
      onDetails={() => onOpenDeepBreakdown?.(currentAnalysisSnapshot)}
    />
    </div>
    {gameTools && <section aria-label="Game tools" className="space-y-4">
      <h1 className="text-2xl font-semibold">Game tools</h1>
      <button className="quiet-button" onClick={() => setGameTools(false)}>← Back to lineup board</button>
      {chemistryChoice && <ChemistryWeb analyze={analyze} initialChoice={chemistryChoice} model={model} roster={fullTeamRoster}/>}
      {/* Game setup */}
      <section className="arena-bento rounded-bento p-3 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="timeout-moment-picker" className="sr-only">
              Select Game Moment or NBA Team
            </label>
            <select
              id="timeout-moment-picker"
              value={pickerValue}
              onChange={(e) => handleMomentOrTeamPick(e.target.value)}
              className="max-w-full rounded-xl border border-arena-border-cyan bg-[#0b1222] px-3 py-2 text-xs font-bold text-ink-primary focus:border-cyan-soft focus:outline-none sm:min-w-[300px]"
            >
              <optgroup label={`Marquee Playoffs & Cup (${moments.length})`}>
                {moments.map((m) => (
                  <option key={momentPickerKey(m)} value={momentPickerKey(m)}>
                    {m.stage} — {m.title}
                  </option>
                ))}
              </optgroup>
              <optgroup label={`All ${allTeams.length} Teams (Opening Rotation)`}>
                {allTeams.map((team) => (
                  <option key={team} value={`team:${team}`}>
                    {team} — Auto-Populated Lineup vs {team === "OKC" ? "BOS" : "OKC"}
                  </option>
                ))}
              </optgroup>
            </select>

            <button
              type="button"
              onClick={() => {
                setOppDrawerOpen((v) => !v);
                setContextDrawerOpen(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                oppDrawerOpen
                  ? "border-amber-court/70 bg-amber-court/20 text-amber-warm shadow-glow-amber"
                  : "border-amber-court/35 bg-[#0b1222]/85 text-amber-warm hover:border-amber-court/60"
              }`}
            >
              <Swords className="h-3.5 w-3.5" />
              vs {scenario.oppTeam} Lineup (5)
              {oppDrawerOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setContextDrawerOpen((v) => !v);
                setOppDrawerOpen(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                contextDrawerOpen
                  ? "border-cyan-glow/70 bg-cyan-glow/20 text-cyan-soft shadow-glow-cyan"
                  : "border-arena-border-strong bg-[#0b1222]/85 text-ink-secondary hover:border-cyan-glow/50 hover:text-ink-primary"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Game situation
              {contextDrawerOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-arena-border bg-[#0b1222]/90 px-3 py-1.5 text-xs">
              <span className="font-extrabold text-cyan-soft">
                {scenario.ourTeam} {scenario.ourScore}
              </span>
              <span className="text-ink-muted">—</span>
              <span className="font-extrabold text-amber-warm">
                {scenario.oppScore} {scenario.oppTeam}
              </span>
              <span className="h-3.5 w-px bg-arena-border" />
              <span className="tabular-nums font-bold text-ink-primary">
                {scenario.period >= 5 ? "OT" : `Q${scenario.period}`} · {scenario.clock}
              </span>
            </div>

            <div
              title="Contextual stakes indicator only — never merged into Compatibility Lift"
              className="hidden items-center gap-1.5 rounded-xl border border-arena-border bg-[#0b1222]/90 px-3 py-1.5 text-xs sm:flex"
            >
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                WP Leverage
              </span>
              <span className="tabular-nums font-bold text-ink-primary">
                +{(liveWp.wpLeverage * 100).toFixed(1)}% / +2
              </span>
            </div>
          </div>
        </div>

        {/* Collapsed Drawer 1: vs [OPP] Lineup (5) */}
        {oppDrawerOpen && (
          <div className="mt-3 border-t border-arena-border pt-3">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-warm">
                Opposing Lineup ({scenario.oppTeam}) — Feeds Defensive &amp; Style Matchup Model
              </span>
              <label className="flex items-center gap-2 text-xs text-ink-secondary">
                Opponent Team:
                <select
                  value={scenario.oppTeam}
                  onChange={(e) => handleSwitchTeam("opp", e.target.value)}
                  className="rounded-lg border border-amber-court/40 bg-[#0b1222] px-2.5 py-1 text-xs font-semibold text-ink-primary"
                >
                  {allTeams.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-5">
              {scenario.oppLineup.map((oppId, idx) => {
                const oppMeta = playerLookup.get(oppId);
                return (
                  <div
                    key={`opp-slot-${idx}`}
                    className="flex items-center gap-2 rounded-xl border border-amber-court/30 bg-[#0b1222]/85 p-2"
                  >
                    <PlayerAvatar
                      nbaId={oppMeta?.nbaId}
                      team={scenario.oppTeam}
                      name={oppId}
                      size="xs"
                      status="opponent"
                    />
                    <select
                      aria-label={`Opponent slot ${idx + 1}`}
                      value={oppId}
                      onChange={(e) => handleSwapOpponentSlot(idx, e.target.value)}
                      className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-ink-primary focus:outline-none"
                    >
                      {!oppRosterOptions.some((p) => p.id === oppId) && (
                        <option value={oppId}>{oppId}</option>
                      )}
                      {oppRosterOptions.map((p) => (
                        <option
                          key={p.id}
                          value={p.id}
                          disabled={scenario.oppLineup.includes(p.id) && p.id !== oppId}
                        >
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Collapsed Drawer 2: Game situation */}
        {contextDrawerOpen && (
          <div className="mt-3 grid gap-3 border-t border-arena-border pt-3 sm:grid-cols-5">
            <label className="text-[11px] font-medium text-ink-muted">
              Our Team
              <select
                value={scenario.ourTeam}
                onChange={(e) => handleSwitchTeam("our", e.target.value)}
                className="mt-1 w-full rounded-lg border border-arena-border bg-[#0b1222] px-2.5 py-1.5 text-xs font-semibold text-ink-primary"
              >
                {allTeams.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-[11px] font-medium text-ink-muted">
              Quarter
              <select
                value={scenario.period}
                onChange={(e) => {
                  const p = Number(e.target.value);
                  setScenario((prev) => ({ ...prev, period: p }));

                }}
                className="mt-1 w-full rounded-lg border border-arena-border bg-[#0b1222] px-2.5 py-1.5 text-xs font-semibold text-ink-primary"
              >
                <option value={1}>Q1</option>
                <option value={2}>Q2</option>
                <option value={3}>Q3</option>
                <option value={4}>Q4</option>
                <option value={5}>OT</option>
              </select>
            </label>

            <label className="text-[11px] font-medium text-ink-muted">
              Clock (sec)
              <input
                type="number"
                min={0}
                max={720}
                step={15}
                value={scenario.remainingSec}
                onChange={(e) => {
                  const sec = Math.min(720, Math.max(0, Number(e.target.value) || 0));
                  setScenario((prev) => ({
                    ...prev,
                    remainingSec: sec,
                    clock: formatClock(sec),
                  }));

                }}
                className="mt-1 w-full rounded-lg border border-arena-border bg-[#0b1222] px-2.5 py-1.5 tabular-nums text-xs font-semibold text-ink-primary"
              />
            </label>

            <label className="text-[11px] font-medium text-ink-muted">
              Margin ({formatSigned(scenario.ourScore - scenario.oppScore, 0)})
              <input
                type="range"
                min={-15}
                max={15}
                value={scenario.ourScore - scenario.oppScore}
                onChange={(e) => {
                  const margin = Number(e.target.value);
                  setScenario((prev) => ({
                    ...prev,
                    ourScore: prev.oppScore + margin,
                  }));

                }}
                className="mt-2.5 w-full accent-cyan-400"
              />
            </label>

            <div className="flex items-end">
              <button
                type="button"
                onClick={handleResetCourt}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-arena-border-strong bg-arena-elevated px-3 py-1.5 text-xs font-semibold text-ink-primary transition hover:border-cyan-glow/50 hover:text-cyan-soft"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Moment
              </button>
            </div>
          </div>
        )}
      </section>
      {!chemistryChoice && <ChemistryWeb analyze={analyze} initialChoice="" model={model} roster={fullTeamRoster}/>}
    </section>}
  </>;
}
