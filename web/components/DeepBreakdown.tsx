"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Crosshair,
  Flame,
  Layers,
  Shield,
  Sparkles,
  Swords,
  Users,
  Zap,
} from "lucide-react";
import { getPlayerProfile } from "../lib/scoring";
import { getTeamColors } from "../lib/teamColors";
import type {
  DeepBreakdownProps,
  GameContext,
  PairEvidenceDetail,
  SubstitutionOption,
} from "../types/dashboard";
import PlayerAvatar from "./PlayerAvatar";

function formatSigned(val: number, decimals = 1): string {
  const rounded = Number(val.toFixed(decimals));
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(decimals)}`;
}

function optionHeadline(option: SubstitutionOption): string {
  if (option.isBaseline) return "Keep Current 5";
  const inNames = option.incomingPlayers
    .map((p) => p.split(" ").slice(-1)[0] ?? p)
    .join(" + ");
  const outNames = option.outgoingPlayers
    .map((p) => p.split(" ").slice(-1)[0] ?? p)
    .join(" + ");
  return `In: ${inNames} · Out: ${outNames}`;
}

function formatFlag(flag: string): string {
  if (flag === "NO_CLEAR_EDGE") return "NO CLEAR EDGE";
  return flag
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function PairEvidenceRow({ pair }: { pair: PairEvidenceDetail }) {
  const isThin = pair.possessions < 20;
  return (
    <div
      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
        isThin
          ? "border-arena-border-amber bg-amber-court/10"
          : pair.involvesIncoming
            ? "border-arena-border-cyan/60 bg-cyan-glow/10"
            : "border-arena-border bg-arena-elevated/60"
      }`}
    >
      <div className="min-w-0 truncate">
        <span className="font-semibold text-ink-primary">
          {pair.players[0].split(" ").slice(-1)[0]} + {pair.players[1].split(" ").slice(-1)[0]}
        </span>
      </div>
      <span className={`shrink-0 tabular-nums font-bold ${isThin ? "text-amber-warm" : "text-ink-primary"}`}>
        {pair.possessions.toLocaleString()} poss
      </span>
    </div>
  );
}

export default function DeepBreakdown({
  model,
  rosters,
  heatmaps,
  snapshot,
  onBackToCourt,
}: DeepBreakdownProps) {
  const { scenario, evaluation, selectedOption: initialOption, inspectedPlayerId } =
    snapshot;
  const options = evaluation.options;

  const [focusedOptionId, setFocusedOptionId] = useState<string>(initialOption.id);
  const activeOption = useMemo(
    () => options.find((o) => o.id === focusedOptionId) ?? initialOption ?? evaluation.baseline,
    [options, focusedOptionId, initialOption, evaluation.baseline]
  );

  const ourRoster = useMemo(
    () => rosters[scenario.ourTeam] ?? [],
    [rosters, scenario.ourTeam]
  );
  const rosterById = useMemo(
    () => new Map(ourRoster.map((p) => [p.id, p])),
    [ourRoster]
  );

  const selectablePlayers = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const p of [
      ...activeOption.incomingPlayers,
      ...activeOption.resultingLineup,
      ...scenario.originalLineup,
    ]) {
      if (!seen.has(p)) {
        seen.add(p);
        list.push(p);
      }
    }
    return list;
  }, [activeOption, scenario.originalLineup]);

  const [scoutPlayerId, setScoutPlayerId] = useState<string>(
    inspectedPlayerId ??
      activeOption.incomingPlayers[0] ??
      activeOption.resultingLineup[0] ??
      scenario.originalLineup[0]
  );

  const activeScoutId = selectablePlayers.includes(scoutPlayerId)
    ? scoutPlayerId
    : selectablePlayers[0]!;

  const scoutProfile = useMemo(() => {
    const ctx: GameContext = {
      isHome: scenario.isHome,
      scoreMargin: scenario.ourScore - scenario.oppScore,
      period: scenario.period,
      remainingSec: 240,
      gameSecRemaining:
        scenario.period <= 4 ? (4 - scenario.period) * 720 + 240 : 240,
      recentPace: 98,
    };
    return getPlayerProfile(
      activeScoutId,
      ourRoster,
      model,
      heatmaps,
      activeOption.resultingLineup,
      scenario.oppLineup,
      ctx
    );
  }, [activeScoutId, ourRoster, model, heatmaps, activeOption, scenario]);

  const scoutHeatmap = heatmaps[activeScoutId];
  const baseline = evaluation.baseline;
  const newPairs = activeOption.supportingPossessions.pairDetails.filter((pair) => pair.involvesIncoming);
  const existingPairs = activeOption.supportingPossessions.pairDetails.filter((pair) => !pair.involvesIncoming);

  // Compute 4 vertical capsule bar metrics relative to baseline / scale
  const offDelta = activeOption.projectedOffRating - baseline.projectedOffRating;
  const defDelta = baseline.projectedDefRating - activeOption.projectedDefRating; // positive = better defense
  const compatNet = activeOption.teammateCompatibility;
  const matchupNet = activeOption.matchupContribution;

  const capsules = [
    {
      label: "Offense",
      sub: `${activeOption.projectedOffRating.toFixed(1)} ORtg`,
      delta: offDelta,
      accent: offDelta >= 0 ? "cyan" : "amber",
      fillPct: Math.min(96, Math.max(20, 52 + offDelta * 6)),
    },
    {
      label: "Defense",
      sub: `${activeOption.projectedDefRating.toFixed(1)} DRtg`,
      delta: defDelta,
      accent: defDelta >= 0 ? "cyan" : "amber",
      fillPct: Math.min(96, Math.max(20, 52 + defDelta * 6)),
    },
    {
      label: "Compatibility",
      sub: `Off ${formatSigned(activeOption.teammateCompatibilityOff)} · Def ${formatSigned(
        activeOption.teammateCompatibilityDef
      )}`,
      delta: compatNet,
      accent: compatNet >= 0 ? "cyan" : "amber",
      fillPct: Math.min(96, Math.max(20, 52 + compatNet * 8)),
    },
    {
      label: "Matchup Edge",
      sub: `vs ${scenario.oppTeam} styles`,
      delta: matchupNet,
      accent: matchupNet >= 0 ? "cyan" : "amber",
      fillPct: Math.min(96, Math.max(20, 52 + matchupNet * 10)),
    },
  ] as const;

  const teamPalette = getTeamColors(scenario.ourTeam);

  return (
    <div className="space-y-6">
      {/* Context Header + Back to Coach Court */}
      <section className="arena-bento rounded-bento p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onBackToCourt}
                className="inline-flex items-center gap-1.5 rounded-xl border border-arena-border-cyan bg-cyan-glow/10 px-3 py-1.5 text-xs font-bold text-cyan-soft transition hover:bg-cyan-glow/20"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Coach Court
              </button>
              <span className="rounded-full border border-arena-border bg-arena-elevated px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                {scenario.stageLabel}
              </span>
              <span className="tabular-nums text-xs text-ink-muted">
                Q{scenario.period} · {scenario.clock} · {scenario.ourTeam}{" "}
                {scenario.ourScore} – {scenario.oppTeam} {scenario.oppScore}
              </span>
            </div>
            <h2 className="mt-2 text-xl font-extrabold tracking-tight text-ink-primary sm:text-2xl">
              Deep Lineup Decomposition &amp; Uncertainty Audit
            </h2>
          </div>

          {/* Separate WP Leverage Context Badge */}
          <div className="flex items-center gap-3 rounded-2xl border border-arena-border-amber/60 bg-amber-court/10 px-4 py-2.5">
            <Zap className="h-4 w-4 text-amber-warm" />
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-warm">
                Context Stakes (Separate from Sub Adv)
              </div>
              <div className="tabular-nums text-sm font-bold text-ink-primary">
                Win Prob {(evaluation.winProbCurrent * 100).toFixed(1)}% · Leverage +
                {(evaluation.wpLeverage * 100).toFixed(1)}% / +2 pts
              </div>
            </div>
          </div>
        </div>

        {/* Option Switcher Pills */}
        <div className="mt-5 flex flex-wrap gap-2 border-t border-arena-border pt-4">
          {options.map((opt, idx) => {
            const isSelected = opt.id === activeOption.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFocusedOptionId(opt.id)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                  isSelected
                    ? "border-cyan-soft bg-cyan-glow/20 text-cyan-soft shadow-glow-cyan"
                    : "border-arena-border bg-arena-elevated/75 text-ink-secondary hover:border-arena-border-strong hover:text-ink-primary"
                }`}
              >
                <span className="font-mono text-[11px] text-ink-muted">
                  {opt.isBaseline ? "BASE" : opt.isManual ? "MANUAL" : `#${idx + 1}`}
                </span>
                <span>{optionHeadline(opt)}</span>
                <span
                  className={`tabular-nums font-bold ${
                    opt.substitutionAdvantage > 0
                      ? "text-cyan-soft"
                      : opt.substitutionAdvantage < 0
                        ? "text-amber-warm"
                        : "text-ink-muted"
                  }`}
                >
                  {formatSigned(opt.substitutionAdvantage)}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Decomposition Grid: Glowing Capsules + Uncertainty / Exposure */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Glowing Vertical Capsule Columns */}
        <section className="arena-bento-cyan rounded-bento p-5 sm:p-6 lg:col-span-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-soft">
                Rating &amp; Fit Decomposition
              </p>
              <h3 className="mt-1 text-lg font-bold text-ink-primary">
                {optionHeadline(activeOption)}
              </h3>
            </div>
            <div className={`rounded-xl border px-3 py-2 text-right tabular-nums ${
              activeOption.substitutionAdvantage < 0
                ? "border-white/80 bg-arena-elevated/80 shadow-[0_0_18px_rgba(255,154,92,0.55)]"
                : "border-cyan-soft/40 bg-cyan-glow/10 shadow-glow-cyan"
            }`}>
              <div className="text-[11px] uppercase tracking-wider text-white">
                Substitution Advantage
              </div>
              <div
                className={`text-3xl font-extrabold ${
                  activeOption.substitutionAdvantage > 0
                    ? "text-cyan-soft"
                    : activeOption.substitutionAdvantage < 0
                      ? "text-amber-warm"
                      : "text-ink-primary"
                }`}
              >
                {formatSigned(activeOption.substitutionAdvantage)}{" "}
                <span className="text-xs font-medium text-ink-muted">pts/100</span>
              </div>
            </div>
          </div>

          {/* 4 Glowing Capsule Columns (design_inspo/ aesthetic) */}
          <div className="mt-6 grid grid-cols-4 gap-3 sm:gap-5">
            {capsules.map((cap) => {
              const isCyan = cap.accent === "cyan";
              return (
                <div key={cap.label} className="flex flex-col items-center">
                  <div className="relative flex h-44 w-full max-w-[74px] items-end justify-center overflow-hidden rounded-full border border-arena-border bg-arena-bg/85 p-1.5">
                    <div
                      className={`w-full rounded-full transition-all duration-300 ${
                        isCyan ? "capsule-cyan" : "capsule-amber"
                      }`}
                      style={{ height: `${cap.fillPct}%` }}
                    />
                    <span className="pointer-events-none absolute top-3 tabular-nums text-xs font-extrabold text-ink-primary drop-shadow">
                      {formatSigned(cap.delta)}
                    </span>
                  </div>
                  <div className="mt-3 text-center">
                    <div className="text-xs font-bold text-ink-primary">{cap.label}</div>
                    <div className="mt-0.5 tabular-nums text-[10px] text-ink-muted">
                      {cap.sub}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Net Rating & 95% CI Strip */}
          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-arena-border pt-4 sm:grid-cols-3">
            <div className="rounded-xl border border-arena-border bg-arena-elevated/60 p-3">
              <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                Projected Net Rating
              </div>
              <div className="mt-1 tabular-nums text-base font-bold text-ink-primary">
                {formatSigned(activeOption.projectedNetRating)} pts/100
              </div>
              <div className="tabular-nums text-[11px] text-ink-muted">
                95% CI [{formatSigned(activeOption.uncertainty.ci95Low)},{" "}
                {formatSigned(activeOption.uncertainty.ci95High)}]
              </div>
            </div>

            <div className="rounded-xl border border-arena-border bg-arena-elevated/60 p-3">
              <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                Advantage 95% Bootstrap CI
              </div>
              <div className="mt-1 tabular-nums text-base font-bold text-cyan-soft">
                [{formatSigned(activeOption.uncertainty.advantageCi95Low)},{" "}
                {formatSigned(activeOption.uncertainty.advantageCi95High)}]
              </div>
              <div className="tabular-nums text-[11px] text-ink-muted">
                Block Bootstrap SE ±{activeOption.uncertainty.advantageStdErr.toFixed(1)}
              </div>
            </div>

            <div className="col-span-2 rounded-xl border border-arena-border bg-arena-elevated/60 p-3 sm:col-span-1">
              <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                Evidence Status
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-sm font-bold">
                {activeOption.evidenceStatus === "low_evidence" ? (
                  <>
                    <AlertTriangle className="h-4 w-4 text-amber-warm" />
                    <span className="text-amber-warm">Low Evidence</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-cyan-soft" />
                    <span className="text-cyan-soft">
                      {activeOption.evidenceStatus === "strong" ? "Strong" : "Moderate"}
                    </span>
                  </>
                )}
              </div>
              <div className="tabular-nums text-[11px] text-ink-muted">
                Min pair: {activeOption.supportingPossessions.minPairPossessions} poss
              </div>
            </div>
          </div>
        </section>

        {/* Supporting Possessions & Pairwise Exposure Audit */}
        <section className="arena-bento rounded-bento p-5 sm:p-6 lg:col-span-6">
          <div className="flex items-center justify-between gap-2 border-b border-arena-border pb-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-soft">
                Supporting Possessions Audit
              </p>
              <h3 className="mt-1 text-base font-bold text-ink-primary">
                All 10 Teammate Pairs in Resulting 5-Man Lineup
              </h3>
            </div>
            <span className="tabular-nums text-xs text-ink-secondary">
              Avg {Math.round(activeOption.supportingPossessions.avgPairPossessions)} poss
            </span>
          </div>

          <div className="mt-4 space-y-4">
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-cyan-soft">New pairs created by this substitution ({newPairs.length})</p>
              <div className="grid gap-2 sm:grid-cols-2">{newPairs.map((pair) => <PairEvidenceRow key={pair.key} pair={pair} />)}</div>
            </div>
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">Existing pairs retained ({existingPairs.length})</p>
              <div className="grid gap-2 sm:grid-cols-2">{existingPairs.map((pair) => <PairEvidenceRow key={pair.key} pair={pair} />)}</div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-arena-border bg-arena-bg/60 px-3.5 py-2.5 text-xs text-ink-secondary">
            <span>
              Min player exposure:{" "}
              <strong className="tabular-nums text-ink-primary">
                {activeOption.supportingPossessions.minPlayerPossessions.toLocaleString()} poss
              </strong>
            </span>
            {activeOption.noClearEdge && (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-warm">
                <AlertTriangle className="h-3.5 w-3.5" />
                No Clear Edge (within uncertainty/tie band)
              </span>
            )}
          </div>
          <div className="mt-3 space-y-1 text-[11px] leading-relaxed text-ink-muted">
            <p><span className="font-semibold text-ink-secondary">Min player exposure</span> is the lowest total modeled possession count of any one player in this five.</p>
          </div>
        </section>
      </div>

      {/* Full Option Comparison Table */}
      <section className="arena-bento rounded-bento p-5 sm:p-6">
        <div className="flex items-center justify-between border-b border-arena-border pb-3">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-cyan-glow" />
            <h3 className="text-base font-bold text-ink-primary">
              Full Evaluated Option Comparison ({options.length} of{" "}
              {evaluation.totalCandidatesEvaluated} candidates)
            </h3>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-arena-border uppercase tracking-wider text-ink-muted">
                <th className="py-2.5 pr-3">Option</th>
                <th className="px-2.5 py-2.5 text-right">Sub Adv</th>
                <th className="px-2.5 py-2.5 text-right">95% CI</th>
                <th className="px-2.5 py-2.5 text-right">Proj Off</th>
                <th className="px-2.5 py-2.5 text-right">Proj Def</th>
                <th className="px-2.5 py-2.5 text-right">Net Rtg</th>
                <th className="px-2.5 py-2.5 text-right">Compat (Off/Def)</th>
                <th className="px-2.5 py-2.5 text-right">Matchup</th>
                <th className="px-2.5 py-2.5 text-right">Min Pair</th>
                <th className="pl-2.5 py-2.5 text-right">Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-arena-border/60">
              {options.map((opt) => {
                const isFocused = opt.id === activeOption.id;
                return (
                  <tr
                    key={opt.id}
                    onClick={() => setFocusedOptionId(opt.id)}
                    className={`cursor-pointer transition ${
                      isFocused ? "bg-cyan-glow/12" : "hover:bg-arena-elevated/50"
                    }`}
                  >
                    <td className="py-3 pr-3 font-semibold text-ink-primary">
                      {optionHeadline(opt)}
                    </td>
                    <td
                      className={`px-2.5 py-3 text-right tabular-nums font-bold ${
                        opt.substitutionAdvantage > 0
                          ? "text-cyan-soft"
                          : opt.substitutionAdvantage < 0
                            ? "text-amber-warm"
                            : "text-ink-muted"
                      }`}
                    >
                      {formatSigned(opt.substitutionAdvantage)}
                    </td>
                    <td className="px-2.5 py-3 text-right tabular-nums text-ink-secondary">
                      {opt.isBaseline
                        ? "—"
                        : `[${formatSigned(opt.uncertainty.advantageCi95Low)}, ${formatSigned(
                            opt.uncertainty.advantageCi95High
                          )}]`}
                    </td>
                    <td className="px-2.5 py-3 text-right tabular-nums text-ink-primary">
                      {opt.projectedOffRating.toFixed(1)}
                    </td>
                    <td className="px-2.5 py-3 text-right tabular-nums text-ink-primary">
                      {opt.projectedDefRating.toFixed(1)}
                    </td>
                    <td className="px-2.5 py-3 text-right tabular-nums font-semibold text-ink-primary">
                      {formatSigned(opt.projectedNetRating)}
                    </td>
                    <td className="px-2.5 py-3 text-right tabular-nums text-ink-secondary">
                      <span className="font-semibold text-cyan-soft">
                        {formatSigned(opt.teammateCompatibility)}
                      </span>{" "}
                      ({formatSigned(opt.teammateCompatibilityOff)} /{" "}
                      {formatSigned(opt.teammateCompatibilityDef)})
                    </td>
                    <td className="px-2.5 py-3 text-right tabular-nums text-ink-secondary">
                      {formatSigned(opt.matchupContribution)}
                    </td>
                    <td className="px-2.5 py-3 text-right tabular-nums text-ink-secondary">
                      {opt.supportingPossessions.minPairPossessions}
                    </td>
                    <td className="pl-2.5 py-3 text-right">
                      <span className="inline-flex flex-wrap justify-end gap-1">
                        {opt.flags.length === 0 ? (
                          <span className="rounded-full bg-cyan-glow/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-soft">
                            CLEAR
                          </span>
                        ) : (
                          opt.flags.map((flag) => (
                            <span
                              key={flag}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                flag === "LOW_EVIDENCE" || flag === "NO_CLEAR_EDGE"
                                  ? "bg-amber-court/15 text-amber-warm"
                                  : "bg-arena-elevated text-ink-secondary"
                              }`}
                            >
                              {formatFlag(flag)}
                            </span>
                          ))
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Full Player Scouting Spotlight */}
      <section className="arena-bento rounded-bento p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-arena-border pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-soft">
              PBP Scouting &amp; Chemistry Deep Dive
            </p>
            <h3 className="mt-1 text-base font-bold text-ink-primary">
              Player Profile, Top Compatible Teammates &amp; Zone Efficiency
            </h3>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {selectablePlayers.map((pid) => {
              const r = rosterById.get(pid);
              const isSelected = pid === activeScoutId;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => setScoutPlayerId(pid)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                    isSelected
                      ? "border-cyan-soft bg-cyan-glow/15 text-cyan-soft"
                      : "border-arena-border bg-arena-elevated/70 text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  <PlayerAvatar
                    nbaId={r?.nbaId}
                    team={scenario.ourTeam}
                    name={pid}
                    size="xs"
                  />
                  <span>{pid.split(" ").slice(-1)[0]}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5 grid gap-6 lg:grid-cols-12">
          {/* Left: Bio + Impact + Top 3 Compatible Teammates */}
          <div className="space-y-4 lg:col-span-5">
            <div className="flex items-center gap-4 rounded-2xl border border-arena-border bg-arena-elevated/60 p-4">
              <PlayerAvatar
                nbaId={scoutProfile.nbaId}
                team={scoutProfile.team || scenario.ourTeam}
                name={scoutProfile.name}
                size="lg"
                status="starter"
              />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    style={{
                      backgroundColor: `${teamPalette.primary}40`,
                      borderColor: `${teamPalette.secondary}70`,
                    }}
                    className="rounded border px-2 py-0.5 text-[10px] font-bold uppercase text-ink-primary"
                  >
                    {scoutProfile.team || scenario.ourTeam}
                  </span>
                  <h4 className="text-lg font-extrabold text-ink-primary">
                    {scoutProfile.name}
                  </h4>
                </div>
                <p className="mt-0.5 text-xs font-medium text-cyan-soft">
                  {scoutProfile.roleHint} · {scoutProfile.ppgPer36.toFixed(1)} pts/36 ·{" "}
                  {scoutProfile.efgPct !== null
                    ? `${(scoutProfile.efgPct * 100).toFixed(1)}% eFG`
                    : "— eFG"}
                </p>
                <p className="mt-1 tabular-nums text-[11px] text-ink-muted">
                  {scoutProfile.gamesPlayed} GP ({scoutProfile.starts} Starts /{" "}
                  {scoutProfile.reserveGames} Sub) ·{" "}
                  {scoutProfile.possessions.toLocaleString()} poss
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-arena-border bg-arena-elevated/60 p-3">
                <span className="inline-flex items-center gap-1 text-[10px] uppercase text-ink-muted">
                  <Flame className="h-3 w-3 text-cyan-glow" /> Off / 100
                </span>
                <div className="mt-1 tabular-nums text-base font-bold text-cyan-soft">
                  {formatSigned(scoutProfile.offImpactPer100)}
                </div>
              </div>
              <div className="rounded-xl border border-arena-border bg-arena-elevated/60 p-3">
                <span className="inline-flex items-center gap-1 text-[10px] uppercase text-ink-muted">
                  <Shield className="h-3 w-3 text-cyan-glow" /> Def / 100
                </span>
                <div className="mt-1 tabular-nums text-base font-bold text-cyan-soft">
                  {formatSigned(scoutProfile.defImpactPer100)}
                </div>
              </div>
              <div className="rounded-xl border border-arena-border bg-arena-elevated/60 p-3">
                <span className="inline-flex items-center gap-1 text-[10px] uppercase text-ink-muted">
                  <Swords className="h-3 w-3 text-amber-warm" /> vs {scenario.oppTeam}
                </span>
                <div className="mt-1 tabular-nums text-base font-bold text-ink-primary">
                  {formatSigned(scoutProfile.matchupFitPer100)}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-arena-border bg-arena-elevated/60 p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-secondary">
                <Users className="h-3.5 w-3.5 text-cyan-glow" />
                Top 3 Compatible Teammates ({scenario.ourTeam})
              </div>
              <div className="mt-3 space-y-2">
                {scoutProfile.topCompatibleTeammates.map((mate) => (
                  <div
                    key={mate.playerId}
                    className="flex items-center justify-between rounded-xl border border-arena-border bg-arena-bg/60 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-ink-primary">{mate.name}</span>
                      <span className="ml-2 text-[11px] text-ink-muted">
                        {mate.roleHint}
                      </span>
                    </div>
                    <div className="text-right tabular-nums">
                      <span
                        className={`font-bold ${
                          mate.netPairPer100 >= 0 ? "text-cyan-soft" : "text-amber-warm"
                        }`}
                      >
                        {formatSigned(mate.netPairPer100)} /100
                      </span>
                      <span className="ml-2 text-[10px] text-ink-muted">
                        ({mate.pairPossessions} poss)
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Complete Shooting Zones Table */}
          <div className="rounded-2xl border border-arena-border bg-arena-elevated/60 p-4 lg:col-span-7">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-secondary">
                <Crosshair className="h-3.5 w-3.5 text-cyan-glow" />
                Full Shooting Zone Breakdown ({scoutProfile.totalShots} FGA)
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                <Sparkles className="h-3 w-3 text-cyan-soft" /> 2025-26 PBP Coordinates
              </span>
            </div>

            {!scoutHeatmap || scoutHeatmap.zones.length === 0 ? (
              <p className="mt-4 text-xs text-ink-muted">
                No tracked shooting coordinates for this player.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-arena-border uppercase tracking-wider text-ink-muted">
                      <th className="py-2 pr-3">Court Zone</th>
                      <th className="px-2 py-2 text-right">FGM / FGA</th>
                      <th className="px-2 py-2 text-right">FG%</th>
                      <th className="px-2 py-2 text-right">Points</th>
                      <th className="pl-2 py-2 text-right">Pts Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-arena-border/50">
                    {[...scoutHeatmap.zones]
                      .filter((z) => z.shots > 0)
                      .sort((a, b) => b.points - a.points)
                      .map((z) => (
                        <tr key={z.id}>
                          <td className="py-2 pr-3 font-medium text-ink-primary">
                            {z.label}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-ink-secondary">
                            {z.made}/{z.shots}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums font-bold text-cyan-soft">
                            {(z.fgPct * 100).toFixed(1)}%
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-ink-primary">
                            {z.points}
                          </td>
                          <td className="pl-2 py-2 text-right tabular-nums text-ink-secondary">
                            {(z.shareOfPoints * 100).toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
