"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Lock,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { ValidationReport } from "../types/dashboard";

interface ModelEvidenceProps {
  validation: ValidationReport;
}

export default function ModelEvidence({ validation }: ModelEvidenceProps) {
  const { ablation, scoreReconciliation, wpCalibration, coverage } = validation;
  const bins = wpCalibration.calibrationBins ?? [];
  const split = coverage.splitSummary;

  const calW = 340;
  const calH = 230;
  const pad = 36;
  const innerW = calW - pad * 2;
  const innerH = calH - pad * 2;
  const xPos = (p: number) => pad + p * innerW;
  const yPos = (r: number) => pad + (1 - r) * innerH;

  return (
    <div className="space-y-6">
      {/* Verification KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="arena-bento-cyan rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs uppercase tracking-wider text-cyan-soft">
            <span>Score Reconciliation</span>
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="mt-2 tabular-nums text-2xl font-bold text-ink-primary">
            {scoreReconciliation.exactMatches.toLocaleString()} /{" "}
            {scoreReconciliation.gamesChecked.toLocaleString()}
          </div>
          <p className="mt-1 text-xs text-ink-secondary">
            {(scoreReconciliation.matchRate * 100).toFixed(1)}% exact game-score match
            (max diff {scoreReconciliation.maxAbsDiff})
          </p>
        </div>

        <div className="arena-bento rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs uppercase tracking-wider text-ink-muted">
            <span>2-Season PBP Coverage</span>
            <Database className="h-4 w-4 text-cyan-glow" />
          </div>
          <div className="mt-2 tabular-nums text-2xl font-bold text-ink-primary">
            {coverage.validPossessions.toLocaleString()}
          </div>
          <p className="mt-1 text-xs text-ink-secondary">
            Valid possessions · {coverage.teamsCount} teams ·{" "}
            {coverage.playersModeled ?? coverage.playersCount} players ·{" "}
            {(coverage.pairsModeled ?? 0).toLocaleString()} pairs
          </p>
        </div>

        <div className="arena-bento rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs uppercase tracking-wider text-ink-muted">
            <span>Chronological Splits</span>
            <Sparkles className="h-4 w-4 text-cyan-glow" />
          </div>
          <div className="mt-2 tabular-nums text-2xl font-bold text-ink-primary">
            {split
              ? `${split.trainGames} / ${split.valGames} / ${split.testGames}`
              : `${coverage.totalGames} games`}
          </div>
          <p className="mt-1 text-xs text-ink-secondary">
            {coverage.dateRange.start} → {coverage.dateRange.end} (whole-game splits)
          </p>
        </div>

        <div className="arena-bento-amber rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs uppercase tracking-wider text-amber-warm">
            <span>WP Calibration (Test)</span>
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <div className="mt-2 tabular-nums text-2xl font-bold text-ink-primary">
            AUC {wpCalibration.auc.toFixed(3)}
          </div>
          <p className="mt-1 tabular-nums text-xs text-ink-secondary">
            Brier {wpCalibration.brierScore.toFixed(3)} · LogLoss{" "}
            {(wpCalibration.logLoss ?? 0).toFixed(3)} (context stakes only)
          </p>
        </div>
      </div>

      {/* 3-Layer Chronological Ablation Table */}
      <section className="arena-bento rounded-bento p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-arena-border pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-soft">
              Evidence-First Model Selection (ADR-0003)
            </p>
            <h2 className="mt-1 text-lg font-bold text-ink-primary sm:text-xl">
              Chronological Whole-Game Ablation Benchmark
            </h2>
          </div>
          {validation.selectedLayer && (
            <span className="rounded-full border border-arena-border-cyan bg-cyan-glow/10 px-3 py-1 text-xs font-semibold text-cyan-soft">
              Active Artifact: {validation.selectedLayer}
            </span>
          )}
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[740px] text-left text-sm">
            <thead>
              <tr className="border-b border-arena-border text-xs uppercase tracking-wider text-ink-muted">
                <th className="py-3 pr-4">Model Layer</th>
                <th className="px-3 py-3 text-right">Train / Val / Test</th>
                <th className="px-3 py-3 text-right">Val RMSE</th>
                <th className="px-3 py-3 text-right">Test RMSE</th>
                <th className="px-3 py-3 text-right">Val MAE</th>
                <th className="px-3 py-3 text-right">Test MAE</th>
                <th className="px-3 py-3 text-right">Δ Val MSE vs Base</th>
                <th className="pl-3 py-3 text-right">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-arena-border/60">
              {ablation.map((row) => {
                const isSelected = Boolean(row.selected);
                const isRejected = row.retained === false;
                return (
                  <tr
                    key={row.layer}
                    className={
                      isSelected
                        ? "bg-cyan-glow/10"
                        : isRejected
                        ? "bg-amber-court/5"
                        : ""
                    }
                  >
                    <td className="py-3.5 pr-4">
                      <div className="font-semibold text-ink-primary">{row.layer}</div>
                      {row.hyperparams && (
                        <div className="mt-0.5 font-mono text-[11px] text-ink-muted">
                          {Object.entries(row.hyperparams)
                            .map(([k, v]) => `${k}=${v.toLocaleString()}`)
                            .join(" · ")}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-xs text-ink-secondary">
                      {row.trainGames} / {row.valGames} / {row.testGames}
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums font-medium text-ink-primary">
                      {row.valRmse.toFixed(6)}
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-ink-secondary">
                      {row.testRmse.toFixed(6)}
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums font-medium text-ink-primary">
                      {row.valMae.toFixed(6)}
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-ink-secondary">
                      {row.testMae.toFixed(6)}
                    </td>
                    <td
                      className={`px-3 py-3.5 text-right tabular-nums text-xs font-semibold ${
                        row.deltaVsBase > 0
                          ? "text-cyan-soft"
                          : row.deltaVsBase < 0
                          ? "text-amber-warm"
                          : "text-ink-muted"
                      }`}
                    >
                      {row.deltaVsBase === 0
                        ? "0.00000"
                        : `${row.deltaVsBase > 0 ? "+" : ""}${row.deltaVsBase.toExponential(2)}`}
                    </td>
                    <td className="pl-3 py-3.5 text-right">
                      {isSelected ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-arena-border-cyan bg-cyan-glow/15 px-2.5 py-0.5 text-xs font-semibold text-cyan-soft">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Selected
                        </span>
                      ) : isRejected ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-arena-border-amber bg-amber-court/15 px-2.5 py-0.5 text-xs font-semibold text-amber-warm">
                          <XCircle className="h-3.5 w-3.5" />
                          Rejected
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-arena-border bg-arena-elevated px-2.5 py-0.5 text-xs font-medium text-ink-secondary">
                          Retained
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-ink-secondary">
          <strong className="text-ink-primary">Why Player × Opp Style won:</strong>{" "}
          Exact <code className="text-amber-warm">Player × Player</code> cross-terms
          (Layer 3a) degraded held-out validation error relative to Layer 2 due to sparse
          shared court minutes. Grouping opponents into 4 PBP-derived defensive-tempo
          clusters (<code className="text-cyan-soft">stingy_grind</code>,{" "}
          <code className="text-cyan-soft">stingy_fast</code>,{" "}
          <code className="text-cyan-soft">open_grind</code>,{" "}
          <code className="text-cyan-soft">open_fast</code>) improved both validation
          RMSE and MAE, and survived into <code className="text-cyan-soft">model.json</code>.
        </p>
      </section>

      {/* WP Calibration Plot + Methodological Guardrails */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="arena-bento rounded-bento p-5 sm:p-6 lg:col-span-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-soft">
            Reliability Diagram
          </p>
          <h3 className="mt-1 text-base font-bold text-ink-primary">
            Test-Set Win-Probability Calibration
          </h3>
          <p className="mt-1 text-xs text-ink-secondary">
            Predicted WP vs empirical win rate across {wpCalibration.testGames} held-out
            games. Used exclusively for contextual WP Leverage badges.
          </p>

          {bins.length > 0 ? (
            <svg
              viewBox={`0 0 ${calW} ${calH}`}
              className="mt-4 h-56 w-full"
              role="img"
              aria-label="Win probability calibration curve"
            >
              {/* Grid */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                <g key={t}>
                  <line
                    x1={pad}
                    x2={calW - pad}
                    y1={yPos(t)}
                    y2={yPos(t)}
                    stroke="rgba(148,163,184,0.12)"
                  />
                  <text
                    x={pad - 6}
                    y={yPos(t) + 3}
                    textAnchor="end"
                    className="fill-ink-muted text-[9px] tabular-nums"
                  >
                    {Math.round(t * 100)}%
                  </text>
                  <text
                    x={xPos(t)}
                    y={calH - 14}
                    textAnchor="middle"
                    className="fill-ink-muted text-[9px] tabular-nums"
                  >
                    {Math.round(t * 100)}%
                  </text>
                </g>
              ))}

              {/* Perfect diagonal */}
              <line
                x1={xPos(0)}
                y1={yPos(0)}
                x2={xPos(1)}
                y2={yPos(1)}
                stroke="rgba(148,163,184,0.4)"
                strokeDasharray="4 4"
              />

              {/* Empirical curve */}
              <path
                d={bins
                  .map(
                    (b, i) =>
                      `${i === 0 ? "M" : "L"} ${xPos(b.meanPred).toFixed(1)} ${yPos(
                        b.empiricalRate
                      ).toFixed(1)}`
                  )
                  .join(" ")}
                fill="none"
                stroke="#38BDF8"
                strokeWidth="2.2"
              />

              {bins.map((b) => (
                <circle
                  key={`${b.binMin}-${b.binMax}`}
                  cx={xPos(b.meanPred)}
                  cy={yPos(b.empiricalRate)}
                  r={Math.min(6.5, Math.max(3, Math.sqrt(b.count) / 18))}
                  fill="#5CE1E6"
                  stroke="#0B111E"
                  strokeWidth="1.2"
                />
              ))}
            </svg>
          ) : (
            <p className="mt-6 text-xs text-ink-muted">No calibration bins exported.</p>
          )}
        </section>

        {/* Data Boundary & Counterfactual Guardrails */}
        <section className="arena-bento rounded-bento p-5 sm:p-6 lg:col-span-7">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-warm">
            Methodology &amp; Limitations
          </p>
          <h3 className="mt-1 text-base font-bold text-ink-primary">
            Competition Guardrails &amp; Statistical Assumptions
          </h3>

          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-arena-border bg-arena-elevated/60 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-soft">
                <Lock className="h-3.5 w-3.5" />
                Organizer-Provided Data Only (ADR-0001)
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                All player profiles, shot-zone grids, 4-cluster opponent styles, and
                lineup coefficients are derived exclusively from the two organizer-provided
                NBA play-by-play CSVs (2024–2025 &amp; 2025–2026). Zero external APIs or
                pretrained ratings are merged.
              </p>
            </div>

            <div className="rounded-xl border border-arena-border bg-arena-elevated/60 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-soft">
                <ShieldCheck className="h-3.5 w-3.5" />
                Uncertainty &amp; Limited-Evidence Shrinkage
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                Whole-game block bootstrap (
                {split?.bootstrapIterations ?? 30} iterations) estimates lineup and
                substitution-advantage standard errors without leaking intra-game play
                correlation. Sparse pairs receive heavy ridge shrinkage (α=42,000) and
                trigger <code className="text-amber-warm">LOW_EVIDENCE</code> /{" "}
                <code className="text-amber-warm">NO_CLEAR_EDGE</code> flags.
              </p>
            </div>

            <div className="rounded-xl border border-arena-border-amber/60 bg-amber-court/5 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-warm">
                <AlertTriangle className="h-3.5 w-3.5" />
                Counterfactual &amp; Metric-Separation Limit
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                Play-by-play data observes only lineups coaches actually deployed;
                Substitution Advantage (pts/100 poss) is an associative regularized model
                projection, not proof of causal lift. Win-Probability Leverage is shown
                strictly as a separate stakes indicator and is never added to Substitution
                Advantage.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
