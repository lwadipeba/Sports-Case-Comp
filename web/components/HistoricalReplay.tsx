"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  GitCommitHorizontal,
  Play,
  Shield,
  Users,
} from "lucide-react";
import type {
  DecisionMoment,
  ModelArtifact,
  MomentSnapshot,
} from "../types/dashboard";
import { evaluateLineup } from "../lib/scoring";

import { compareMidgamePairs, replayContext } from "../lib/replayComparison";
import ReplayPairComparison from "./ReplayPairComparison";

interface HistoricalReplayProps {
  moments: DecisionMoment[];
  model: ModelArtifact;
  selectedMomentIndex: number;
  onSelectMomentIndex: (index: number) => void;
  onSendToWorkbench: (momentIndex: number, snapshotIndex: number) => void;
}

function getTargetWinProb(moment: DecisionMoment, snap: MomentSnapshot): number {
  return moment.targetTeam === moment.homeTeam ? snap.wpHome : 1 - snap.wpHome;
}

function getTargetMargin(moment: DecisionMoment, snap: MomentSnapshot): number {
  return moment.targetTeam === moment.homeTeam
    ? snap.homeScore - snap.awayScore
    : snap.awayScore - snap.homeScore;
}

function formatSubSummary(snap: MomentSnapshot): string {
  if (!snap.subEvent) return "";
  const outPlayers = snap.subEvent.out ?? snap.subEvent.left ?? [];
  const inPlayers = snap.subEvent.in ?? snap.subEvent.entered ?? [];
  if (outPlayers.length === 0 && inPlayers.length === 0) {
    return snap.subEvent.summary ?? "";
  }
  return `${snap.subEvent.team}: OUT ${outPlayers.join(", ")} → IN ${inPlayers.join(", ")}`;
}

export default function HistoricalReplay({
  moments,
  model,
  selectedMomentIndex,
  onSelectMomentIndex,
  onSendToWorkbench,
}: HistoricalReplayProps) {
  const safeMomentIdx =
    selectedMomentIndex >= 0 && selectedMomentIndex < moments.length
      ? selectedMomentIndex
      : 0;
  const activeMoment = moments[safeMomentIdx];

  const [snapshotByMoment, setSnapshotByMoment] = useState<Record<string, number>>({});
  const [showAllMoments, setShowAllMoments] = useState(false);

  const marqueeMoments = useMemo(
    () => moments.map((m, idx) => ({ m, idx })).filter(({ m }) => m.isMarquee),
    [moments]
  );

  const displayedMoments = useMemo(() => {
    if (showAllMoments || marqueeMoments.length === 0) {
      return moments.map((m, idx) => ({ m, idx }));
    }
    return marqueeMoments;
  }, [moments, marqueeMoments, showAllMoments]);

  const activeSnapIdx = useMemo(() => {
    if (!activeMoment) return 0;
    const stored = snapshotByMoment[safeMomentIdx];
    const candidate = stored ?? activeMoment.momentIndex;
    return Math.min(Math.max(0, candidate), Math.max(0, activeMoment.snapshots.length - 1));
  }, [activeMoment, safeMomentIdx, snapshotByMoment]);

  const setActiveSnapIdx = (idx: number) => {
    if (!activeMoment) return;
    const clamped = Math.min(Math.max(0, idx), activeMoment.snapshots.length - 1);
    setSnapshotByMoment((prev) => ({ ...prev, [safeMomentIdx]: clamped }));
  };

  const activeSnap = activeMoment?.snapshots[activeSnapIdx];

  const lineupBreakdown = useMemo(() => {
    if (!activeMoment || !activeSnap) return null;
    const isHome = activeMoment.targetTeam === activeMoment.homeTeam;
    const ourLineup = isHome ? activeSnap.homeLineup : activeSnap.awayLineup;
    const oppLineup = isHome ? activeSnap.awayLineup : activeSnap.homeLineup;
    return evaluateLineup(model, ourLineup, oppLineup, replayContext(activeMoment, activeSnap));
  }, [activeMoment, activeSnap, model]);

  const pairComparison = useMemo(() =>
    activeMoment && activeSnapIdx === activeMoment.momentIndex
      ? compareMidgamePairs(activeMoment, model) : null,
    [activeMoment, activeSnapIdx, model]
  );

  if (!activeMoment || !activeSnap) {
    return (
      <div className="arena-bento rounded-bento p-10 text-center text-ink-secondary">
        No curated historical Decision Moments found in <code>moments.json</code>.
      </div>
    );
  }

  const isTargetHome = activeMoment.targetTeam === activeMoment.homeTeam;
  const ourLineup = isTargetHome ? activeSnap.homeLineup : activeSnap.awayLineup;
  const oppLineup = isTargetHome ? activeSnap.awayLineup : activeSnap.homeLineup;
  const targetWp = getTargetWinProb(activeMoment, activeSnap);
  const targetMargin = getTargetMargin(activeMoment, activeSnap);

  // SVG Timeline geometry
  const svgW = 860;
  const svgH = 240;
  const padL = 46;
  const padR = 46;
  const padT = 22;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const snaps = activeMoment.snapshots;
  const n = snaps.length;

  const xFor = (i: number) =>
    n <= 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW;
  const yForWp = (wp: number) => padT + (1 - Math.min(1, Math.max(0, wp))) * plotH;

  const margins = snaps.map((s) => getTargetMargin(activeMoment, s));
  const maxAbsMargin = Math.max(12, ...margins.map((m) => Math.abs(m)));
  const yForMargin = (m: number) =>
    padT + ((maxAbsMargin - m) / (2 * maxAbsMargin)) * plotH;

  const wpPath = snaps
    .map((s, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yForWp(getTargetWinProb(activeMoment, s)).toFixed(1)}`)
    .join(" ");

  const wpAreaPath =
    snaps.length > 0
      ? `${wpPath} L ${xFor(n - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xFor(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";

  const marginPath = snaps
    .map((s, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yForMargin(getTargetMargin(activeMoment, s)).toFixed(1)}`)
    .join(" ");

  return (
    <div className="space-y-6">
      {/* Game Selector Bar + Compact Marquee Grid */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-soft">
            {showAllMoments ? `All ${moments.length} Team Moments` : `Marquee Playoffs & Cup (${marqueeMoments.length})`}
          </span>
          <button
            type="button"
            onClick={() => setShowAllMoments((v) => !v)}
            className="rounded-full border border-arena-border bg-arena-elevated/80 px-3 py-1 text-[11px] font-medium text-ink-secondary transition hover:border-arena-border-cyan hover:text-ink-primary"
          >
            {showAllMoments ? `Show Marquee ${marqueeMoments.length} Only` : `Browse All ${moments.length} Moments`}
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs text-ink-secondary">
          <span className="text-ink-muted">Jump to Team/Game:</span>
          <select
            value={safeMomentIdx}
            onChange={(e) => onSelectMomentIndex(Number(e.target.value))}
            className="rounded-xl border border-arena-border bg-arena-elevated px-3 py-1.5 text-xs font-medium text-ink-primary outline-none transition focus:border-cyan-glow"
          >
            {moments.map((m, idx) => (
              <option key={idx} value={idx}>
                [{m.targetTeam}] {m.title} ({m.stage})
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {displayedMoments.map(({ m: moment, idx }) => {
          const isSelected = idx === safeMomentIdx;
          const decisionSnap = moment.snapshots[moment.momentIndex];
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onSelectMomentIndex(idx)}
              className={`group rounded-2xl p-4 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-glow ${
                isSelected
                  ? "arena-bento-cyan -translate-y-0.5"
                  : "arena-bento hover:-translate-y-0.5 hover:border-arena-border-strong"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-arena-border bg-arena-elevated/80 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-cyan-soft">
                  {moment.stage}
                </span>
                <span className="tabular-nums text-xs text-ink-muted">{moment.date}</span>
              </div>
              <p className="mt-2.5 text-sm font-semibold text-ink-primary">
                {moment.title}
              </p>
              <div className="mt-2 flex items-center justify-between text-xs text-ink-secondary">
                <span>
                  Target:{" "}
                  <strong className="font-semibold text-cyan-glow">
                    {moment.targetTeam}
                  </strong>
                </span>
                {decisionSnap && (
                  <span className="tabular-nums text-ink-muted">
                    Q{decisionSnap.period} · {decisionSnap.clock} · Lev{" "}
                    {(decisionSnap.wpLeverage * 100).toFixed(1)}%
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {pairComparison && (
        <ReplayPairComparison key={safeMomentIdx} team={activeMoment.targetTeam} result={pairComparison} />
      )}

      {/* Interactive SVG Timeline */}
      <section className="arena-bento rounded-bento p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-arena-border pb-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-soft">
                Historical Replay Timeline
              </span>
              <span className="rounded-full border border-arena-border bg-arena-elevated px-2 py-0.5 tabular-nums text-[11px] text-ink-secondary">
                {snaps.length} Checkpoints
              </span>
            </div>
            <h2 className="mt-1 text-lg font-bold text-ink-primary sm:text-xl">
              {activeMoment.title}{" "}
              <span className="text-sm font-normal text-ink-secondary">
                ({activeMoment.targetTeam} perspective)
              </span>
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveSnapIdx(activeSnapIdx - 1)}
              disabled={activeSnapIdx === 0}
              className="inline-flex items-center gap-1 rounded-xl border border-arena-border bg-arena-elevated px-3 py-1.5 text-xs font-medium text-ink-primary transition hover:border-arena-border-cyan disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <button
              type="button"
              onClick={() => setActiveSnapIdx(activeMoment.momentIndex)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-arena-border-amber bg-amber-court/10 px-3 py-1.5 text-xs font-semibold text-amber-warm transition hover:bg-amber-court/20"
            >
              <Flame className="h-3.5 w-3.5" />
              Jump to Decision Moment (#{activeMoment.momentIndex + 1})
            </button>
            <button
              type="button"
              onClick={() => setActiveSnapIdx(activeSnapIdx + 1)}
              disabled={activeSnapIdx >= snaps.length - 1}
              className="inline-flex items-center gap-1 rounded-xl border border-arena-border bg-arena-elevated px-3 py-1.5 text-xs font-medium text-ink-primary transition hover:border-arena-border-cyan disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Legend */}
        <div className="mt-4 flex flex-wrap items-center gap-5 text-xs text-ink-secondary">
          <span className="inline-flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-cyan-glow shadow-glow-cyan" />
            {activeMoment.targetTeam} Win Probability (%)
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-0.5 w-4 bg-amber-court" />
            Score Margin ({activeMoment.targetTeam} − Opp)
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-2.5 w-2.5 rotate-45 border border-cyan-soft bg-arena-bg" />
            Recorded Substitution Event
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-amber-warm bg-amber-court" />
            Curated Decision Moment
          </span>
        </div>

        <div className="mt-3 overflow-x-auto">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="h-60 w-full min-w-[640px] select-none"
            role="img"
            aria-label="Win probability and score margin historical timeline"
          >
            <defs>
              <linearGradient id="wpAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {/* Horizontal grid lines (25%, 50%, 75%) */}
            {[0.25, 0.5, 0.75].map((pct) => {
              const y = yForWp(pct);
              return (
                <g key={pct}>
                  <line
                    x1={padL}
                    x2={svgW - padR}
                    y1={y}
                    y2={y}
                    stroke="rgba(148,163,184,0.14)"
                    strokeDasharray={pct === 0.5 ? "4 4" : "2 4"}
                  />
                  <text
                    x={padL - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-ink-muted text-[10px] tabular-nums"
                  >
                    {Math.round(pct * 100)}%
                  </text>
                </g>
              );
            })}

            {/* Right axis margin ticks */}
            {[-maxAbsMargin, 0, maxAbsMargin].map((m) => {
              const y = yForMargin(m);
              return (
                <text
                  key={m}
                  x={svgW - padR + 8}
                  y={y + 4}
                  textAnchor="start"
                  className="fill-amber-warm/80 text-[10px] tabular-nums"
                >
                  {m > 0 ? `+${m}` : m}
                </text>
              );
            })}

            {/* WP area & curve */}
            {wpAreaPath && <path d={wpAreaPath} fill="url(#wpAreaGrad)" />}
            {marginPath && (
              <path
                d={marginPath}
                fill="none"
                stroke="#F97316"
                strokeWidth="1.75"
                strokeDasharray="5 3"
                opacity="0.85"
              />
            )}
            {wpPath && (
              <path
                d={wpPath}
                fill="none"
                stroke="#38BDF8"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            )}

            {/* Selected cursor vertical line */}
            <line
              x1={xFor(activeSnapIdx)}
              x2={xFor(activeSnapIdx)}
              y1={padT}
              y2={padT + plotH}
              stroke="rgba(92,225,230,0.45)"
              strokeWidth="1.5"
            />

            {/* Checkpoint nodes */}
            {snaps.map((snap, idx) => {
              const cx = xFor(idx);
              const cy = yForWp(getTargetWinProb(activeMoment, snap));
              const isCurrent = idx === activeSnapIdx;
              const isDecision = idx === activeMoment.momentIndex;
              const hasSub = Boolean(snap.subEvent);

              return (
                <g
                  key={`${snap.period}-${snap.clock}-${idx}`}
                  onClick={() => setActiveSnapIdx(idx)}
                  className="cursor-pointer"
                >
                  {/* Invisible hit target */}
                  <circle cx={cx} cy={cy} r={12} fill="transparent" />

                  {hasSub && (
                    <rect
                      x={cx - 3.5}
                      y={padT + plotH + 8}
                      width={7}
                      height={7}
                      transform={`rotate(45 ${cx} ${padT + plotH + 11.5})`}
                      fill={
                        snap.subEvent?.team === activeMoment.targetTeam
                          ? "#5CE1E6"
                          : "#FB923C"
                      }
                      opacity={0.9}
                    />
                  )}

                  {isDecision && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={9}
                      fill="rgba(249,115,22,0.18)"
                      stroke="#FB923C"
                      strokeWidth="1.5"
                    />
                  )}

                  <circle
                    cx={cx}
                    cy={cy}
                    r={isCurrent ? 5.5 : hasSub ? 3.8 : 2.5}
                    fill={
                      isCurrent
                        ? "#5CE1E6"
                        : isDecision
                        ? "#F97316"
                        : hasSub
                        ? "#38BDF8"
                        : "#94A3B8"
                    }
                    stroke="#0B111E"
                    strokeWidth="1.5"
                  />

                  {(isCurrent || isDecision || idx === 0 || idx === n - 1) && (
                    <text
                      x={cx}
                      y={svgH - 4}
                      textAnchor="middle"
                      className={`text-[10px] tabular-nums ${
                        isCurrent ? "fill-cyan-soft font-semibold" : "fill-ink-muted"
                      }`}
                    >
                      Q{snap.period} {snap.clock}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Scrubber range slider */}
        <div className="mt-2 flex items-center gap-3">
          <span className="tabular-nums text-xs text-ink-muted">
            #{activeSnapIdx + 1}/{snaps.length}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0, snaps.length - 1)}
            value={activeSnapIdx}
            onChange={(e) => setActiveSnapIdx(Number(e.target.value))}
            aria-label="Replay checkpoint slider"
            className="h-1.5 w-full cursor-pointer accent-cyan-glow"
          />
        </div>
      </section>

      {/* Selected Checkpoint Detail + Send to Workbench CTA */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Checkpoint State + CTA */}
        <section className="arena-bento-cyan rounded-bento p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-cyan-soft">
                <Clock className="h-3.5 w-3.5" />
                Q{activeSnap.period} · {activeSnap.clock}
                {activeSnapIdx === activeMoment.momentIndex && (
                  <span className="ml-1 rounded-full bg-amber-court/20 px-2 py-0.5 text-[10px] text-amber-warm">
                    Decision Moment
                  </span>
                )}
              </span>
              <div className="mt-2 flex items-baseline gap-3 tabular-nums">
                <span className="text-2xl font-bold text-ink-primary">
                  {activeMoment.awayTeam} {activeSnap.awayScore}
                </span>
                <span className="text-sm text-ink-muted">@</span>
                <span className="text-2xl font-bold text-ink-primary">
                  {activeMoment.homeTeam} {activeSnap.homeScore}
                </span>
              </div>
            </div>

            <div className="text-right tabular-nums">
              <div className="text-xs text-ink-muted">
                {activeMoment.targetTeam} Margin
              </div>
              <div
                className={`text-xl font-bold ${
                  targetMargin >= 0 ? "text-cyan-glow" : "text-amber-court"
                }`}
              >
                {targetMargin >= 0 ? `+${targetMargin}` : targetMargin}
              </div>
            </div>
          </div>

          {/* Separate Contextual WP + WP Leverage Strip */}
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-arena-border bg-arena-elevated/70 p-3">
              <div className="text-[11px] uppercase tracking-wider text-ink-muted">
                {activeMoment.targetTeam} Win Prob
              </div>
              <div className="mt-1 tabular-nums text-lg font-bold text-cyan-soft">
                {(targetWp * 100).toFixed(1)}%
              </div>
            </div>
            <div className="rounded-xl border border-arena-border-amber bg-amber-court/10 p-3">
              <div className="text-[11px] uppercase tracking-wider text-amber-warm">
                WP Leverage (+2 pts)
              </div>
              <div className="mt-1 tabular-nums text-lg font-bold text-ink-primary">
                +{(activeSnap.wpLeverage * 100).toFixed(1)}%
              </div>
            </div>
          </div>

          {lineupBreakdown && (
            <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-arena-border bg-arena-bg/50 p-3 text-center">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                  Proj Off
                </div>
                <div className="tabular-nums text-sm font-semibold text-ink-primary">
                  {lineupBreakdown.projectedOffRating.toFixed(1)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                  Proj Def
                </div>
                <div className="tabular-nums text-sm font-semibold text-ink-primary">
                  {lineupBreakdown.projectedDefRating.toFixed(1)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                  Proj Net
                </div>
                <div
                  className={`tabular-nums text-sm font-bold ${
                    lineupBreakdown.projectedNetRating >= 0
                      ? "text-cyan-glow"
                      : "text-amber-court"
                  }`}
                >
                  {lineupBreakdown.projectedNetRating >= 0 ? "+" : ""}
                  {lineupBreakdown.projectedNetRating.toFixed(1)}
                </div>
              </div>
            </div>
          )}

          <p className="mt-4 text-sm leading-relaxed text-ink-secondary">
            {activeSnap.description}
          </p>

          {activeSnap.subEvent && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-arena-border-cyan bg-cyan-glow/10 px-3 py-2 text-xs font-medium text-cyan-soft">
              <GitCommitHorizontal className="h-4 w-4 shrink-0" />
              <span>{formatSubSummary(activeSnap)}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => onSendToWorkbench(safeMomentIdx, activeSnapIdx)}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-glow to-cyan-soft px-4 py-3 text-sm font-bold text-arena-bg shadow-glow-cyan transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-soft"
          >
            <Play className="h-4 w-4 fill-current" />
            Send Moment to Workbench
            <ArrowRight className="h-4 w-4" />
          </button>
        </section>

        {/* Right: Active 5v5 Lineups & Available Reserves */}
        <section className="arena-bento rounded-bento p-5 sm:p-6 lg:col-span-7">
          <div className="grid gap-5 sm:grid-cols-2">
            {/* Target Team Active Lineup */}
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-soft">
                <Users className="h-3.5 w-3.5" />
                {activeMoment.targetTeam} Active Lineup
              </div>
              <ul className="mt-3 space-y-2">
                {ourLineup.map((player) => (
                  <li
                    key={player}
                    className="flex items-center justify-between rounded-xl border border-arena-border-cyan/60 bg-arena-elevated/70 px-3 py-2 text-sm text-ink-primary"
                  >
                    <span className="font-medium">{player}</span>
                    <span className="text-[11px] text-ink-muted">
                      {model.playerStyles?.[player]?.replace("_", " ") ?? "On Floor"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Opposing Lineup */}
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-warm">
                <Shield className="h-3.5 w-3.5" />
                {isTargetHome ? activeMoment.awayTeam : activeMoment.homeTeam} Opposing
                Lineup
              </div>
              <ul className="mt-3 space-y-2">
                {oppLineup.map((player) => (
                  <li
                    key={player}
                    className="flex items-center justify-between rounded-xl border border-arena-border-amber/60 bg-arena-elevated/70 px-3 py-2 text-sm text-ink-primary"
                  >
                    <span className="font-medium">{player}</span>
                    <span className="text-[11px] text-ink-muted">
                      {model.playerStyles?.[player]?.replace("_", " ") ?? "Opponent"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Available Reserves */}
          <div className="mt-5 border-t border-arena-border pt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
              {activeMoment.targetTeam} Available Reserves ({activeSnap.availableReserves.length})
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {activeSnap.availableReserves.map((reserve) => (
                <span
                  key={reserve}
                  className="rounded-lg border border-arena-border bg-arena-elevated/80 px-2.5 py-1 text-xs font-medium text-ink-primary"
                >
                  {reserve}
                </span>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
