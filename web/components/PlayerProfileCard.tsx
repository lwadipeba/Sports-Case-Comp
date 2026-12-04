"use client";

import React, { useMemo } from "react";
import {
  Crosshair,
  Eye,
  Flame,
  Lock,
  Shield,
  Sparkles,
  Swords,
  Users,
  X,
} from "lucide-react";
import { getTeamColors } from "../lib/teamColors";
import type { PlayerHeatmap, PlayerProfile } from "../types/dashboard";
import PlayerAvatar from "./PlayerAvatar";

export interface PlayerProfileCardProps {
  profile: PlayerProfile | null;
  heatmap?: PlayerHeatmap;
  oppTeam: string;
  lockedPlayers: string[];
  showingHeatmap: boolean;
  /** Sleek shot-strip mode for the Right Rail on the main Coach Court. */
  compact?: boolean;
  onToggleHeatmap: (playerId: string) => void;
  onSelectTeammate?: (playerId: string) => void;
  onClose?: () => void;
}

function formatSigned(val: number, decimals = 1): string {
  const rounded = Number(val.toFixed(decimals));
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(decimals)}`;
}

function formatStyleLabel(style: string | null): string | null {
  if (!style) return null;
  return style
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" · ");
}

export default function PlayerProfileCard({
  profile,
  heatmap,
  oppTeam,
  lockedPlayers,
  showingHeatmap,
  compact = false,
  onToggleHeatmap,
  onSelectTeammate,
  onClose,
}: PlayerProfileCardProps) {
  const lockedSet = useMemo(() => new Set(lockedPlayers), [lockedPlayers]);

  const topZones = useMemo(() => {
    if (!heatmap) return [];
    return [...heatmap.zones]
      .filter((z) => z.shots > 0)
      .sort((a, b) => b.points - a.points)
      .slice(0, compact ? 2 : 5);
  }, [heatmap, compact]);

  if (!profile) {
    return null;
  }

  /* SLIM SHOT-STRIP MODE (for main Timeout Right Rail) */
  if (compact) {
    return (
      <section
        aria-label={`Shot Profile: ${profile.name}`}
        className="arena-bento-cyan rounded-2xl p-3.5 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <PlayerAvatar
              nbaId={profile.nbaId}
              team={profile.team}
              name={profile.name}
              size="sm"
              locked={lockedSet.has(profile.playerId)}
              status={lockedSet.has(profile.playerId) ? "starter" : "reserve"}
            />
            <div className="min-w-0">
              <p className="truncate text-[10px] font-bold uppercase tracking-wider text-cyan-soft">
                Viewing Shot Profile
              </p>
              <p className="truncate text-xs font-extrabold text-ink-primary">
                {profile.name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onToggleHeatmap(profile.playerId)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                showingHeatmap
                  ? "border-cyan-soft bg-cyan-glow/20 text-cyan-soft"
                  : "border-arena-border-strong bg-arena-elevated text-ink-secondary hover:text-cyan-soft"
              }`}
            >
              <Eye className="h-3 w-3" />
              {showingHeatmap ? "On Court" : "Map"}
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close shot profile strip"
                className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-arena-border bg-arena-elevated text-ink-muted hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* PPG & eFG% Pill Row */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded-lg border border-arena-border bg-[#0b1222]/85 px-2.5 py-1 tabular-nums font-bold text-ink-primary">
            {profile.ppgPer36.toFixed(1)} <span className="font-normal text-ink-muted">PPG/36</span>
          </span>
          <span className="rounded-lg border border-arena-border bg-[#0b1222]/85 px-2.5 py-1 tabular-nums font-bold text-cyan-soft">
            {profile.efgPct !== null ? `${(profile.efgPct * 100).toFixed(1)}%` : "—"}{" "}
            <span className="font-normal text-ink-muted">eFG</span>
          </span>
          <span className="rounded-lg border border-arena-border bg-[#0b1222]/85 px-2.5 py-1 text-[10px] font-semibold text-ink-secondary">
            {profile.roleHint}
          </span>
        </div>

        {/* Top 2 Hot Zones */}
        {topZones.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {topZones.map((zone) => (
              <div
                key={zone.id}
                className="rounded-xl border border-arena-border bg-[#0b1222]/75 px-2.5 py-1.5"
              >
                <p className="truncate text-[10px] font-semibold text-ink-secondary">
                  {zone.label.replace(/\s*\([^)]*\)/, "")}
                </p>
                <p className="tabular-nums text-xs font-extrabold text-cyan-soft">
                  {(zone.fgPct * 100).toFixed(1)}% FG{" "}
                  <span className="text-[10px] font-normal text-ink-muted">
                    ({Math.round(zone.shareOfPoints * 100)}% pts)
                  </span>
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  /* FULL WIDE SPOTLIGHT MODE */
  const teamPalette = getTeamColors(profile.team);
  const styleLabel = formatStyleLabel(profile.playerStyle);

  return (
    <section
      aria-label={`Player Spotlight: ${profile.name}`}
      className="arena-bento-cyan rounded-bento p-5 sm:p-6"
    >
      <div className="flex flex-col gap-4 border-b border-arena-border pb-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-4 min-w-0">
          <PlayerAvatar
            nbaId={profile.nbaId}
            team={profile.team}
            name={profile.name}
            size="lg"
            locked={lockedSet.has(profile.playerId)}
            status={lockedSet.has(profile.playerId) ? "starter" : "reserve"}
          />

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                style={{
                  backgroundColor: `${teamPalette.primary}40`,
                  borderColor: `${teamPalette.secondary}70`,
                }}
                className="rounded-md border px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-ink-primary"
              >
                {profile.team || "NBA"}
              </span>
              <h3 className="truncate text-lg font-extrabold tracking-tight text-ink-primary sm:text-xl">
                {profile.name}
              </h3>
              <span className="rounded-full border border-arena-border-strong bg-arena-elevated px-2.5 py-0.5 text-xs font-semibold text-cyan-soft">
                {profile.roleHint}
              </span>
              {styleLabel && (
                <span className="rounded-full border border-amber-court/35 bg-amber-court/12 px-2.5 py-0.5 text-[11px] font-semibold text-amber-warm">
                  {styleLabel}
                </span>
              )}
            </div>
            <p className="mt-1 tabular-nums text-xs text-ink-secondary">
              {profile.gamesPlayed} GP · {profile.starts} Starts / {profile.reserveGames}{" "}
              Sub Games · {profile.possessions.toLocaleString()} poss ·{" "}
              {profile.totalShots.toLocaleString()} FGA
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleHeatmap(profile.playerId)}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              showingHeatmap
                ? "border-cyan-soft bg-cyan-glow/20 text-cyan-soft shadow-glow-cyan"
                : "border-arena-border-strong bg-arena-elevated text-ink-primary hover:border-cyan-glow/60 hover:text-cyan-soft"
            }`}
          >
            <Eye className="h-4 w-4" />
            {showingHeatmap ? "Viewing on Court Heatmap" : "Show on Court Heatmap"}
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close player spotlight"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-arena-border bg-arena-elevated text-ink-muted transition hover:border-arena-border-strong hover:text-ink-primary"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-2xl border border-arena-border bg-[#0b1222]/80 px-3.5 py-2.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Scoring Rate
          </span>
          <p className="mt-1 tabular-nums text-lg font-extrabold text-ink-primary">
            {profile.ppgPer36.toFixed(1)}{" "}
            <span className="text-[11px] font-medium text-ink-muted">pts/36</span>
          </p>
        </div>

        <div className="rounded-2xl border border-arena-border bg-[#0b1222]/80 px-3.5 py-2.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Efficiency (eFG%)
          </span>
          <p className="mt-1 tabular-nums text-lg font-extrabold text-ink-primary">
            {profile.efgPct !== null ? `${(profile.efgPct * 100).toFixed(1)}%` : "—"}
          </p>
        </div>

        <div className="rounded-2xl border border-arena-border bg-[#0b1222]/80 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <Flame className="h-3 w-3 text-cyan-glow" />
            Offense Impact
          </span>
          <p
            className={`mt-1 tabular-nums text-lg font-extrabold ${
              profile.offImpactPer100 >= 0 ? "text-cyan-soft" : "text-amber-warm"
            }`}
          >
            {formatSigned(profile.offImpactPer100)}{" "}
            <span className="text-[11px] font-medium text-ink-muted">/100</span>
          </p>
        </div>

        <div className="rounded-2xl border border-arena-border bg-[#0b1222]/80 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <Shield className="h-3 w-3 text-cyan-glow" />
            Defense Impact
          </span>
          <p
            className={`mt-1 tabular-nums text-lg font-extrabold ${
              profile.defImpactPer100 >= 0 ? "text-cyan-soft" : "text-amber-warm"
            }`}
          >
            {formatSigned(profile.defImpactPer100)}{" "}
            <span className="text-[11px] font-medium text-ink-muted">/100</span>
          </p>
        </div>

        <div className="col-span-2 rounded-2xl border border-arena-border bg-[#0b1222]/80 px-3.5 py-2.5 sm:col-span-1">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <Swords className="h-3 w-3 text-amber-warm" />
            Matchup vs {oppTeam}
          </span>
          <p
            className={`mt-1 tabular-nums text-lg font-extrabold ${
              profile.matchupFitPer100 >= 0.3
                ? "text-cyan-soft"
                : profile.matchupFitPer100 <= -0.3
                  ? "text-amber-warm"
                  : "text-ink-primary"
            }`}
          >
            {formatSigned(profile.matchupFitPer100)}{" "}
            <span className="text-[11px] font-medium text-ink-muted">/100</span>
          </p>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-arena-border bg-[#0b1222]/75 p-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-secondary">
              <Crosshair className="h-3.5 w-3.5 text-cyan-glow" />
              Shooting Zone Breakdown
            </span>
            <span className="text-[11px] text-ink-muted">Share of Points · FG%</span>
          </div>

          {topZones.length === 0 ? (
            <p className="mt-3 text-xs text-ink-muted">
              No 2025-26 play-by-play shot zones tracked for this player.
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {topZones.map((zone) => {
                const sharePct = Math.round(zone.shareOfPoints * 100);
                const fgPct = (zone.fgPct * 100).toFixed(1);
                const isEfficient =
                  zone.fgPct >= 0.45 || (zone.id.includes("3") && zone.fgPct >= 0.36);

                return (
                  <div key={zone.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-ink-primary">
                        {zone.label.replace(/\s*\([^)]*\)/, "")}
                      </span>
                      <span className="shrink-0 tabular-nums text-ink-secondary">
                        <strong className={isEfficient ? "text-cyan-soft" : "text-amber-warm"}>
                          {fgPct}% FG
                        </strong>{" "}
                        <span className="text-ink-muted">
                          ({zone.made}/{zone.shots}) ·
                        </span>{" "}
                        <span className="font-semibold text-ink-primary">{sharePct}% pts</span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.05]">
                      <div
                        style={{ width: `${Math.max(8, Math.min(100, sharePct))}%` }}
                        className={`h-full rounded-full ${
                          isEfficient ? "capsule-cyan" : "capsule-amber"
                        }`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-arena-border bg-[#0b1222]/75 p-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-secondary">
              <Users className="h-3.5 w-3.5 text-cyan-glow" />
              Top Compatible Teammates
            </span>
            <span className="text-[11px] text-ink-muted">Pair Lift / 100</span>
          </div>

          {profile.topCompatibleTeammates.length === 0 ? (
            <p className="mt-3 text-xs text-ink-muted">
              No teammate pairing evidence available on this roster.
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {profile.topCompatibleTeammates.map((mate) => {
                const isLockedOnCourt = lockedSet.has(mate.playerId);
                const isPos = mate.netPairPer100 >= 0;

                return (
                  <button
                    key={mate.playerId}
                    type="button"
                    onClick={() => onSelectTeammate?.(mate.playerId)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-arena-border bg-arena-surface/75 p-2.5 text-left transition hover:border-cyan-glow/50 hover:bg-arena-elevated"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <PlayerAvatar
                        team={profile.team}
                        name={mate.name}
                        size="xs"
                        locked={isLockedOnCourt}
                        status={isLockedOnCourt ? "starter" : "reserve"}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-bold text-ink-primary">
                            {mate.name}
                          </span>
                          {isLockedOnCourt && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-cyan-glow/50 bg-cyan-glow/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-cyan-soft">
                              <Lock className="h-2.5 w-2.5" />
                              Locked on Court
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[10px] text-ink-muted">
                          {mate.roleHint} · {mate.pairPossessions.toLocaleString()} poss
                        </p>
                      </div>
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 tabular-nums text-sm font-extrabold ${
                        isPos ? "text-cyan-soft" : "text-amber-warm"
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      {formatSigned(mate.netPairPer100)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
