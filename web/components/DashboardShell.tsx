"use client";

import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  History,
  Layers,
  LayoutGrid,
  RefreshCw,
} from "lucide-react";
import { loadDashboardData, type DashboardDataBundle } from "../lib/data";
import { evaluateOpenSlots, getPlayerProfile } from "../lib/scoring";
import type {
  DecisionMoment,
  GameContext,
  Lineup5,
  WorkbenchAnalysisSnapshot,
} from "../types/dashboard";
import DecisionWorkbench from "./DecisionWorkbench";
import DeepBreakdown from "./DeepBreakdown";
import HistoricalReplay from "./HistoricalReplay";
import ModelEvidence from "./ModelEvidence";

type TabId = "workbench" | "breakdown" | "replay" | "evidence";

const TABS: Array<{ id: TabId; label: string; icon: typeof LayoutGrid }> = [
  { id: "workbench", label: "Lineup board", icon: LayoutGrid },
  { id: "breakdown", label: "Breakdown", icon: Layers },
  { id: "replay", label: "Replay", icon: History },
  { id: "evidence", label: "Evidence", icon: BarChart3 },
];

function parseClockSeconds(clock: string): number {
  const parts = clock.split(":").map((n) => Number(n));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return Math.max(0, parts[0]! * 60 + parts[1]!);
  }
  return 240;
}

function buildFallbackSnapshot(
  data: DashboardDataBundle,
  moment: DecisionMoment
): WorkbenchAnalysisSnapshot {
  const snapIdx = Math.min(
    Math.max(0, moment.momentIndex),
    Math.max(0, moment.snapshots.length - 1)
  );
  const snap = moment.snapshots[snapIdx]!;
  const isHome = moment.targetTeam === moment.homeTeam;
  const ourTeam = moment.targetTeam;
  const oppTeam = isHome ? moment.awayTeam : moment.homeTeam;
  const originalLineup = (isHome ? snap.homeLineup : snap.awayLineup) as Lineup5;
  const oppLineup = (isHome ? snap.awayLineup : snap.homeLineup) as Lineup5;
  const ourScore = isHome ? snap.homeScore : snap.awayScore;
  const oppScore = isHome ? snap.awayScore : snap.homeScore;
  const remainingSec = snap.remainingSec ?? parseClockSeconds(snap.clock);
  const gameSecRemaining =
    snap.period <= 4 ? (4 - snap.period) * 720 + remainingSec : remainingSec;

  const context: GameContext = {
    isHome,
    scoreMargin: ourScore - oppScore,
    period: snap.period,
    remainingSec,
    gameSecRemaining,
    recentPace: 98,
  };

  const evaluation = evaluateOpenSlots(
    data.model,
    originalLineup,
    originalLineup.slice(0, 4),
    oppLineup,
    snap.availableReserves,
    context,
    { maxResults: 3 }
  );
  const selectedOption =
    evaluation.options.find((o) => !o.isBaseline) ?? evaluation.baseline;
  const inspectedPlayerId =
    selectedOption.incomingPlayers[0] ?? originalLineup[0];
  const inspectedProfile = getPlayerProfile(
    inspectedPlayerId,
    data.rosters[ourTeam] ?? [],
    data.model,
    data.heatmaps,
    selectedOption.resultingLineup,
    oppLineup,
    context
  );

  return {
    scenario: {
      stageLabel: moment.stage,
      ourTeam,
      oppTeam,
      isHome,
      ourScore,
      oppScore,
      period: snap.period,
      clock: snap.clock,
      originalLineup,
      oppLineup,
    },
    evaluation,
    selectedOption,
    inspectedPlayerId,
    inspectedProfile,
    activeLineup: selectedOption.resultingLineup,
  };
}

export default function DashboardShell() {
  const [activeTab, setActiveTab] = useState<TabId>("workbench");
  const [data, setData] = useState<DashboardDataBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [selectedMomentIndex, setSelectedMomentIndex] = useState(0);
  const [overrideSnapshotIndex, setOverrideSnapshotIndex] = useState<number | null>(
    null
  );
  const [analysisSnapshot, setAnalysisSnapshot] =
    useState<WorkbenchAnalysisSnapshot | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);

    loadDashboardData(controller.signal)
      .then((bundle) => {
        setData(bundle);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to load dashboard data.");
      });

    return () => controller.abort();
  }, [reloadToken]);

  const activeMoment = useMemo(() => {
    if (!data || data.moments.length === 0) return null;
    const base = data.moments[selectedMomentIndex] ?? data.moments[0]!;
    if (overrideSnapshotIndex === null) return base;
    const clamped = Math.min(
      Math.max(0, overrideSnapshotIndex),
      Math.max(0, base.snapshots.length - 1)
    );
    return { ...base, momentIndex: clamped };
  }, [data, selectedMomentIndex, overrideSnapshotIndex]);

  const effectiveSnapshot = useMemo(() => {
    if (analysisSnapshot) return analysisSnapshot;
    if (!data || !activeMoment) return null;
    return buildFallbackSnapshot(data, activeMoment);
  }, [analysisSnapshot, data, activeMoment]);

  const handleSelectMoment = (momentIndex: number, snapshotIndex?: number) => {
    setSelectedMomentIndex(momentIndex);
    setOverrideSnapshotIndex(snapshotIndex ?? null);
    setAnalysisSnapshot(null);
  };

  const handleSendToWorkbench = (momentIndex: number, snapshotIndex: number) => {
    setSelectedMomentIndex(momentIndex);
    setOverrideSnapshotIndex(snapshotIndex);
    setAnalysisSnapshot(null);
    setActiveTab("workbench");
  };

  const handleOpenDeepBreakdown = (snapshot: WorkbenchAnalysisSnapshot) => {
    setAnalysisSnapshot(snapshot);
    setActiveTab("breakdown");
  };

  return (
    <div className="min-h-screen pb-12">
      {/* Sticky Dark Arena Top Bar */}
      <header className="arena-masthead">
        <div className="shell-rail">
          <div className="shell-brand"><span className="brand-mark" aria-hidden="true">6M</span><span>Sixth Man <em>Advantage</em></span></div>
          {/* 4-Tab Switcher */}
          <nav
            aria-label="Primary dashboard views"
            className="arena-nav"
          >
            {TABS.map(({ id, label, icon: Icon }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  aria-current={isActive ? "page" : undefined}
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="dashboard-content">
        {error ? (
          <div className="arena-bento-amber mx-auto mt-12 max-w-xl rounded-bento p-8 text-center">
            <h2 className="text-lg font-bold text-amber-warm">
              Unable to Load Precomputed Artifacts
            </h2>
            <p className="mt-2 text-sm text-ink-secondary">{error}</p>
            <button
              type="button"
              onClick={() => setReloadToken((n) => n + 1)}
              className="mt-5 inline-flex items-center gap-2 rounded-xl border border-arena-border-amber bg-amber-court/15 px-4 py-2 text-sm font-semibold text-amber-warm transition hover:bg-amber-court/25"
            >
              <RefreshCw className="h-4 w-4" />
              Retry Loading
            </button>
          </div>
        ) : !data || !activeMoment ? (
          <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard data">
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="arena-bento h-80 animate-pulse rounded-bento lg:col-span-7" />
              <div className="arena-bento h-80 animate-pulse rounded-bento lg:col-span-5" />
            </div>
            <div className="arena-bento h-64 animate-pulse rounded-bento" />
          </div>
        ) : (
          <>
            <div hidden={activeTab !== "workbench"}>
              <DecisionWorkbench
                model={data.model}
                rosters={data.rosters}
                heatmaps={data.heatmaps}
                moments={data.moments}
                activeMoment={activeMoment}
                onSelectMoment={handleSelectMoment}
                onAnalysisSnapshot={setAnalysisSnapshot}
                onOpenDeepBreakdown={handleOpenDeepBreakdown}
              />
            </div>

            {activeTab === "breakdown" && effectiveSnapshot && (
              <DeepBreakdown
                model={data.model}
                rosters={data.rosters}
                heatmaps={data.heatmaps}
                snapshot={effectiveSnapshot}
                onBackToCourt={() => setActiveTab("workbench")}
              />
            )}

            {activeTab === "replay" && (
              <HistoricalReplay
                moments={data.moments}
                model={data.model}
                selectedMomentIndex={selectedMomentIndex}
                onSelectMomentIndex={(idx) => handleSelectMoment(idx)}
                onSendToWorkbench={handleSendToWorkbench}
              />
            )}

            {activeTab === "evidence" && (
              <ModelEvidence validation={data.validation} />
            )}
          </>
        )}
      </main>
    </div>
  );
}
