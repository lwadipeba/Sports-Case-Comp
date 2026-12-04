"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import { getTeamColors } from "../lib/teamColors";
import JerseyBadge, { type JerseySize, type JerseyStatus } from "./JerseyBadge";

export interface PlayerAvatarProps {
  nbaId?: string;
  team: string;
  name: string;
  size?: JerseySize;
  locked?: boolean;
  status?: JerseyStatus;
  className?: string;
}

const AVATAR_SIZE: Record<
  JerseySize,
  { px: number; ring: string; lockClass: string }
> = {
  xs: { px: 28, ring: "border-[1.5px]", lockClass: "-right-1 -top-1 h-3.5 w-3.5" },
  sm: { px: 36, ring: "border-2", lockClass: "-right-1 -top-1 h-4 w-4" },
  md: { px: 48, ring: "border-2", lockClass: "-right-1.5 -top-1.5 h-4 w-4" },
  lg: { px: 64, ring: "border-2", lockClass: "-right-1.5 -top-1.5 h-5 w-5" },
};

export function getNbaHeadshotUrl(nbaId?: string): string | null {
  const trimmed = nbaId?.trim();
  if (!trimmed) return null;
  return `https://cdn.nba.com/headshots/nba/latest/260x190/${encodeURIComponent(
    trimmed
  )}.png`;
}

/**
 * Renders an NBA player headshot portrait framed in a dark-arena team-colored ring,
 * automatically falling back to the offline SVG `<JerseyBadge />` if `nbaId` is
 * missing or the headshot image fails to load.
 */
export default function PlayerAvatar({
  nbaId,
  team,
  name,
  size = "md",
  locked = false,
  status = "default",
  className = "",
}: PlayerAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = getNbaHeadshotUrl(nbaId);

  if (!src || failedSrc === src) {
    return (
      <JerseyBadge
        team={team}
        name={name}
        size={size}
        locked={locked}
        status={status}
        className={className}
      />
    );
  }

  const palette = getTeamColors(team);
  const { px, ring, lockClass } = AVATAR_SIZE[size];

  const ringColor =
    status === "opponent"
      ? "rgba(249, 115, 22, 0.72)"
      : status === "starter"
      ? "rgba(56, 189, 248, 0.72)"
      : palette.secondary;

  const glowShadow =
    status === "opponent"
      ? "0 0 12px rgba(249, 115, 22, 0.28)"
      : status === "starter"
      ? "0 0 12px rgba(56, 189, 248, 0.28)"
      : `0 0 10px ${palette.primary}55`;

  return (
    <div
      className={`relative inline-flex shrink-0 select-none items-center justify-center ${className}`}
      style={{ width: px, height: px }}
    >
      <div
        className={`h-full w-full overflow-hidden rounded-full ${ring}`}
        style={{
          borderColor: ringColor,
          background: `radial-gradient(circle at 50% 35%, ${palette.primary}90 0%, #0b111e 100%)`,
          boxShadow: glowShadow,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          draggable={false}
          src={src}
          alt={`${name} (${team})`}
          width={px}
          height={px}
          loading="lazy"
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-cover object-top scale-110"
        />
      </div>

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
