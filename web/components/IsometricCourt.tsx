"use client";

import React, { useMemo, useState } from "react";
import { Eye, Plus, Sparkles, X } from "lucide-react";
import type {
  HeatmapsArtifact,
  RosterPlayer,
  RostersArtifact,
  SubstitutionOption,
} from "../types/dashboard";
import PlayerAvatar from "./PlayerAvatar";

export interface IsometricCourtProps {
  ourTeam: string;
  /** 5 half-court sockets; string = occupied playerId, null = DROP PLAYER HERE. */
  slots: Array<string | null>;
  /** Original 5-player unit on the floor before substitutions. */
  originalLineup: readonly string[];
  rosters: RostersArtifact;
  selectedSlotIndex: number | null;
  activeDropSlot: number | null;
  highlightedOption: SubstitutionOption | null;
  inspectedPlayerId: string | null;
  showHeatmapOverlay: boolean;
  heatmaps: HeatmapsArtifact;
  onSelectSlot: (slotIndex: number) => void;
  onSitSlot: (slotIndex: number) => void;
  onInspectPlayer: (playerId: string, openHeatmap?: boolean) => void;
  onCloseHeatmap: () => void;
  onDropPlayerOnSlot: (playerId: string, slotIndex: number) => void;
}

const VB_W = 780;
const VB_H = 510;
const ORIGIN_X = 278;
const ORIGIN_Y = 76;
// Spacious, tall 2.5D Isometric Half-Court projection (u: 0 baseline -> 47 half-court, v: 0 -> 50 sidelines)
const UX = -3.45;
const UY = 6.15;
const VX = 7.65;
const VY = 1.85;
const SLAB_DEPTH = 20;

function iso(u: number, v: number, z = 0): [number, number] {
  return [
    ORIGIN_X + u * UX + v * VX,
    ORIGIN_Y + u * UY + v * VY - z,
  ];
}

function isoPts(pts: Array<[number, number, number?]>): string {
  return pts
    .map(([u, v, z = 0]) => {
      const [x, y] = iso(u, v, z);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function arcPath(
  centerU: number,
  centerV: number,
  radius: number,
  startDeg: number,
  endDeg: number,
  steps = 32
): string {
  const parts: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = startDeg + ((endDeg - startDeg) * i) / steps;
    const rad = (t * Math.PI) / 180;
    const u = centerU + radius * Math.cos(rad);
    const v = centerV + radius * Math.sin(rad);
    const [x, y] = iso(u, v);
    parts.push(`${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return parts.join(" ");
}

function halfCourtThreePointPath(): string {
  const hoopU = 5.25;
  const cornerU = 14;
  const radius = 23.75;
  const dx = cornerU - hoopU;
  const dy = Math.sqrt(radius * radius - dx * dx);
  const startAngle = Math.atan2(-dy, dx);
  const endAngle = Math.atan2(dy, dx);

  const [c1x, c1y] = iso(0, 25 - dy);
  const [j1x, j1y] = iso(cornerU, 25 - dy);
  const parts: string[] = [
    `M ${c1x.toFixed(1)} ${c1y.toFixed(1)}`,
    `L ${j1x.toFixed(1)} ${j1y.toFixed(1)}`,
  ];

  const steps = 40;
  for (let i = 1; i <= steps; i += 1) {
    const a = startAngle + ((endAngle - startAngle) * i) / steps;
    const u = hoopU + radius * Math.cos(a);
    const v = 25 + radius * Math.sin(a);
    const [x, y] = iso(u, v);
    parts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
  }

  const [c2x, c2y] = iso(0, 25 + dy);
  parts.push(`L ${c2x.toFixed(1)} ${c2y.toFixed(1)}`);
  return parts.join(" ");
}

// 5 clear basketball position sockets spaced across our half-court
const HALF_COURT_SOCKETS: ReadonlyArray<{
  posLabel: string;
  u: number;
  v: number;
}> = [
  { posLabel: "PG · Point", u: 37, v: 24 },
  { posLabel: "SG · Shooting Guard", u: 24, v: 7 },
  { posLabel: "SF · Small Forward", u: 31, v: 42 },
  { posLabel: "PF · Power Forward", u: 8, v: 7 },
  { posLabel: "C · Center", u: 12, v: 37 },
];

function getShortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) return name;
  return `${parts[0]![0]}. ${parts.slice(1).join(" ")}`;
}

export default function IsometricCourt({
  ourTeam,
  slots,
  originalLineup,
  rosters,
  selectedSlotIndex,
  activeDropSlot,
  highlightedOption,
  inspectedPlayerId,
  showHeatmapOverlay,
  heatmaps,
  onSelectSlot,
  onSitSlot,
  onInspectPlayer,
  onCloseHeatmap,
  onDropPlayerOnSlot,
}: IsometricCourtProps) {
  const [nativeDragSlot, setNativeDragSlot] = useState<number | null>(null);

  const playerLookup = useMemo(() => {
    const map = new Map<string, RosterPlayer>();
    for (const list of Object.values(rosters)) {
      for (const p of list) map.set(p.id, p);
    }
    return map;
  }, [rosters]);

  // Preview incoming substitute(s) inside open or swapped slots when a Top 3 card is active
  const previewSlotAssignments = useMemo(() => {
    const assignment = new Map<number, { incomingId: string; replacesId?: string }>();
    if (!highlightedOption || highlightedOption.isBaseline) return assignment;

    const incomingQueue = [...highlightedOption.incomingPlayers];
    const outgoingSet = new Set(highlightedOption.outgoingPlayers);

    slots.forEach((pid, idx) => {
      if (pid === null && incomingQueue.length > 0) {
        const nextIn = incomingQueue.shift()!;
        assignment.set(idx, {
          incomingId: nextIn,
          replacesId: originalLineup[idx],
        });
      }
    });

    slots.forEach((pid, idx) => {
      if (pid !== null && outgoingSet.has(pid) && incomingQueue.length > 0) {
        const nextIn = incomingQueue.shift()!;
        assignment.set(idx, {
          incomingId: nextIn,
          replacesId: pid,
        });
      }
    });

    return assignment;
  }, [highlightedOption, slots, originalLineup]);

  // Memoized 2.5D Isometric Half-Court SVG paths
  const courtGeo = useMemo(() => {
    const topDeck = isoPts([
      [0, 0],
      [0, 50],
      [47, 50],
      [47, 0],
    ]);
    const frontWall = isoPts([
      [47, 0, 0],
      [47, 50, 0],
      [47, 50, -SLAB_DEPTH],
      [47, 0, -SLAB_DEPTH],
    ]);
    const rightWall = isoPts([
      [0, 50, 0],
      [47, 50, 0],
      [47, 50, -SLAB_DEPTH],
      [0, 50, -SLAB_DEPTH],
    ]);
    const keyPoly = isoPts([
      [0, 17],
      [19, 17],
      [19, 33],
      [0, 33],
    ]);
    const ftArc = arcPath(19, 25, 6, -90, 90, 28);
    const restrictedArc = arcPath(5.25, 25, 4, -90, 90, 24);
    const threePtArc = halfCourtThreePointPath();
    const halfCourtCircle = arcPath(47, 25, 6, -90, 90, 28);

    const plankLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (let v = 5; v < 50; v += 5) {
      const [x1, y1] = iso(0, v);
      const [x2, y2] = iso(47, v);
      plankLines.push({ x1, y1, x2, y2 });
    }

    const stanchionBase = iso(-1.5, 25, 0);
    const stanchionElbow = iso(-1.5, 25, 28);
    const stanchionArm = iso(3.8, 25, 27);
    const backboard = isoPts([
      [4, 21.5, 21],
      [4, 28.5, 21],
      [4, 28.5, 31],
      [4, 21.5, 31],
    ]);
    const shooterSquare = isoPts([
      [4, 23.8, 22.8],
      [4, 26.2, 22.8],
      [4, 26.2, 26.2],
      [4, 23.8, 26.2],
    ]);
    const rim = iso(5.25, 25, 23);

    return {
      topDeck,
      frontWall,
      rightWall,
      keyPoly,
      ftArc,
      restrictedArc,
      threePtArc,
      halfCourtCircle,
      plankLines,
      stanchionBase,
      stanchionElbow,
      stanchionArm,
      backboard,
      shooterSquare,
      rim,
    };
  }, []);

  // Compatibility connection arcs between Locked teammates and previewed Incoming player(s)
  const compatibilityArcs = useMemo(() => {
    if (!highlightedOption || highlightedOption.isBaseline || showHeatmapOverlay) {
      return [];
    }
    const lockedCoords: Array<{ idx: number; x: number; y: number }> = [];
    const incomingCoords: Array<{ idx: number; x: number; y: number }> = [];

    HALF_COURT_SOCKETS.forEach((slotDef, idx) => {
      const [x, y] = iso(slotDef.u, slotDef.v);
      if (previewSlotAssignments.has(idx)) {
        incomingCoords.push({ idx, x, y });
      } else if (slots[idx] !== null) {
        lockedCoords.push({ idx, x, y });
      }
    });

    const arcs: Array<{ key: string; d: string; x1: number; y1: number }> = [];
    for (const inc of incomingCoords) {
      for (const lock of lockedCoords) {
        const mx = (inc.x + lock.x) / 2;
        const my = (inc.y + lock.y) / 2 - 30;
        arcs.push({
          key: `${inc.idx}-${lock.idx}`,
          d: `M ${inc.x.toFixed(1)} ${inc.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${lock.x.toFixed(1)} ${lock.y.toFixed(1)}`,
          x1: inc.x,
          y1: inc.y,
        });
      }
    }
    return arcs;
  }, [highlightedOption, showHeatmapOverlay, previewSlotAssignments, slots]);

  // 9x10 PBP Shot Profile Heatmap cells projected onto half-court
  const inspectedHeatmap = inspectedPlayerId ? heatmaps[inspectedPlayerId] : undefined;
  const heatmapCells = useMemo(() => {
    if (!showHeatmapOverlay || !inspectedHeatmap) return [];
    const grid = inspectedHeatmap.grid;
    const rows = grid.length || 9;
    const cols = grid[0]?.length || 10;
    let maxVal = 0;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        maxVal = Math.max(maxVal, grid[r]?.[c] ?? 0);
      }
    }
    if (maxVal <= 0) return [];

    const cells: Array<{
      key: string;
      points: string;
      cx: number;
      cy: number;
      intensity: number;
    }> = [];

    for (let r = 0; r < rows; r += 1) {
      const uTop = 47 * (1 - r / rows);
      const uBot = 47 * (1 - (r + 1) / rows);
      for (let c = 0; c < cols; c += 1) {
        const val = grid[r]?.[c] ?? 0;
        if (val <= 0) continue;
        const vLeft = 50 * (c / cols);
        const vRight = 50 * ((c + 1) / cols);
        const intensity = Math.min(1, val / maxVal);
        const [cx, cy] = iso((uTop + uBot) / 2, (vLeft + vRight) / 2);
        cells.push({
          key: `${r}-${c}`,
          points: isoPts([
            [uTop, vLeft],
            [uTop, vRight],
            [uBot, vRight],
            [uBot, vLeft],
          ]),
          cx,
          cy,
          intensity,
        });
      }
    }
    return cells;
  }, [inspectedHeatmap, showHeatmapOverlay]);

  const topHeatmapZones = useMemo(() => {
    if (!inspectedHeatmap) return [];
    return [...inspectedHeatmap.zones]
      .sort((a, b) => b.points - a.points)
      .slice(0, 3);
  }, [inspectedHeatmap]);

  return (
    <div className="relative overflow-hidden rounded-bento border border-arena-border-cyan/65 bg-[#0b1222]/92 shadow-bento-glass">
      {/* Slim Court Header / Shot Profile Exit Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-arena-border px-4 py-2.5">
        {showHeatmapOverlay && inspectedPlayerId ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onCloseHeatmap}
              className="inline-flex items-center gap-2 rounded-full border border-cyan-glow/75 bg-cyan-glow/20 px-3.5 py-1 text-xs font-bold text-cyan-soft shadow-glow-cyan transition hover:bg-cyan-glow/30"
            >
              <span>Viewing Shot Profile: {inspectedPlayerId}</span>
              <X className="h-3.5 w-3.5" />
            </button>
            {inspectedHeatmap ? (
              <span className="tabular-nums text-xs text-ink-secondary">
                {inspectedHeatmap.totalShots} FGA · {(inspectedHeatmap.efgPct * 100).toFixed(1)}% eFG
              </span>
            ) : (
              <span className="text-xs text-amber-warm">No 2025-26 FGA tracked</span>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-extrabold text-cyan-soft">
              <span className="h-2.5 w-2.5 rounded-full bg-cyan-glow shadow-[0_0_8px_#38bdf8]" />
              {ourTeam} Timeout Court
            </span>
            {highlightedOption && !highlightedOption.isBaseline && (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-glow/35 bg-cyan-glow/10 px-2.5 py-0.5 text-[11px] font-medium text-cyan-soft">
                <Sparkles className="h-3 w-3" />
                Previewing Fit Arcs
              </span>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 text-[11px] text-ink-muted">
          {showHeatmapOverlay ? (
            <button
              type="button"
              onClick={onCloseHeatmap}
              className="rounded-lg border border-arena-border px-2.5 py-1 text-xs font-semibold text-ink-secondary transition hover:border-cyan-glow/50 hover:text-ink-primary"
            >
              Back to 5 Slots
            </button>
          ) : (
            <span>Drag player photo into any socket · Tap × to sit</span>
          )}
        </div>
      </div>

      {/* HUGE Center-Stage 2.5D Isometric Half-Court + 5 Photo Sockets */}
      <div className="relative mx-auto w-full select-none aspect-[780/510]">
        <svg
          viewBox={`0 0 ${VB_W} ${VB_H}`}
          className="h-full w-full"
          aria-label="Our team isometric half-court board"
        >
          <defs>
            <linearGradient id="hcHeroDeckGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#1b2840" />
              <stop offset="55%" stopColor="#131f35" />
              <stop offset="100%" stopColor="#0c1425" />
            </linearGradient>
            <radialGradient id="hcHeroPaintGlow" cx="56%" cy="28%" r="48%">
              <stop offset="0%" stopColor="rgba(56, 189, 248, 0.25)" />
              <stop offset="100%" stopColor="rgba(56, 189, 248, 0)" />
            </radialGradient>
            <filter id="hcHeroNeon" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="3.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="hcHeroHeatBlur" x="-45%" y="-45%" width="190%" height="190%">
              <feGaussianBlur stdDeviation="9" />
            </filter>
          </defs>

          <ellipse
            cx={390}
            cy={275}
            rx={310}
            ry={165}
            fill="rgba(56, 189, 248, 0.08)"
            filter="url(#hcHeroHeatBlur)"
          />

          <polygon
            points={courtGeo.frontWall}
            fill="#09111f"
            stroke="rgba(56, 189, 248, 0.25)"
            strokeWidth="1"
          />
          <polygon
            points={courtGeo.rightWall}
            fill="#070d18"
            stroke="rgba(148, 163, 184, 0.18)"
            strokeWidth="1"
          />

          <polygon
            points={courtGeo.topDeck}
            fill="url(#hcHeroDeckGrad)"
            stroke="rgba(92, 225, 230, 0.6)"
            strokeWidth="1.8"
          />
          <polygon points={courtGeo.topDeck} fill="url(#hcHeroPaintGlow)" />

          {courtGeo.plankLines.map((ln, idx) => (
            <line
              key={idx}
              x1={ln.x1}
              y1={ln.y1}
              x2={ln.x2}
              y2={ln.y2}
              stroke="rgba(148, 163, 184, 0.07)"
              strokeWidth="1"
            />
          ))}

          <g filter="url(#hcHeroNeon)">
            <polygon
              points={courtGeo.keyPoly}
              fill="rgba(56, 189, 248, 0.08)"
              stroke="rgba(92, 225, 230, 0.7)"
              strokeWidth="1.4"
            />
            <path
              d={courtGeo.ftArc}
              fill="none"
              stroke="rgba(92, 225, 230, 0.55)"
              strokeWidth="1.3"
            />
            <path
              d={courtGeo.restrictedArc}
              fill="none"
              stroke="rgba(92, 225, 230, 0.8)"
              strokeWidth="1.4"
            />
            <path
              d={courtGeo.threePtArc}
              fill="none"
              stroke="rgba(56, 189, 248, 0.82)"
              strokeWidth="1.8"
            />
            <path
              d={courtGeo.halfCourtCircle}
              fill="rgba(56, 189, 248, 0.05)"
              stroke="rgba(226, 232, 240, 0.35)"
              strokeWidth="1.3"
            />
          </g>

          {/* 9x10 Spatial Shot Heatmap Overlay */}
          {showHeatmapOverlay && heatmapCells.length > 0 && (
            <g>
              {heatmapCells.map((cell) => {
                const isHot = cell.intensity >= 0.55;
                const fillColor = isHot
                  ? `rgba(249, 115, 22, ${(0.28 + cell.intensity * 0.55).toFixed(2)})`
                  : `rgba(56, 189, 248, ${(0.18 + cell.intensity * 0.45).toFixed(2)})`;
                return (
                  <g key={cell.key}>
                    <polygon
                      points={cell.points}
                      fill={fillColor}
                      stroke="rgba(248, 250, 252, 0.14)"
                      strokeWidth="0.7"
                    />
                    {cell.intensity >= 0.25 && (
                      <circle
                        cx={cell.cx}
                        cy={cell.cy}
                        r={10 + cell.intensity * 18}
                        fill={
                          isHot
                            ? `rgba(251, 146, 60, ${(cell.intensity * 0.55).toFixed(2)})`
                            : `rgba(92, 225, 230, ${(cell.intensity * 0.42).toFixed(2)})`
                        }
                        filter="url(#hcHeroHeatBlur)"
                      />
                    )}
                  </g>
                );
              })}
            </g>
          )}

          {/* Compatibility Arcs between Locked teammates & Previewed Sub */}
          {!showHeatmapOverlay &&
            compatibilityArcs.map((arc) => (
              <g key={arc.key}>
                <path
                  d={arc.d}
                  fill="none"
                  stroke="rgba(92, 225, 230, 0.82)"
                  strokeWidth="2.5"
                  strokeDasharray="7 4"
                  filter="url(#hcHeroNeon)"
                />
                <circle
                  cx={arc.x1}
                  cy={arc.y1}
                  r={4.5}
                  fill="#5ce1e6"
                  filter="url(#hcHeroNeon)"
                />
              </g>
            ))}

          {/* 3D Stanchion & Glass Backboard */}
          <g>
            <polyline
              points={`${courtGeo.stanchionBase[0]},${courtGeo.stanchionBase[1]} ${courtGeo.stanchionElbow[0]},${courtGeo.stanchionElbow[1]} ${courtGeo.stanchionArm[0]},${courtGeo.stanchionArm[1]}`}
              fill="none"
              stroke="#64748b"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polygon
              points={courtGeo.backboard}
              fill="rgba(226, 232, 240, 0.14)"
              stroke="rgba(92, 225, 230, 0.9)"
              strokeWidth="1.4"
            />
            <polygon
              points={courtGeo.shooterSquare}
              fill="none"
              stroke="rgba(249, 115, 22, 0.85)"
              strokeWidth="1.1"
            />
            <ellipse
              cx={courtGeo.rim[0]}
              cy={courtGeo.rim[1]}
              rx={7}
              ry={3.8}
              fill="none"
              stroke="#f97316"
              strokeWidth="2.2"
            />
          </g>
        </svg>

        {/* 5 BIG TACTILE DRAG-AND-DROP PHOTO SOCKETS */}
        {!showHeatmapOverlay && (
          <div className="pointer-events-none absolute inset-0">
            {HALF_COURT_SOCKETS.map((socketDef, idx) => {
              const [x, y] = iso(socketDef.u, socketDef.v);
              const leftPct = (x / VB_W) * 100;
              const topPct = (y / VB_H) * 100;

              const lockedId = slots[idx] ?? null;
              const preview = previewSlotAssignments.get(idx);
              const displayPlayerId = preview?.incomingId ?? lockedId;
              const isLocked = lockedId !== null;
              const isPreview = Boolean(preview);
              const isSelectedTarget = selectedSlotIndex === idx;
              const isDragTarget = activeDropSlot === idx || nativeDragSlot === idx;
              const meta = displayPlayerId ? playerLookup.get(displayPlayerId) : undefined;

              return (
                <div
                  key={socketDef.posLabel}
                  data-court-slot={idx}
                  style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                  className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (nativeDragSlot !== idx) setNativeDragSlot(idx);
                  }}
                  onDragLeave={() => {
                    if (nativeDragSlot === idx) setNativeDragSlot(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setNativeDragSlot(null);
                    const droppedId = e.dataTransfer.getData("text/plain");
                    if (droppedId) {
                      onDropPlayerOnSlot(droppedId, idx);
                    }
                  }}
                >
                  {displayPlayerId ? (
                    /* Occupied Tactile Photo Socket */
                    <div
                      onClick={() => onInspectPlayer(displayPlayerId, true)}
                      className={`group relative flex min-w-[132px] cursor-pointer items-center gap-2.5 rounded-2xl border px-3 py-2 backdrop-blur-md transition-all sm:min-w-[152px] ${
                        isDragTarget
                          ? "scale-108 border-cyan-soft bg-cyan-glow/30 shadow-glow-cyan ring-4 ring-cyan-glow/40"
                          : isPreview
                            ? "border-cyan-soft bg-[#0e243d]/95 shadow-glow-cyan ring-2 ring-cyan-glow/60"
                            : isSelectedTarget
                              ? "border-cyan-soft bg-[#11243e]/95 shadow-glow-cyan"
                              : "border-cyan-glow/55 bg-[#0c1629]/92 shadow-[0_10px_28px_rgba(3,7,18,0.72)] hover:border-cyan-soft"
                      }`}
                    >
                      <PlayerAvatar
                        nbaId={meta?.nbaId}
                        team={ourTeam}
                        name={displayPlayerId}
                        size="md"
                        locked={isLocked && !isPreview}
                        status={isPreview ? "reserve" : "starter"}
                      />

                      <div className="min-w-0 flex-1 pr-3">
                        <p className="truncate text-xs font-extrabold text-ink-primary">
                          {getShortName(displayPlayerId)}
                        </p>
                        <p className="truncate text-[10px] font-medium text-cyan-soft/90">
                          {isPreview
                            ? `IN · for ${getShortName(preview?.replacesId ?? "")}`
                            : meta?.roleHint ?? "Active"}
                        </p>
                      </div>

                      {/* Sit / Empty Slot (×) Button */}
                      {isLocked && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSitSlot(idx);
                          }}
                          title={`Sit ${displayPlayerId} (open ${socketDef.posLabel})`}
                          aria-label={`Sit ${displayPlayerId}`}
                          className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border border-amber-court/70 bg-[#1a1318] text-amber-warm shadow-md transition hover:scale-110 hover:bg-amber-court hover:text-slate-950"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {/* Quick Shot Map Cue */}
                      <span
                        title="Tap card for Shot Map"
                        className="absolute -bottom-1.5 right-2 inline-flex items-center gap-0.5 rounded-full border border-arena-border-strong bg-arena-elevated px-1.5 py-0.2 text-[9px] text-ink-secondary opacity-0 transition group-hover:opacity-100"
                      >
                        <Eye className="h-2.5 w-2.5 text-cyan-soft" />
                        Map
                      </span>
                    </div>
                  ) : (
                    /* Empty OPEN Socket: DROP PLAYER HERE */
                    <button
                      type="button"
                      onClick={() => onSelectSlot(idx)}
                      className={`flex min-w-[132px] flex-col items-center justify-center rounded-2xl border-2 border-dashed px-3.5 py-3 text-center backdrop-blur-md transition-all sm:min-w-[152px] ${
                        isDragTarget || isSelectedTarget
                          ? "scale-108 border-cyan-soft bg-cyan-glow/25 text-cyan-soft shadow-glow-cyan ring-4 ring-cyan-glow/35"
                          : "border-cyan-glow/60 bg-[#0d192e]/85 text-cyan-soft/90 shadow-[0_0_18px_rgba(56,189,248,0.18)] hover:border-cyan-soft hover:bg-cyan-glow/15"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider">
                        <Plus className="h-3.5 w-3.5" />
                        DROP PLAYER HERE
                      </span>
                      <span className="mt-0.5 text-[10px] text-ink-secondary">
                        {isDragTarget
                          ? "Release to Lock In"
                          : isSelectedTarget
                            ? "Now Tap Bench Card"
                            : "Open Slot"}
                      </span>
                    </button>
                  )}

                  {/* Crisp Position Label Underneath the Socket */}
                  <span className="mt-1.5 whitespace-nowrap rounded-full border border-arena-border bg-[#090e19]/90 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-ink-secondary shadow-sm">
                    {socketDef.posLabel}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Shot Heatmap Zone Callout Strip */}
        {showHeatmapOverlay && topHeatmapZones.length > 0 && (
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {topHeatmapZones.map((zone) => (
                <div
                  key={zone.id}
                  className="rounded-xl border border-arena-border-strong bg-[#0b111e]/90 px-2.5 py-1.5 backdrop-blur-md"
                >
                  <p className="text-[10px] font-medium text-ink-secondary">
                    {zone.label.replace(/\s*\([^)]*\)/, "")}
                  </p>
                  <p className="tabular-nums text-xs font-semibold text-cyan-soft">
                    {(zone.fgPct * 100).toFixed(1)}% FG{" "}
                    <span className="text-[10px] font-normal text-ink-muted">
                      ({zone.made}/{zone.shots} · {(zone.shareOfPoints * 100).toFixed(0)}% pts)
                    </span>
                  </p>
                </div>
              ))}
            </div>
            <div className="hidden items-center gap-2 rounded-xl border border-arena-border bg-[#0b111e]/88 px-2.5 py-1.5 text-[10px] text-ink-muted backdrop-blur-md sm:flex">
              <span className="inline-block h-2 w-2 rounded-full bg-cyan-glow" /> Low
              <span className="inline-block h-2 w-2 rounded-full bg-amber-court" /> High Pts
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
