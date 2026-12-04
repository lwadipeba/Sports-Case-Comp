"""Export Stage 1 + Stage 2 modeling artifacts to compact frontend JSONs.

Reads Stage 1 caches from pipeline/_cache/ (possessions.pkl plus optional
rosters, heatmaps, moments, and reconciliation caches), runs Win-Probability
and 3-layer Ridge ablation models, enriches moments with WP & WP Leverage,
and writes compact JSON files matching docs/DATA_CONTRACT.md to web/public/data/.
"""

from __future__ import annotations

import json
import pickle
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from pipeline.model import (
    AblationResult,
    DEF_LINEUP_COLS,
    OFF_LINEUP_COLS,
    clean_possessions,
    run_chronological_ablation,
)
from pipeline.win_prob import WinProbModel, compute_wp_leverage, fit_win_prob_model, predict_wp


def _load_optional_cache(cache_dir: Path, candidates: list[str]) -> Any:
    """Load the first existing .json or .pkl artifact from cache_dir."""
    for name in candidates:
        path = cache_dir / name
        if not path.exists():
            continue
        if path.suffix == ".json":
            with path.open("r", encoding="utf-8") as fh:
                return json.load(fh)
        if path.suffix == ".pkl":
            with path.open("rb") as fh:
                return pickle.load(fh)
    return None


def parse_clock_to_game_sec_remaining(period: int, clock: str | int | float) -> int:
    """Convert period and clock string ('0:04:32', '4:32', '45.2') to game seconds left."""
    if isinstance(clock, (int, float)):
        rem_sec = int(round(float(clock)))
    else:
        parts = str(clock).strip().split(":")
        if len(parts) == 3:
            # Format H:MM:SS where H is 0 and MM is minutes left in period.
            rem_sec = int(float(parts[0])) * 3600 + int(float(parts[1])) * 60 + int(float(parts[2]))
        elif len(parts) == 2:
            rem_sec = int(float(parts[0])) * 60 + int(float(parts[1]))
        else:
            rem_sec = int(float(parts[0]))
    rem_sec = max(0, rem_sec)
    if int(period) <= 4:
        return (4 - int(period)) * 720 + rem_sec
    return rem_sec


def _enrich_moments_with_wp(
    moments: list[dict[str, Any]],
    wp_coeffs: dict[str, float],
) -> list[dict[str, Any]]:
    """Populate wpHome and wpLeverage (+2 pt sensitivity) on every snapshot."""
    enriched: list[dict[str, Any]] = []
    for moment in moments:
        m_copy = dict(moment)
        home_team = m_copy.get("homeTeam", "")
        target_team = m_copy.get("targetTeam", home_team)
        snaps_out: list[dict[str, Any]] = []
        for snap in m_copy.get("snapshots", []):
            s_copy = dict(snap)
            period = int(s_copy.get("period", 4))
            if "remainingSec" in s_copy and s_copy["remainingSec"] is not None:
                rem_sec = max(0, int(s_copy["remainingSec"]))
                game_sec = (4 - period) * 720 + rem_sec if period <= 4 else rem_sec
            else:
                game_sec = parse_clock_to_game_sec_remaining(period, s_copy.get("clock", "0:00"))
            home_score = int(s_copy.get("homeScore", 0))
            away_score = int(s_copy.get("awayScore", 0))
            home_margin = home_score - away_score
            target_margin = home_margin if target_team == home_team else -home_margin

            s_copy["wpHome"] = round(float(predict_wp(home_margin, game_sec, wp_coeffs)), 4)
            s_copy["wpLeverage"] = round(
                float(compute_wp_leverage(target_margin, game_sec, wp_coeffs, delta_pts=2.0)), 4
            )
            snaps_out.append(s_copy)
        m_copy["snapshots"] = snaps_out
        enriched.append(m_copy)
    return enriched


def _synthesize_fallback_rosters(
    poss_df: pd.DataFrame,
    player_poss: dict[str, int],
) -> dict[str, list[dict[str, Any]]]:
    """Derive fallback rosters.json from possessions.pkl if Stage 1 roster cache is absent."""
    target_season = "2025-2026" if (poss_df["season"] == "2025-2026").any() else str(poss_df["season"].max())
    sub = poss_df[poss_df["season"] == target_season]

    team_players_games: dict[tuple[str, str], set[str]] = {}
    team_players_starts: dict[tuple[str, str], set[str]] = {}
    team_players_poss: dict[tuple[str, str], int] = {}

    # Identify opening lineup per game from earliest Q1 possession.
    q1 = sub[sub["period"] == 1].sort_values(["game_id", "remaining_sec"], ascending=[True, False])
    first_q1 = q1.groupby("game_id", sort=False).first().reset_index()
    opening_starters: dict[tuple[str, str], set[str]] = {}
    for _, row in first_q1.iterrows():
        gid = str(row["game_id"])
        opening_starters[(gid, str(row["off_team"]))] = {str(row[c]) for c in OFF_LINEUP_COLS}
        opening_starters[(gid, str(row["def_team"]))] = {str(row[c]) for c in DEF_LINEUP_COLS}

    for team_col, lineup_cols in (("off_team", OFF_LINEUP_COLS), ("def_team", DEF_LINEUP_COLS)):
        teams = sub[team_col].to_numpy()
        gids = sub["game_id"].to_numpy()
        mat = sub[lineup_cols].to_numpy()
        for i in range(len(sub)):
            team = str(teams[i])
            gid = str(gids[i])
            starters = opening_starters.get((gid, team), set())
            for j in range(5):
                player = str(mat[i, j])
                key = (team, player)
                team_players_games.setdefault(key, set()).add(gid)
                team_players_poss[key] = team_players_poss.get(key, 0) + 1
                if player in starters:
                    team_players_starts.setdefault(key, set()).add(gid)

    rosters: dict[str, list[dict[str, Any]]] = {}
    for (team, player), games_set in sorted(team_players_games.items()):
        gp = len(games_set)
        starts = len(team_players_starts.get((team, player), set()))
        reserves = max(0, gp - starts)
        rosters.setdefault(team, []).append(
            {
                "id": player,
                "name": player,
                "team": team,
                "gamesPlayed": gp,
                "starts": starts,
                "reserveGames": reserves,
                "possessions": int(team_players_poss.get((team, player), player_poss.get(player, 0))),
                "ppgPer36": 0.0,
                "roleHint": "Starter" if starts >= reserves else "Rotation",
                "defaultStarter": starts > reserves,
            }
        )

    for team in rosters:
        rosters[team].sort(key=lambda r: (-int(r["defaultStarter"]), -int(r["possessions"]), r["name"]))
    return rosters


def _synthesize_fallback_moments(
    poss_df: pd.DataFrame,
    wp_coeffs: dict[str, float],
    max_moments: int = 5,
) -> list[dict[str, Any]]:
    """Create valid fallback Decision Moments from high-leverage possessions if cache is absent."""
    target_season = "2025-2026" if (poss_df["season"] == "2025-2026").any() else str(poss_df["season"].max())
    sub = poss_df[poss_df["season"] == target_season].copy()
    if len(sub) == 0:
        return []

    clutch = sub[(sub["period"] >= 4) & (sub["game_sec_remaining"] <= 360) & (sub["score_margin"].abs() <= 6)]
    if len(clutch) == 0:
        clutch = sub.sort_values("game_sec_remaining").head(50)

    candidate_games = (
        clutch.groupby("game_id", as_index=False)
        .agg(date=("date", "min"), min_margin=("score_margin", lambda s: int(s.abs().min())))
        .sort_values(["min_margin", "date"], ascending=[True, False])
        .head(max_moments)
    )

    moments: list[dict[str, Any]] = []
    for _, g_row in candidate_games.iterrows():
        gid = str(g_row["game_id"])
        g_df = sub[sub["game_id"] == gid].sort_values(["period", "remaining_sec"], ascending=[True, False])
        if len(g_df) == 0:
            continue

        # Identify home/away teams from is_home_off.
        home_rows = g_df[g_df["is_home_off"] == 1]
        if len(home_rows) > 0:
            home_team = str(home_rows.iloc[0]["off_team"])
            away_team = str(home_rows.iloc[0]["def_team"])
        else:
            away_team = str(g_df.iloc[0]["off_team"])
            home_team = str(g_df.iloc[0]["def_team"])

        all_home_players = sorted(
            {
                str(p)
                for col_set, flag in ((OFF_LINEUP_COLS, 1), (DEF_LINEUP_COLS, 0))
                for p in g_df[g_df["is_home_off"] == flag][col_set].to_numpy().ravel()
            }
        )

        tail = g_df[g_df["period"] >= 4].tail(8)
        if len(tail) == 0:
            tail = g_df.tail(8)

        snapshots: list[dict[str, Any]] = []
        base_score = 95
        for idx, (_, p_row) in enumerate(tail.iterrows()):
            is_home_off = int(p_row["is_home_off"]) == 1
            margin_home = int(p_row["score_margin"]) if is_home_off else -int(p_row["score_margin"])
            home_score = base_score + max(0, margin_home)
            away_score = base_score + max(0, -margin_home)
            home_lineup = [str(p_row[c]) for c in (OFF_LINEUP_COLS if is_home_off else DEF_LINEUP_COLS)]
            away_lineup = [str(p_row[c]) for c in (DEF_LINEUP_COLS if is_home_off else OFF_LINEUP_COLS)]
            rem_sec = int(p_row["remaining_sec"])
            clock_str = f"0:{rem_sec // 60:02d}:{rem_sec % 60:02d}"
            reserves = [p for p in all_home_players if p not in set(home_lineup)]
            snapshots.append(
                {
                    "period": int(p_row["period"]),
                    "clock": clock_str,
                    "awayScore": away_score,
                    "homeScore": home_score,
                    "awayLineup": away_lineup,
                    "homeLineup": home_lineup,
                    "availableReserves": reserves,
                    "wpHome": 0.5,
                    "wpLeverage": 0.0,
                    "description": f"Q{int(p_row['period'])} {clock_str} — {away_team} @ {home_team}",
                }
            )

        moments.append(
            {
                "gameId": gid,
                "date": str(g_df["date"].iloc[0]),
                "title": f"{away_team} @ {home_team} ({g_df['date'].iloc[0]})",
                "stage": str(g_df["game_type"].iloc[0]) if "game_type" in g_df.columns else "regular",
                "awayTeam": away_team,
                "homeTeam": home_team,
                "targetTeam": home_team,
                "momentIndex": max(0, len(snapshots) // 2),
                "snapshots": snapshots,
            }
        )

    return _enrich_moments_with_wp(moments, wp_coeffs)


def _write_json(path: Path, payload: Any) -> None:
    """Write compact JSON artifact to disk."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"), ensure_ascii=False)


def _verify_score_reconciliation(raw_poss_df: pd.DataFrame) -> dict[str, Any]:
    """Verify reconstructed team points per game against raw CSV final scores."""
    total_games = int(raw_poss_df["game_id"].nunique())
    try:
        from pipeline import SEASON_CSV_FILES
    except ImportError:
        SEASON_CSV_FILES = {}

    csv_paths = [Path(p) for p in SEASON_CSV_FILES.values() if Path(p).exists()]
    if not csv_paths:
        return {
            "status": "pending_raw_csvs",
            "gamesChecked": total_games,
            "exactMatches": 0,
            "withinTwoPoints": 0,
            "matchRate": 0.0,
            "maxAbsDiff": 0,
        }

    finals: dict[str, tuple[int, int]] = {}
    for csv_path in csv_paths:
        cols = pd.read_csv(
            csv_path,
            usecols=["game_id", "away_score", "home_score"],
            dtype={"game_id": str},
            low_memory=False,
        )
        cols["game_id"] = cols["game_id"].astype(str).str.strip()
        cols["away_score"] = pd.to_numeric(cols["away_score"], errors="coerce").fillna(0).astype(int)
        cols["home_score"] = pd.to_numeric(cols["home_score"], errors="coerce").fillna(0).astype(int)
        agg = cols.groupby("game_id", sort=False).max()
        for gid, row in agg.iterrows():
            finals[str(gid)] = (int(row["away_score"]), int(row["home_score"]))

    poss_pts = (
        raw_poss_df.groupby(["game_id", "is_home_off"])["points_scored"]
        .sum()
        .to_dict()
    )

    games_checked = 0
    exact_matches = 0
    within_two = 0
    max_abs_diff = 0
    for gid in raw_poss_df["game_id"].astype(str).unique():
        if gid not in finals:
            continue
        games_checked += 1
        actual_a, actual_h = finals[gid]
        calc_a = int(poss_pts.get((gid, 0), 0))
        calc_h = int(poss_pts.get((gid, 1), 0))
        diff = max(abs(calc_a - actual_a), abs(calc_h - actual_h))
        max_abs_diff = max(max_abs_diff, diff)
        if diff == 0:
            exact_matches += 1
        if diff <= 2:
            within_two += 1

    match_rate = round(exact_matches / max(1, games_checked), 6)
    return {
        "status": "verified",
        "gamesChecked": games_checked,
        "exactMatches": exact_matches,
        "withinTwoPoints": within_two,
        "matchRate": match_rate,
        "maxAbsDiff": int(max_abs_diff),
    }


def export_all_artifacts(
    possessions_df: pd.DataFrame,
    ablation_result: AblationResult,
    wp_model: WinProbModel,
    cache_dir: Path,
    output_dir: Path,
    raw_possessions_df: pd.DataFrame | None = None,
) -> dict[str, Path]:
    """Assemble and write all 5 frontend JSON artifacts to output_dir."""
    output_dir.mkdir(parents=True, exist_ok=True)
    wp_coeffs = wp_model.to_dict()

    # 1. model.json
    model_payload = dict(ablation_result.model_dict)
    model_payload["winProb"] = wp_coeffs
    model_path = output_dir / "model.json"
    _write_json(model_path, model_payload)

    # 2. rosters.json
    cached_rosters = _load_optional_cache(
        cache_dir, ["rosters_2025_2026.json", "rosters.json", "rosters.pkl", "rosters_cache.pkl"]
    )
    if cached_rosters is None:
        rosters_payload = _synthesize_fallback_rosters(
            possessions_df, model_payload.get("playerPossessions", {})
        )
    else:
        rosters_payload = cached_rosters
        if isinstance(rosters_payload, dict):
            player_poss = model_payload.get("playerPossessions", {})
            for team_list in rosters_payload.values():
                if isinstance(team_list, list):
                    for p in team_list:
                        if isinstance(p, dict) and not p.get("possessions"):
                            p["possessions"] = int(player_poss.get(p.get("id", ""), 0))
    rosters_path = output_dir / "rosters.json"
    _write_json(rosters_path, rosters_payload)

    # 3. heatmaps.json
    cached_heatmaps = _load_optional_cache(
        cache_dir, ["heatmaps_2025_2026.json", "heatmaps.json", "heatmaps.pkl", "heatmaps_cache.pkl"]
    )
    heatmaps_payload = cached_heatmaps if cached_heatmaps is not None else {}
    heatmaps_path = output_dir / "heatmaps.json"
    _write_json(heatmaps_path, heatmaps_payload)

    # 4. moments.json
    cached_moments = _load_optional_cache(
        cache_dir, ["moments_2025_2026.json", "moments.json", "moments.pkl", "moments_raw.json"]
    )
    if cached_moments is None:
        moments_payload = _synthesize_fallback_moments(possessions_df, wp_coeffs)
    else:
        moments_list = cached_moments["moments"] if isinstance(cached_moments, dict) and "moments" in cached_moments else cached_moments
        moments_payload = _enrich_moments_with_wp(moments_list, wp_coeffs)
    moments_path = output_dir / "moments.json"
    _write_json(moments_path, moments_payload)

    # 5. validation.json
    cached_recon = _load_optional_cache(
        cache_dir, ["reconciliation.json", "validation_stage1.json", "reconciliation.pkl"]
    )
    recon_source = raw_possessions_df if raw_possessions_df is not None else possessions_df
    if cached_recon is not None:
        recon_payload = cached_recon
    else:
        recon_payload = _verify_score_reconciliation(recon_source)

    total_games = int(recon_source["game_id"].nunique())
    seasons_list = sorted(str(s) for s in recon_source["season"].unique())
    teams_2526 = (
        sorted(
            set(possessions_df.loc[possessions_df["season"] == "2025-2026", "off_team"].unique())
            | set(possessions_df.loc[possessions_df["season"] == "2025-2026", "def_team"].unique())
        )
        if "2025-2026" in seasons_list
        else sorted(set(possessions_df["off_team"].unique()) | set(possessions_df["def_team"].unique()))
    )
    all_players_count = len(
        set(possessions_df[OFF_LINEUP_COLS].to_numpy().ravel())
        | set(possessions_df[DEF_LINEUP_COLS].to_numpy().ravel())
    )

    wp_metrics = dict(wp_model.metrics)
    wp_calibration = {
        "trainGames": wp_metrics.get("trainGames", 0),
        "valGames": wp_metrics.get("valGames", 0),
        "testGames": wp_metrics.get("testGames", 0),
        "brierScore": wp_metrics.get("testBrier") if wp_metrics.get("testBrier") is not None else wp_metrics.get("valBrier"),
        "auc": wp_metrics.get("testAuc") if wp_metrics.get("testAuc") is not None else wp_metrics.get("valAuc"),
        "logLoss": wp_metrics.get("testLogLoss") if wp_metrics.get("testLogLoss") is not None else wp_metrics.get("valLogLoss"),
        "valBrier": wp_metrics.get("valBrier"),
        "testBrier": wp_metrics.get("testBrier"),
        "valAuc": wp_metrics.get("valAuc"),
        "testAuc": wp_metrics.get("testAuc"),
        "valLogLoss": wp_metrics.get("valLogLoss"),
        "testLogLoss": wp_metrics.get("testLogLoss"),
        "calibrationBins": wp_metrics.get("calibrationBins", []),
    }

    date_min = str(recon_source["date"].min())
    date_max = str(recon_source["date"].max())

    validation_payload = {
        "ablation": ablation_result.ablation_table,
        "selectedLayer": ablation_result.selected_layer_name,
        "selectedLayerKey": ablation_result.selected_layer_key,
        "matchupMode": ablation_result.matchup_mode,
        "scoreReconciliation": recon_payload,
        "wpCalibration": wp_calibration,
        "winProb": wp_metrics,
        "coverage": {
            "seasons": seasons_list,
            "totalGames": total_games,
            "totalPossessions": int(len(recon_source)),
            "validPossessions": int(len(possessions_df)),
            "teamsCount": len(teams_2526),
            "playersCount": all_players_count,
            "playersModeled": len(model_payload.get("playerOff", {})),
            "pairsModeled": len(model_payload.get("pairOff", {})),
            "matchupTermsModeled": len(model_payload.get("matchup", {})),
            "dateRange": {
                "start": date_min,
                "end": date_max,
                "min": date_min,
                "max": date_max,
            },
            "splitSummary": ablation_result.split_summary,
        },
    }
    validation_path = output_dir / "validation.json"
    _write_json(validation_path, validation_payload)

    return {
        "model": model_path,
        "rosters": rosters_path,
        "heatmaps": heatmaps_path,
        "moments": moments_path,
        "validation": validation_path,
    }


def run_stage2_export(
    cache_dir: Path,
    output_dir: Path,
    n_bootstrap: int = 30,
    min_pair_poss: int = 20,
    min_matchup_poss: int = 50,
    half_life_days: float = 210.0,
) -> dict[str, Path]:
    """Load possessions.pkl from cache_dir, run Stage 2 models, and write JSONs."""
    poss_path = cache_dir / "possessions.pkl"
    if not poss_path.exists():
        raise FileNotFoundError(
            f"Stage 1 cache not found at {poss_path}. Run Stage 1 ingestion first."
        )

    raw_df = pd.read_pickle(poss_path)
    clean_df = clean_possessions(raw_df)

    from pipeline.model import chronological_game_split

    train_df, val_df, test_df = chronological_game_split(clean_df)
    wp_model = fit_win_prob_model(train_df, val_df, test_df)
    ablation_result = run_chronological_ablation(
        clean_df,
        min_pair_poss=min_pair_poss,
        min_matchup_poss=min_matchup_poss,
        half_life_days=half_life_days,
        n_bootstrap=n_bootstrap,
    )

    return export_all_artifacts(
        possessions_df=clean_df,
        ablation_result=ablation_result,
        wp_model=wp_model,
        cache_dir=cache_dir,
        output_dir=output_dir,
        raw_possessions_df=raw_df,
    )


def refresh_moments_json(cache_dir: Path, output_dir: Path) -> Path:
    """Re-enrich moments.json using winProb coefficients already exported in model.json."""
    model_path = output_dir / "model.json"
    if not model_path.exists():
        raise FileNotFoundError(f"Missing {model_path}; run full Stage 2 export first.")
    with model_path.open("r", encoding="utf-8") as fh:
        model_payload = json.load(fh)
    wp_coeffs = model_payload["winProb"]

    cached_moments = _load_optional_cache(
        cache_dir, ["moments_2025_2026.json", "moments.json", "moments.pkl", "moments_raw.json"]
    )
    if cached_moments is None:
        raise FileNotFoundError(f"No moments cache found in {cache_dir}.")
    moments_list = (
        cached_moments["moments"]
        if isinstance(cached_moments, dict) and "moments" in cached_moments
        else cached_moments
    )
    moments_payload = _enrich_moments_with_wp(moments_list, wp_coeffs)
    moments_path = output_dir / "moments.json"
    _write_json(moments_path, moments_payload)
    return moments_path
