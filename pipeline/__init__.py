"""Sixth Man Advantage offline data pipeline package."""

from __future__ import annotations

import re
from pathlib import Path

PACKAGE_DIR = Path(__file__).resolve().parent
REPO_ROOT = PACKAGE_DIR.parent
CSV_DIR = REPO_ROOT.parent / "CSVs"
CACHE_DIR = PACKAGE_DIR / "_cache"

SEASON_2024_2025 = "2024-2025"
SEASON_2025_2026 = "2025-2026"

SEASON_CSV_FILES = {
    SEASON_2024_2025: CSV_DIR / "2024-2025_combined_stats.csv",
    SEASON_2025_2026: CSV_DIR / "2025-2026_combined_stats.csv",
}

AWAY_LINEUP_COLS = ["a1", "a2", "a3", "a4", "a5"]
HOME_LINEUP_COLS = ["h1", "h2", "h3", "h4", "h5"]
LINEUP_COLS = AWAY_LINEUP_COLS + HOME_LINEUP_COLS

NBA_TEAMS = frozenset(
    {
        "ATL", "BKN", "BOS", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW",
        "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK",
        "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS",
    }
)

_PLAYER_ID_PREFIX_RE = re.compile(r"^\d+/")


def strip_player_id(name: object) -> str | None:
    """Strip leading numeric ID prefixes (e.g., '203500/Steven Adams' -> 'Steven Adams')."""
    if name is None:
        return None
    if isinstance(name, float):
        # NaN check without importing pandas/math in hot paths
        if name != name:
            return None
        return str(name)
    text = str(name).strip()
    if not text or text.lower() in {"nan", "none", "null"}:
        return None
    cleaned = _PLAYER_ID_PREFIX_RE.sub("", text).strip()
    if not cleaned or cleaned.lower() == "undefined":
        return None
    return cleaned


def extract_player_id(name: object) -> str | None:
    """Extract leading numeric NBA player ID (e.g., '203500/Steven Adams' -> '203500')."""
    if name is None or (isinstance(name, float) and name != name):
        return None
    text = str(name).strip()
    match = _PLAYER_ID_PREFIX_RE.match(text)
    if not match:
        return None
    cleaned = text[match.end() :].strip()
    if not cleaned or cleaned.lower() == "undefined":
        return None
    return match.group(0)[:-1]


def parse_clock_to_sec(clock_str: object) -> int:
    """Convert 'H:MM:SS' or 'MM:SS' clock string to integer seconds remaining."""
    if clock_str is None:
        return 0
    text = str(clock_str).strip()
    if not text or text.lower() == "nan":
        return 0
    parts = text.split(":")
    if len(parts) == 3:
        hours, minutes, seconds = int(parts[0]), int(parts[1]), int(float(parts[2]))
        return hours * 3600 + minutes * 60 + seconds
    if len(parts) == 2:
        minutes, seconds = int(parts[0]), int(float(parts[1]))
        return minutes * 60 + seconds
    return int(float(text))


def map_game_type(data_set: object) -> str:
    """Map organizer data_set label to canonical game_type."""
    text = str(data_set or "").lower()
    if "playoff" in text:
        return "playoff"
    if "play-in" in text or "playin" in text:
        return "playin"
    if "in-season" in text or "cup" in text:
        return "ist"
    return "regular"
