"use client";

import { useId } from "react";
import { Lock } from "lucide-react";
import { getTeamColors } from "../lib/teamColors";

export type JerseySize = "xs" | "sm" | "md" | "lg";
export type JerseyStatus = "starter" | "reserve" | "opponent" | "default";

export interface JerseyBadgeProps {
  team: string;
  name: string;
  size?: JerseySize;
  locked?: boolean;
  status?: JerseyStatus;
  className?: string;
}

const SIZE_MAP: Record<JerseySize, { px: number; fontSize: number; lockClass: string }> = {
  xs: { px: 28, fontSize: 13, lockClass: "-right-1 -top-1 h-3.5 w-3.5" },
  sm: { px: 36, fontSize: 14, lockClass: "-right-1 -top-1 h-4 w-4" },
  md: { px: 48, fontSize: 14, lockClass: "-right-1.5 -top-1.5 h-4 w-4" },
  lg: { px: 64, fontSize: 15, lockClass: "-right-1.5 -top-1.5 h-5 w-5" },
};

/**
 * Extracts a crisp 2-letter monogram from a canonical NBA player name
 * (e.g. "Shai Gilgeous-Alexander" -> "SG", "O.G. Anunoby" -> "OA").
 */
export function getPlayerMonogram(name: string): string {
  const cleaned = name
    .replace(/\./g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (cleaned.length === 0) return "??";
  if (cleaned.length === 1) {
    return cleaned[0]!.slice(0, 2).toUpperCase();
  }
  const first = cleaned[0]![0] ?? "";
  const second = cleaned[1]![0] ?? "";
  return `${first}${second}`.toUpperCase();
}

export default function JerseyBadge({
  team,
  name,
  size = "md",
  locked = false,
  status = "default",
  className = "",
}: JerseyBadgeProps) {
  const uid = useId().replace(/:/g, "");
  const palette = getTeamColors(team);
  const monogram = getPlayerMonogram(name);
  const { px, fontSize, lockClass } = SIZE_MAP[size];

  const statusRing =
    status === "opponent"
      ? "drop-shadow(0 0 8px rgba(249, 115, 22, 0.35))"
      : status === "starter"
      ? "drop-shadow(0 0 8px rgba(56, 189, 248, 0.32))"
      : status === "reserve"
      ? "drop-shadow(0 0 6px rgba(92, 225, 230, 0.22))"
      : undefined;

  return (
    <div
      className={`relative inline-flex shrink-0 select-none items-center justify-center ${className}`}
      style={{ width: px, height: px }}
      aria-label={`${name} (${team}) jersey`}
    >
      <svg
        viewBox="0 0 64 64"
        width={px}
        height={px}
        style={statusRing ? { filter: statusRing } : undefined}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`jersey-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={palette.primary} stopOpacity="1" />
            <stop offset="100%" stopColor="#090E19" stopOpacity="0.45" />
          </linearGradient>
        </defs>

        {/* Jersey body (basketball singlet cut with shoulder straps & armhole curves) */}
        <path
          d="M 18 7 L 24 7 C 26 14, 38 14, 40 7 L 46 7 L 50 10 C 47 18, 48 25, 53 30 L 53 55 C 53 57.5, 51 59, 48.5 59 L 15.5 59 C 13 59, 11 57.5, 11 55 L 11 30 C 16 25, 17 18, 14 10 Z"
          fill={palette.primary}
          stroke={palette.secondary}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />

        {/* Subtle dark-arena depth shading */}
        <path
          d="M 18 7 L 24 7 C 26 14, 38 14, 40 7 L 46 7 L 50 10 C 47 18, 48 25, 53 30 L 53 55 C 53 57.5, 51 59, 48.5 59 L 15.5 59 C 13 59, 11 57.5, 11 55 L 11 30 C 16 25, 17 18, 14 10 Z"
          fill={`url(#jersey-grad-${uid})`}
          opacity="0.45"
        />

        {/* Inner collar trim */}
        <path
          d="M 23.2 7.5 C 25.5 15.5, 38.5 15.5, 40.8 7.5"
          fill="none"
          stroke={palette.secondary}
          strokeWidth="2"
          strokeLinecap="round"
        />

        {/* Side panel accents */}
        <line
          x1="14.5"
          y1="32"
          x2="14.5"
          y2="55"
          stroke={palette.secondary}
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity="0.7"
        />
        <line
          x1="49.5"
          y1="32"
          x2="49.5"
          y2="55"
          stroke={palette.secondary}
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity="0.7"
        />

        {/* Player monogram */}
        <text
          x="32"
          y="39"
          textAnchor="middle"
          dominantBaseline="central"
          fill={palette.text}
          fontSize={fontSize}
          fontWeight="800"
          letterSpacing="0.8"
          style={{ fontFamily: "var(--font-mono)" }}
        >
          {monogram}
        </text>
      </svg>

      {locked && (
        <span
          className={`absolute inline-flex items-center justify-center rounded-full border border-arena-border-cyan bg-arena-bg text-cyan-soft shadow-glow-cyan ${lockClass}`}
          title="Locked on court"
        >
          <Lock className="h-2.5 w-2.5" />
        </span>
      )}
    </div>
  );
}
