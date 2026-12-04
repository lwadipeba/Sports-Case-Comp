"""Schema normalization, ID cleaning, team resolution, and lineup validation."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

import numpy as np
import pandas as pd

from pipeline import (
    AWAY_LINEUP_COLS,
    HOME_LINEUP_COLS,
    LINEUP_COLS,
    NBA_TEAMS,
    SEASON_2024_2025,
    SEASON_2025_2026,
    SEASON_CSV_FILES,
    extract_player_id,
    map_game_type,
    parse_clock_to_sec,
    strip_player_id,
)

PLAYER_NAME_COLUMNS = LINEUP_COLS + [
    "player",
    "assist",
    "block",
    "entered",
    "left",
    "steal",
    "away",
    "home",
    "opponent",
]

CANONICAL_COLUMNS = [
    "season",
    "game_id",
    "date",
    "data_set",
    "game_type",
    "play_id",
    "period",
    "remaining_time",
    "remaining_sec",
    "game_sec_remaining",
    "away_team",
    "home_team",
    "away_score",
    "home_score",
    "team",
    "event_type",
    "sub_direction",
    "rebound_type",
    "type",
    "result",
    "points",
    "player",
    "player_nba_id",
    "assist",
    "block",
    "steal",
    "entered",
    "left",
    "possession",
    "team_possession",
    "ft_num",
    "ft_outof",
    "is_tech_ft",
    "is_flagrant_ft",
    "shot_distance",
    "original_x",
    "original_y",
    "converted_x",
    "converted_y",
    "area",
    "area_detail",
    "description",
    "a1",
    "a2",
    "a3",
    "a4",
    "a5",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "away_lineup_valid",
    "home_lineup_valid",
]


@dataclass(frozen=True)
class IngestReport:
    """Summary diagnostics produced by ingesting one or both seasons."""

    season: str
    raw_rows: int
    raw_cols: int
    games: int
    non_sub_rows: int
    invalid_away_non_sub: int
    invalid_home_non_sub: int
    sub_rows: int
    missing_opening_lineup_games: int
    unresolved_team_games: int


def _extract_player_nba_id_series(series: pd.Series) -> pd.Series:
    """Vectorized extraction of numeric NBA ID prefixes using unique-value mapping."""
    if series.isna().all():
        return pd.Series(pd.NA, index=series.index, dtype="object")
    uniques = series.dropna().unique()
    mapping = {val: extract_player_id(val) for val in uniques}
    return series.map(mapping)


def _clean_player_series(series: pd.Series) -> pd.Series:
    """Vectorized ID-prefix stripping using unique-value mapping."""
    if series.isna().all():
        return series.astype("object")
    uniques = series.dropna().unique()
    mapping = {val: strip_player_id(val) for val in uniques}
    return series.map(mapping)


def _normalize_dates(date_series: pd.Series) -> pd.Series:
    """Normalize mixed date strings (M/D/YYYY and YYYY-MM-DD) to YYYY-MM-DD."""
    uniques = date_series.dropna().unique()
    parsed = pd.to_datetime(uniques, format="mixed")
    mapping = {raw: dt.strftime("%Y-%m-%d") for raw, dt in zip(uniques, parsed)}
    return date_series.map(mapping)


def _parse_clock_series(clock_series: pd.Series) -> pd.Series:
    """Map unique H:MM:SS clock strings to integer seconds remaining."""
    uniques = clock_series.dropna().unique()
    mapping = {raw: parse_clock_to_sec(raw) for raw in uniques}
    return clock_series.map(mapping).fillna(0).astype(np.int32)


def _resolve_teams_2024_2025(df: pd.DataFrame) -> tuple[pd.Series, pd.Series, int]:
    """Resolve away_team and home_team per game for 44-col 2024-2025 schema.

    Uses shot events matching each side's lineup players (with fallback to non-jump-ball
    player events) rather than jump-ball rows, which may carry the home team label
    regardless of tip winner.
    """
    away_map: dict[str, str] = {}
    home_map: dict[str, str] = {}
    unresolved = 0

    for game_id, g in df.groupby("game_id", sort=False):
        away_players = set(g[AWAY_LINEUP_COLS].to_numpy().ravel()) - {None, np.nan}
        home_players = set(g[HOME_LINEUP_COLS].to_numpy().ravel()) - {None, np.nan}

        shots = g[g["event_type"] == "shot"]
        away_teams = shots.loc[shots["player"].isin(away_players), "team"].dropna().mode()
        home_teams = shots.loc[shots["player"].isin(home_players), "team"].dropna().mode()

        if away_teams.empty or home_teams.empty:
            non_jb = g[g["event_type"] != "jump ball"]
            if away_teams.empty:
                away_teams = non_jb.loc[non_jb["player"].isin(away_players), "team"].dropna().mode()
            if home_teams.empty:
                home_teams = non_jb.loc[non_jb["player"].isin(home_players), "team"].dropna().mode()

        at = str(away_teams.iloc[0]) if not away_teams.empty else ""
        ht = str(home_teams.iloc[0]) if not home_teams.empty else ""
        if at not in NBA_TEAMS or ht not in NBA_TEAMS or at == ht:
            unresolved += 1
        away_map[game_id] = at
        home_map[game_id] = ht

    return df["game_id"].map(away_map), df["game_id"].map(home_map), unresolved


def _validate_five_distinct(df: pd.DataFrame, cols: list[str]) -> pd.Series:
    """Return boolean Series: True iff all 5 slots are non-null and pairwise distinct."""
    arr = df[cols].to_numpy()
    n_rows = arr.shape[0]
    valid = np.ones(n_rows, dtype=bool)
    for i in range(5):
        col_i = arr[:, i]
        # Non-null check for object array
        valid &= pd.notna(col_i)
    for i in range(5):
        for j in range(i + 1, 5):
            valid &= arr[:, i] != arr[:, j]
    return pd.Series(valid, index=df.index)


def _normalize_rebound_type(df: pd.DataFrame) -> pd.Series:
    """Map season-specific rebound type strings to offensive / defensive / team."""
    is_reb = df["event_type"] == "rebound"
    out = pd.Series(pd.NA, index=df.index, dtype="object")
    if not is_reb.any():
        return out
    sub = df.loc[is_reb, "type"].fillna("").astype(str).str.lower()
    mapped = np.where(
        sub.str.contains("offensive"),
        "offensive",
        np.where(
            sub.str.contains("defensive"),
            "defensive",
            np.where(sub.str.contains("team"), "team", None),
        ),
    )
    out.loc[is_reb] = mapped
    return out


def _normalize_sub_direction(df: pd.DataFrame) -> pd.Series:
    """Normalize substitution event direction: 'out', 'in' (2025-26) or 'swap' (2024-25)."""
    is_sub = df["event_type"] == "substitution"
    out = pd.Series(pd.NA, index=df.index, dtype="object")
    if not is_sub.any():
        return out
    sub_type = df.loc[is_sub, "type"].fillna("").astype(str).str.lower().str.strip()
    mapped = np.where(
        sub_type == "out",
        "out",
        np.where(sub_type == "in", "in", "swap"),
    )
    out.loc[is_sub] = mapped
    return out


def extract_opening_lineups(df: pd.DataFrame) -> pd.DataFrame:
    """Extract and validate per-game Opening Lineup (period=1, remaining_time='0:12:00').

    Returns one row per game_id with away_1..away_5, home_1..home_5, and valid flags.
    """
    opening = df[(df["period"] == 1) & (df["remaining_time"] == "0:12:00")].copy()
    # Prefer valid 5-man row (e.g., start of period) if multiple rows exist at 0:12:00
    opening["_score"] = (
        opening["away_lineup_valid"].astype(int)
        + opening["home_lineup_valid"].astype(int)
        + (opening["event_type"] == "start of period").astype(int)
    )
    opening = (
        opening.sort_values(["game_id", "_score", "play_id"], ascending=[True, False, True])
        .drop_duplicates(subset=["game_id"], keep="first")
        .drop(columns=["_score"])
    )
    keep_cols = (
        ["season", "game_id", "date", "game_type", "away_team", "home_team"]
        + AWAY_LINEUP_COLS
        + HOME_LINEUP_COLS
        + ["away_lineup_valid", "home_lineup_valid"]
    )
    return opening[keep_cols].reset_index(drop=True)


def normalize_season_df(raw_df: pd.DataFrame, season: str) -> tuple[pd.DataFrame, IngestReport]:
    """Normalize a raw 44-col (2024-25) or 53-col (2025-26) DataFrame into canonical schema."""
    raw_rows, raw_cols = raw_df.shape
    df = raw_df.copy()

    df["season"] = season
    df["game_id"] = df["game_id"].astype(str).str.strip()
    df["date"] = _normalize_dates(df["date"])

    ds_uniques = df["data_set"].dropna().unique()
    ds_map = {val: map_game_type(val) for val in ds_uniques}
    df["game_type"] = df["data_set"].map(ds_map).fillna("regular")

    df["period"] = pd.to_numeric(df["period"], errors="coerce").fillna(1).astype(np.int16)
    df["play_id"] = pd.to_numeric(df["play_id"], errors="coerce").fillna(0).astype(np.int64)
    df["remaining_time"] = df["remaining_time"].astype(str).str.strip()
    df["remaining_sec"] = _parse_clock_series(df["remaining_time"])

    reg_remaining = (4 - df["period"]) * 720 + df["remaining_sec"]
    df["game_sec_remaining"] = np.where(df["period"] <= 4, reg_remaining, df["remaining_sec"]).astype(
        np.int32
    )

    df["away_score"] = pd.to_numeric(df["away_score"], errors="coerce").fillna(0).astype(np.int16)
    df["home_score"] = pd.to_numeric(df["home_score"], errors="coerce").fillna(0).astype(np.int16)
    df["points"] = pd.to_numeric(df["points"], errors="coerce").fillna(0).astype(np.int8)

    df["event_type"] = (
        df["event_type"].fillna("unknown").astype(str).str.strip().str.lower()
    )
    df["type"] = df["type"].astype("object")
    df["result"] = df["result"].astype("object")

    if "player" in df.columns:
        df["player_nba_id"] = _extract_player_nba_id_series(df["player"])
    else:
        df["player_nba_id"] = pd.Series(pd.NA, index=df.index, dtype="object")

    for col in PLAYER_NAME_COLUMNS:
        if col in df.columns:
            df[col] = _clean_player_series(df[col])
        else:
            df[col] = pd.Series(pd.NA, index=df.index, dtype="object")

    # Ensure optional schema columns exist across both 44-col and 53-col inputs
    for optional_col in [
        "team_possession",
        "converted_x",
        "converted_y",
        "area",
        "area_detail",
    ]:
        if optional_col not in df.columns:
            df[optional_col] = pd.Series(pd.NA, index=df.index, dtype="object")

    for num_col in ["shot_distance", "original_x", "original_y", "converted_x", "converted_y"]:
        df[num_col] = pd.to_numeric(df[num_col], errors="coerce")

    df["ft_num"] = pd.to_numeric(df["num"], errors="coerce").astype("Int16")
    df["ft_outof"] = pd.to_numeric(df["outof"], errors="coerce").astype("Int16")

    is_ft = df["event_type"] == "free throw"
    ft_type_l = df["type"].fillna("").astype(str).str.lower()
    ft_desc_l = df["description"].fillna("").astype(str).str.lower()
    df["is_tech_ft"] = is_ft & (ft_type_l.str.contains("technical") | ft_desc_l.str.contains("technical"))
    df["is_flagrant_ft"] = is_ft & (
        ft_type_l.str.contains("flagrant|clear path", regex=True)
        | ft_desc_l.str.contains("flagrant|clear path", regex=True)
    )

    df["rebound_type"] = _normalize_rebound_type(df)
    df["sub_direction"] = _normalize_sub_direction(df)

    # Sort deterministically by date, game_id, period, play_id
    df = df.sort_values(["date", "game_id", "period", "play_id"], kind="mergesort").reset_index(
        drop=True
    )

    if "away_team" in df.columns and "home_team" in df.columns:
        df["away_team"] = df["away_team"].astype(str).str.strip()
        df["home_team"] = df["home_team"].astype(str).str.strip()
        bad_t = (
            ~df["away_team"].isin(NBA_TEAMS)
            | ~df["home_team"].isin(NBA_TEAMS)
            | (df["away_team"] == df["home_team"])
        )
        unresolved = int(df.loc[bad_t, "game_id"].nunique())
    else:
        away_t, home_t, unresolved = _resolve_teams_2024_2025(df)
        df["away_team"] = away_t
        df["home_team"] = home_t

    df["away_lineup_valid"] = _validate_five_distinct(df, AWAY_LINEUP_COLS)
    df["home_lineup_valid"] = _validate_five_distinct(df, HOME_LINEUP_COLS)

    opening = extract_opening_lineups(df)
    n_games = int(df["game_id"].nunique())
    missing_opening = n_games - int(
        (opening["away_lineup_valid"] & opening["home_lineup_valid"]).sum()
    )

    is_sub = df["event_type"] == "substitution"
    non_sub = df[~is_sub]
    report = IngestReport(
        season=season,
        raw_rows=raw_rows,
        raw_cols=raw_cols,
        games=n_games,
        non_sub_rows=len(non_sub),
        invalid_away_non_sub=int((~non_sub["away_lineup_valid"]).sum()),
        invalid_home_non_sub=int((~non_sub["home_lineup_valid"]).sum()),
        sub_rows=int(is_sub.sum()),
        missing_opening_lineup_games=missing_opening,
        unresolved_team_games=unresolved,
    )

    return df[CANONICAL_COLUMNS], report


def load_season(season: str, csv_path: Path | None = None) -> tuple[pd.DataFrame, IngestReport]:
    """Load and normalize a single season CSV."""
    path = csv_path or SEASON_CSV_FILES[season]
    raw_df = pd.read_csv(path, dtype={"game_id": str}, low_memory=False)
    return normalize_season_df(raw_df, season=season)


def load_all_seasons(
    seasons: Iterable[str] = (SEASON_2024_2025, SEASON_2025_2026),
) -> tuple[pd.DataFrame, list[IngestReport]]:
    """Load and concatenate normalized events across all requested seasons."""
    frames: list[pd.DataFrame] = []
    reports: list[IngestReport] = []
    for season in seasons:
        df_s, rep_s = load_season(season)
        frames.append(df_s)
        reports.append(rep_s)
    combined = pd.concat(frames, ignore_index=True)
    return combined, reports


if __name__ == "__main__":
    all_df, reps = load_all_seasons()
    for rep in reps:
        print(rep)
    print(f"Combined normalized shape: {all_df.shape}")
