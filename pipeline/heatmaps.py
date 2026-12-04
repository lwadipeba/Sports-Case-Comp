"""Build 2025-2026 team rosters, PBP-derived role hints, and shot heatmaps."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from pipeline import (
    AWAY_LINEUP_COLS,
    CACHE_DIR,
    HOME_LINEUP_COLS,
    NBA_TEAMS,
    SEASON_2025_2026,
)
from pipeline.ingest import extract_opening_lineups, load_season

STANDARD_ZONES = [
    ("0-8 Center", "rim_0_8", "Restricted Area / Rim (0-8 ft)"),
    ("8-16 Left", "paint_8_16_l", "Paint Left (8-16 ft)"),
    ("8-16 Center", "paint_8_16_c", "Paint Center (8-16 ft)"),
    ("8-16 Right", "paint_8_16_r", "Paint Right (8-16 ft)"),
    ("16-24 Left", "mid_16_24_l", "Mid-Range Left Baseline (16-24 ft)"),
    ("16-24 Left Center", "mid_16_24_lc", "Mid-Range Left Center (16-24 ft)"),
    ("16-24 Center", "mid_16_24_c", "Mid-Range Center (16-24 ft)"),
    ("16-24 Right Center", "mid_16_24_rc", "Mid-Range Right Center (16-24 ft)"),
    ("16-24 Right", "mid_16_24_r", "Mid-Range Right Baseline (16-24 ft)"),
    ("24+ Left", "corner3_left", "Left Corner 3 (24+ ft)"),
    ("24+ Left Center", "ab3_left", "Above Break 3 Left (24+ ft)"),
    ("24+ Center", "ab3_center", "Above Break 3 Center (24+ ft)"),
    ("24+ Right Center", "ab3_right", "Above Break 3 Right (24+ ft)"),
    ("24+ Right", "corner3_right", "Right Corner 3 (24+ ft)"),
]

ZONE_META = {raw: (zid, label) for raw, zid, label in STANDARD_ZONES}
GRID_COLS = 10
GRID_ROWS = 9


def normalize_half_court_coords(
    original_x: pd.Series,
    original_y: pd.Series,
    area: pd.Series,
) -> tuple[np.ndarray, np.ndarray]:
    """Normalize full-court 2025-26 coordinates to half-court [0,100]x[0,100].

    Half-court convention matches DATA_CONTRACT.md:
      - hx in [0, 100]: left sideline (0) -> right sideline (100), basket at 50
      - hy in [0, 100]: half-court line (0) -> baseline (100), basket at ~88.8
    """
    ox = original_x.to_numpy(dtype=float)
    oy = original_y.to_numpy(dtype=float)
    is_left = area.astype(str).str.lower().to_numpy() == "left"

    hx = np.where(is_left, 100.0 - oy, oy)
    hy = np.where(is_left, 100.0 - 2.0 * ox, 2.0 * ox - 100.0)

    hx = np.clip(hx, 0.0, 99.999)
    hy = np.clip(hy, 0.0, 99.999)
    return hx, hy


def _classify_role_hint(
    ast_per_36: float,
    reb_per_36: float,
    blk_per_36: float,
    three_pa_share: float,
    avg_shot_dist: float,
) -> str:
    """Derive a concise basketball role hint strictly from PBP statistics."""
    if ast_per_36 >= 5.5:
        return "Primary Creator"
    if reb_per_36 >= 8.5 and blk_per_36 >= 1.2:
        return "Rim-Protecting Big"
    if reb_per_36 >= 8.0 and avg_shot_dist <= 12.0:
        return "Interior Big"
    if three_pa_share >= 0.45 and avg_shot_dist >= 17.5:
        return "Perimeter Shooter"
    if ast_per_36 >= 3.5:
        return "Combo Guard"
    if avg_shot_dist <= 12.5:
        return "Slasher / Wing"
    return "Two-Way Wing"


def build_rosters_2025_2026(
    events_25: pd.DataFrame,
    poss_25: pd.DataFrame,
) -> dict[str, list[dict]]:
    """Build 2025-2026 per-team rosters with Opening Lineup starter/reserve counts."""
    opening = extract_opening_lineups(events_25)
    opening_away_map = {
        r["game_id"]: set(r[c] for c in AWAY_LINEUP_COLS if pd.notna(r[c]))
        for _, r in opening.iterrows()
    }
    opening_home_map = {
        r["game_id"]: set(r[c] for c in HOME_LINEUP_COLS if pd.notna(r[c]))
        for _, r in opening.iterrows()
    }

    # 1. Game participation & starter/reserve counts (strictly per-game Opening Lineup)
    non_sub = events_25[events_25["event_type"] != "substitution"]
    game_roles: dict[tuple[str, str], dict[str, int]] = {}

    for game_id, g in non_sub.groupby("game_id", sort=False):
        away_team = str(g["away_team"].iloc[0])
        home_team = str(g["home_team"].iloc[0])
        a_starters = opening_away_map.get(game_id, set())
        h_starters = opening_home_map.get(game_id, set())

        a_players = set(g[AWAY_LINEUP_COLS].to_numpy().ravel())
        h_players = set(g[HOME_LINEUP_COLS].to_numpy().ravel())
        for p in a_players:
            if pd.isna(p):
                continue
            key = (away_team, str(p))
            rec = game_roles.setdefault(key, {"games": 0, "starts": 0, "reserves": 0})
            rec["games"] += 1
            if p in a_starters:
                rec["starts"] += 1
            else:
                rec["reserves"] += 1

        for p in h_players:
            if pd.isna(p):
                continue
            key = (home_team, str(p))
            rec = game_roles.setdefault(key, {"games": 0, "starts": 0, "reserves": 0})
            rec["games"] += 1
            if p in h_starters:
                rec["starts"] += 1
            else:
                rec["reserves"] += 1

    # 2. On-court possessions & seconds from possessions.pkl
    poss_counts: dict[tuple[str, str], int] = {}
    court_sec: dict[tuple[str, str], float] = {}

    off_cols = ["off_1", "off_2", "off_3", "off_4", "off_5"]
    def_cols = ["def_1", "def_2", "def_3", "def_4", "def_5"]

    for col in off_cols:
        grp = poss_25.groupby(["off_team", col])["poss_duration_sec"].agg(["count", "sum"])
        for (team, player), row in grp.iterrows():
            key = (str(team), str(player))
            poss_counts[key] = poss_counts.get(key, 0) + int(row["count"])
            court_sec[key] = court_sec.get(key, 0.0) + float(row["sum"])

    for col in def_cols:
        grp = poss_25.groupby(["def_team", col])["poss_duration_sec"].agg(["count", "sum"])
        for (team, player), row in grp.iterrows():
            key = (str(team), str(player))
            poss_counts[key] = poss_counts.get(key, 0) + int(row["count"])
            court_sec[key] = court_sec.get(key, 0.0) + float(row["sum"])

    # 3. PBP box counts for ppgPer36 & roleHint
    scoring = events_25[events_25["points"] > 0]
    pts_map = scoring.groupby(["team", "player"])["points"].sum().to_dict()

    ast_rows = events_25[(events_25["event_type"] == "shot") & events_25["assist"].notna()]
    ast_map = ast_rows.groupby(["team", "assist"]).size().to_dict()

    reb_rows = events_25[(events_25["event_type"] == "rebound") & events_25["player"].notna()]
    reb_map = reb_rows.groupby(["team", "player"]).size().to_dict()

    blk_rows = events_25[(events_25["event_type"] == "block") & events_25["player"].notna()]
    blk_map = blk_rows.groupby(["team", "player"]).size().to_dict()

    shots = events_25[(events_25["event_type"] == "shot") & events_25["player"].notna()].copy()
    shots["is_3pa"] = shots["area_detail"].astype(str).str.startswith("24+")
    shot_profile = (
        shots.groupby(["team", "player"])
        .agg(
            fga=("points", "count"),
            three_pa=("is_3pa", "sum"),
            avg_dist=("shot_distance", "mean"),
        )
        .to_dict(orient="index")
    )

    # 3b. Extract canonical NBA player_id from normalized player_nba_id column
    nba_id_map: dict[str, str] = {}
    if "player_nba_id" in events_25.columns:
        id_rows = events_25.loc[
            events_25["player"].notna() & events_25["player_nba_id"].notna(),
            ["player", "player_nba_id"],
        ].drop_duplicates(subset=["player"], keep="first")
        nba_id_map = {
            str(r["player"]): str(r["player_nba_id"])
            for _, r in id_rows.iterrows()
        }

    rosters: dict[str, list[dict]] = {team: [] for team in sorted(NBA_TEAMS)}

    for (team, player), counts in game_roles.items():
        if team not in rosters:
            continue
        sec = court_sec.get((team, player), 0.0)
        minutes = sec / 60.0
        pts = float(pts_map.get((team, player), 0.0))
        ppg36 = round((pts / minutes) * 36.0, 1) if minutes >= 1.0 else 0.0

        ast = float(ast_map.get((team, player), 0.0))
        reb = float(reb_map.get((team, player), 0.0))
        blk = float(blk_map.get((team, player), 0.0))
        ast36 = (ast / minutes) * 36.0 if minutes >= 1.0 else 0.0
        reb36 = (reb / minutes) * 36.0 if minutes >= 1.0 else 0.0
        blk36 = (blk / minutes) * 36.0 if minutes >= 1.0 else 0.0

        sp = shot_profile.get((team, player), {"fga": 0, "three_pa": 0, "avg_dist": 14.0})
        fga = float(sp["fga"])
        three_share = float(sp["three_pa"]) / fga if fga > 0 else 0.0
        avg_dist = float(sp["avg_dist"]) if pd.notna(sp["avg_dist"]) else 14.0

        role_hint = _classify_role_hint(ast36, reb36, blk36, three_share, avg_dist)
        default_starter = counts["starts"] >= counts["reserves"] and counts["starts"] > 0

        rosters[team].append(
            {
                "id": player,
                "name": player,
                "team": team,
                "gamesPlayed": int(counts["games"]),
                "starts": int(counts["starts"]),
                "reserveGames": int(counts["reserves"]),
                "possessions": int(poss_counts.get((team, player), 0)),
                "ppgPer36": ppg36,
                "roleHint": role_hint,
                "defaultStarter": bool(default_starter),
                "nbaId": nba_id_map.get(player),
            }
        )

    for team in rosters:
        rosters[team].sort(key=lambda r: (-int(r["defaultStarter"]), -r["possessions"], r["name"]))

    return rosters


def build_heatmaps_2025_2026(events_25: pd.DataFrame) -> dict[str, dict]:
    """Build per-player shot zone metrics and 10x9 half-court points grids."""
    shots = events_25[
        (events_25["event_type"] == "shot") & events_25["player"].notna()
    ].copy()

    shots["is_made"] = (shots["result"].astype(str).str.lower() == "made").astype(int)
    shots["is_three"] = shots["area_detail"].astype(str).str.startswith("24+").astype(int)
    shots["made_three"] = shots["is_made"] * shots["is_three"]

    hx, hy = normalize_half_court_coords(
        shots["original_x"], shots["original_y"], shots["area"]
    )
    shots["grid_col"] = np.clip((hx / (100.0 / GRID_COLS)).astype(int), 0, GRID_COLS - 1)
    shots["grid_row"] = np.clip((hy / (100.0 / GRID_ROWS)).astype(int), 0, GRID_ROWS - 1)

    # Aggregate player totals
    player_totals = (
        shots.groupby("player")
        .agg(
            total_shots=("points", "count"),
            total_made=("is_made", "sum"),
            total_made_3=("made_three", "sum"),
            total_points=("points", "sum"),
        )
        .to_dict(orient="index")
    )

    # Aggregate player x area_detail zones
    zone_agg = (
        shots.groupby(["player", "area_detail"])
        .agg(
            shots=("points", "count"),
            made=("is_made", "sum"),
            points=("points", "sum"),
        )
    )
    player_zones: dict[str, dict[str, dict]] = {}
    for (player, area_det), row in zone_agg.iterrows():
        player_zones.setdefault(str(player), {})[str(area_det)] = {
            "shots": int(row["shots"]),
            "made": int(row["made"]),
            "points": int(row["points"]),
        }

    # Aggregate player x (grid_row, grid_col) points
    grid_agg = shots.groupby(["player", "grid_row", "grid_col"])["points"].sum()
    player_grids: dict[str, list[list[int]]] = {}
    for (player, r_idx, c_idx), pts in grid_agg.items():
        p_str = str(player)
        if p_str not in player_grids:
            player_grids[p_str] = [[0] * GRID_COLS for _ in range(GRID_ROWS)]
        player_grids[p_str][int(r_idx)][int(c_idx)] = int(pts)

    heatmaps: dict[str, dict] = {}
    for player, tot in sorted(player_totals.items()):
        total_shots = int(tot["total_shots"])
        total_points = int(tot["total_points"])
        efg = (
            round((tot["total_made"] + 0.5 * tot["total_made_3"]) / total_shots, 4)
            if total_shots > 0
            else 0.0
        )

        p_zone_raw = player_zones.get(player, {})
        zones_list: list[dict] = []
        for raw_detail, zid, label in STANDARD_ZONES:
            z = p_zone_raw.get(raw_detail)
            if z is None or z["shots"] == 0:
                continue
            zones_list.append(
                {
                    "id": zid,
                    "label": label,
                    "shots": z["shots"],
                    "made": z["made"],
                    "points": z["points"],
                    "shareOfPoints": round(z["points"] / total_points, 4) if total_points > 0 else 0.0,
                    "fgPct": round(z["made"] / z["shots"], 4),
                }
            )

        grid = player_grids.get(player, [[0] * GRID_COLS for _ in range(GRID_ROWS)])
        heatmaps[player] = {
            "totalShots": total_shots,
            "totalPoints": total_points,
            "efgPct": efg,
            "zones": zones_list,
            "grid": grid,
        }

    return heatmaps


def run_heatmaps_pipeline(
    cache_dir: Path = CACHE_DIR,
) -> tuple[dict[str, list[dict]], dict[str, dict]]:
    """Generate rosters_2025_2026.json and heatmaps_2025_2026.json into cache_dir."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    events_25, ingest_rep = load_season(SEASON_2025_2026)
    print(ingest_rep)

    poss_path = cache_dir / "possessions.pkl"
    poss_all = pd.read_pickle(poss_path)
    poss_25 = poss_all[poss_all["season"] == SEASON_2025_2026]

    rosters = build_rosters_2025_2026(events_25, poss_25)
    heatmaps = build_heatmaps_2025_2026(events_25)

    rosters_path = cache_dir / "rosters_2025_2026.json"
    heatmaps_path = cache_dir / "heatmaps_2025_2026.json"
    rosters_path.write_text(json.dumps(rosters, indent=2), encoding="utf-8")
    heatmaps_path.write_text(json.dumps(heatmaps, separators=(",", ":")), encoding="utf-8")

    print(
        f"Saved {len(rosters)} teams ({sum(len(v) for v in rosters.values())} player-team entries) "
        f"to {rosters_path} ({rosters_path.stat().st_size:,} bytes)"
    )
    print(
        f"Saved {len(heatmaps)} player heatmaps to {heatmaps_path} "
        f"({heatmaps_path.stat().st_size:,} bytes)"
    )
    return rosters, heatmaps


if __name__ == "__main__":
    run_heatmaps_pipeline()
