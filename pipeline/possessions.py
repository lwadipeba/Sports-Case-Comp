"""Possession reconstruction, context feature engineering, and score reconciliation."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from pipeline import (
    AWAY_LINEUP_COLS,
    CACHE_DIR,
    HOME_LINEUP_COLS,
    SEASON_2024_2025,
    SEASON_2025_2026,
)
from pipeline.ingest import load_all_seasons

PRIOR_PACE_PER_48 = 98.5
PACE_PRIOR_MIN = 4.0


@dataclass(frozen=True)
class PossessionValidationReport:
    """Validation metrics for reconstructed possessions."""

    total_possessions: int
    by_season: dict[str, int]
    total_games: int
    exact_score_reconciled_games: int
    score_reconciliation_rate: float
    max_point_discrepancy: int
    invalid_lineup_possessions: int
    tech_only_possessions: int
    had_sub_possessions: int
    mean_points_per_poss: float
    mean_poss_duration_sec: float


def _other_team(team: str, away_team: str, home_team: str) -> str:
    return home_team if team == away_team else away_team


def _elapsed_game_sec(period: int, remaining_sec: int) -> int:
    if period <= 4:
        return (period - 1) * 720 + (720 - remaining_sec)
    return 2880 + (period - 5) * 300 + (300 - remaining_sec)


def _is_and1_lookahead(
    rows: list[tuple],
    idx: int,
    scoring_team: str,
    period: int,
    rem_sec: int,
    col_idx: dict[str, int],
) -> bool:
    """Check whether a made field goal is immediately followed by an and-1 1/1 FT."""
    n = len(rows)
    i_ev = col_idx["event_type"]
    i_per = col_idx["period"]
    i_rem = col_idx["remaining_sec"]
    i_team = col_idx["team"]
    i_tech = col_idx["is_tech_ft"]
    i_flag = col_idx["is_flagrant_ft"]
    i_outof = col_idx["ft_outof"]

    for j in range(idx + 1, min(n, idx + 8)):
        nxt = rows[j]
        if nxt[i_per] != period or nxt[i_rem] != rem_sec:
            break
        ev = nxt[i_ev]
        if ev in {"shot", "heave", "turnover", "end of period", "end of game"}:
            break
        if ev == "rebound":
            break
        if ev == "free throw":
            if nxt[i_tech] or nxt[i_flag]:
                continue
            if nxt[i_team] == scoring_team and nxt[i_outof] == 1:
                return True
            break
    return False


def _lineup_valid_5(lineup: tuple[object, ...]) -> bool:
    if len(lineup) != 5:
        return False
    for p in lineup:
        if p is None or (isinstance(p, float) and np.isnan(p)):
            return False
    return len(set(lineup)) == 5


def reconstruct_game_possessions(
    game_df: pd.DataFrame,
    col_idx: dict[str, int],
) -> list[dict]:
    """Reconstruct offensive possessions for one chronologically sorted game."""
    rows = list(game_df.itertuples(index=False, name=None))
    if not rows:
        return []

    first = rows[0]
    last = rows[-1]
    season = first[col_idx["season"]]
    game_id = first[col_idx["game_id"]]
    date = first[col_idx["date"]]
    game_type = first[col_idx["game_type"]]
    away_team = first[col_idx["away_team"]]
    home_team = first[col_idx["home_team"]]

    final_away_score = int(last[col_idx["away_score"]])
    final_home_score = int(last[col_idx["home_score"]])
    away_won = 1 if final_away_score > final_home_score else 0
    home_won = 1 if final_home_score > final_away_score else 0

    i_per = col_idx["period"]
    i_rem = col_idx["remaining_sec"]
    i_grem = col_idx["game_sec_remaining"]
    i_as = col_idx["away_score"]
    i_hs = col_idx["home_score"]
    i_team = col_idx["team"]
    i_ev = col_idx["event_type"]
    i_reb = col_idx["rebound_type"]
    i_res = col_idx["result"]
    i_pts = col_idx["points"]
    i_tech = col_idx["is_tech_ft"]
    i_flag = col_idx["is_flagrant_ft"]
    i_ftnum = col_idx["ft_num"]
    i_ftout = col_idx["ft_outof"]
    i_poss_col = col_idx["possession"]
    i_tposs_col = col_idx["team_possession"]
    i_aval = col_idx["away_lineup_valid"]
    i_hval = col_idx["home_lineup_valid"]

    a_idxs = [col_idx[c] for c in AWAY_LINEUP_COLS]
    h_idxs = [col_idx[c] for c in HOME_LINEUP_COLS]

    possessions: list[dict] = []
    active: dict | None = None
    pending_start_sec: int | None = None
    pending_period: int | None = None
    current_off: str | None = None
    prior_reg_poss_count = 0

    last_valid_away: tuple[str, ...] | None = None
    last_valid_home: tuple[str, ...] | None = None

    def get_side_lineups(r: tuple) -> tuple[tuple, tuple, bool]:
        nonlocal last_valid_away, last_valid_home
        a_lin = tuple(r[k] for k in a_idxs)
        h_lin = tuple(r[k] for k in h_idxs)
        a_ok = bool(r[i_aval])
        h_ok = bool(r[i_hval])
        if a_ok:
            last_valid_away = a_lin
        elif last_valid_away is not None:
            a_lin = last_valid_away
        if h_ok:
            last_valid_home = h_lin
        elif last_valid_home is not None:
            h_lin = last_valid_home
        both_ok = _lineup_valid_5(a_lin) and _lineup_valid_5(h_lin)
        return a_lin, h_lin, both_ok

    def compute_recent_pace(period: int, start_rem: int) -> float:
        elapsed_min = _elapsed_game_sec(period, start_rem) / 60.0
        prior_team_poss = prior_reg_poss_count / 2.0
        numer = prior_team_poss + PRIOR_PACE_PER_48 * (PACE_PRIOR_MIN / 48.0)
        denom = (elapsed_min + PACE_PRIOR_MIN) / 48.0
        return round(float(numer / max(denom, 1e-6)), 3)

    def open_possession(off_team: str, r: tuple, pre_away: int, pre_home: int) -> dict:
        per = int(r[i_per])
        ev_rem = int(r[i_rem])
        if pending_period == per and pending_start_sec is not None:
            start_rem = pending_start_sec
        else:
            start_rem = 720 if per <= 4 else 300
        start_rem = max(start_rem, ev_rem)
        start_grem = (4 - per) * 720 + start_rem if per <= 4 else start_rem

        a_lin, h_lin, valid = get_side_lineups(r)
        is_home = 1 if off_team == home_team else 0
        def_team = home_team if off_team == away_team else away_team
        off_lin = h_lin if is_home else a_lin
        def_lin = a_lin if is_home else h_lin
        off_sc = pre_home if is_home else pre_away
        def_sc = pre_away if is_home else pre_home

        return {
            "season": season,
            "game_id": game_id,
            "date": date,
            "game_type": game_type,
            "period": per,
            "remaining_sec": start_rem,
            "game_sec_remaining": start_grem,
            "score_margin": int(off_sc - def_sc),
            "off_team": off_team,
            "def_team": def_team,
            "is_home_off": is_home,
            "off_lin": off_lin,
            "def_lin": def_lin,
            "points_scored": 0,
            "recent_pace": compute_recent_pace(per, start_rem),
            "had_sub_in_poss": False,
            "lineup_valid": valid,
            "is_tech_only": False,
            "off_won": home_won if is_home else away_won,
        }

    def close_possession(end_rem_sec: int, next_off: str | None = None) -> None:
        nonlocal active, pending_start_sec, pending_period, current_off, prior_reg_poss_count
        if active is None:
            current_off = next_off
            return
        dur = float(max(0, active["remaining_sec"] - end_rem_sec))
        off_lin = active["off_lin"]
        def_lin = active["def_lin"]
        possessions.append(
            {
                "season": active["season"],
                "game_id": active["game_id"],
                "date": active["date"],
                "game_type": active["game_type"],
                "period": active["period"],
                "remaining_sec": active["remaining_sec"],
                "game_sec_remaining": active["game_sec_remaining"],
                "score_margin": active["score_margin"],
                "off_team": active["off_team"],
                "def_team": active["def_team"],
                "is_home_off": active["is_home_off"],
                "off_1": off_lin[0],
                "off_2": off_lin[1],
                "off_3": off_lin[2],
                "off_4": off_lin[3],
                "off_5": off_lin[4],
                "def_1": def_lin[0],
                "def_2": def_lin[1],
                "def_3": def_lin[2],
                "def_4": def_lin[3],
                "def_5": def_lin[4],
                "points_scored": int(active["points_scored"]),
                "poss_duration_sec": dur,
                "recent_pace": active["recent_pace"],
                "had_sub_in_poss": bool(active["had_sub_in_poss"]),
                "lineup_valid": bool(active["lineup_valid"]),
                "is_tech_only": bool(active["is_tech_only"]),
                "off_won": int(active["off_won"]),
            }
        )
        if not active["is_tech_only"]:
            prior_reg_poss_count += 1
        pending_period = active["period"]
        pending_start_sec = end_rem_sec
        active = None
        current_off = next_off

    for idx, r in enumerate(rows):
        ev = r[i_ev]
        per = int(r[i_per])
        rem = int(r[i_rem])
        team = r[i_team] if pd.notna(r[i_team]) else None
        pts = int(r[i_pts])
        a_sc = int(r[i_as])
        h_sc = int(r[i_hs])

        # Maintain last valid lineups even on non-live rows
        if bool(r[i_aval]):
            last_valid_away = tuple(r[k] for k in a_idxs)
        if bool(r[i_hval]):
            last_valid_home = tuple(r[k] for k in h_idxs)

        if ev == "start of period":
            if active is not None:
                close_possession(0 if active["period"] != per else rem, next_off=None)
            pending_period = per
            pending_start_sec = rem
            current_off = None
            continue

        if ev in {"end of period", "end of game"}:
            if active is not None:
                close_possession(rem, next_off=None)
            pending_period = per
            pending_start_sec = rem
            current_off = None
            continue

        # Close active possession if period advanced without explicit end-of-period
        if active is not None and active["period"] != per:
            close_possession(0, next_off=None)
            pending_period = per
            pending_start_sec = 720 if per <= 4 else 300

        if ev == "substitution":
            if active is not None:
                active["had_sub_in_poss"] = True
            continue

        if ev in {"timeout", "steal", "block", "ejection", "unknown"}:
            continue

        if ev == "jump ball":
            # In 2025-26, team_possession is exact; in 2024-25, possession holds tip recipient
            winner = None
            tp = r[i_tposs_col]
            if pd.notna(tp) and tp in {away_team, home_team}:
                winner = str(tp)
            elif pd.notna(r[i_poss_col]):
                tip_player = str(r[i_poss_col])
                a_set = {r[k] for k in a_idxs if pd.notna(r[k])}
                h_set = {r[k] for k in h_idxs if pd.notna(r[k])}
                if tip_player in a_set:
                    winner = away_team
                elif tip_player in h_set:
                    winner = home_team

            if active is not None:
                if winner is not None and winner != active["off_team"]:
                    close_possession(rem, next_off=winner)
            else:
                if winner is not None:
                    current_off = winner
                pending_period = per
                pending_start_sec = rem
            continue

        if ev in {"shot", "heave"}:
            if team not in {away_team, home_team}:
                continue
            pre_away = a_sc - (pts if team == away_team else 0)
            pre_home = h_sc - (pts if team == home_team else 0)

            if active is not None and active["off_team"] != team:
                close_possession(rem, next_off=team)
            if active is None:
                active = open_possession(team, r, pre_away, pre_home)

            active["points_scored"] += pts

            if ev == "shot" and str(r[i_res]).lower() == "made":
                if not _is_and1_lookahead(rows, idx, team, per, rem, col_idx):
                    close_possession(rem, next_off=_other_team(team, away_team, home_team))
            continue

        if ev == "rebound":
            reb_type = r[i_reb] if pd.notna(r[i_reb]) else None
            if reb_type == "defensive":
                if active is not None:
                    close_possession(rem, next_off=team)
                else:
                    current_off = team
                    pending_period = per
                    pending_start_sec = rem
            elif reb_type == "offensive":
                if active is None and team in {away_team, home_team}:
                    active = open_possession(team, r, a_sc, h_sc)
            elif reb_type == "team":
                # In 2024-25, team rebound by defense after missed shot/FT flips possession
                if active is not None and team in {away_team, home_team} and team != active["off_team"]:
                    close_possession(rem, next_off=team)
            continue

        if ev == "turnover":
            if team not in {away_team, home_team}:
                continue
            if active is not None and active["off_team"] != team:
                close_possession(rem, next_off=team)
            if active is None:
                active = open_possession(team, r, a_sc, h_sc)
            close_possession(rem, next_off=_other_team(team, away_team, home_team))
            continue

        if ev == "free throw":
            if team not in {away_team, home_team}:
                continue
            is_tech = bool(r[i_tech])
            is_flag = bool(r[i_flag])
            pre_away = a_sc - (pts if team == away_team else 0)
            pre_home = h_sc - (pts if team == home_team else 0)

            if is_tech:
                if active is not None and active["off_team"] == team:
                    active["points_scored"] += pts
                elif pts > 0:
                    # Dead-ball or opposing technical FT: preserve exact point attribution
                    is_home = 1 if team == home_team else 0
                    a_lin, h_lin, valid = get_side_lineups(r)
                    off_lin = h_lin if is_home else a_lin
                    def_lin = a_lin if is_home else h_lin
                    off_sc = pre_home if is_home else pre_away
                    def_sc = pre_away if is_home else pre_home
                    possessions.append(
                        {
                            "season": season,
                            "game_id": game_id,
                            "date": date,
                            "game_type": game_type,
                            "period": per,
                            "remaining_sec": rem,
                            "game_sec_remaining": int(r[i_grem]),
                            "score_margin": int(off_sc - def_sc),
                            "off_team": team,
                            "def_team": _other_team(team, away_team, home_team),
                            "is_home_off": is_home,
                            "off_1": off_lin[0],
                            "off_2": off_lin[1],
                            "off_3": off_lin[2],
                            "off_4": off_lin[3],
                            "off_5": off_lin[4],
                            "def_1": def_lin[0],
                            "def_2": def_lin[1],
                            "def_3": def_lin[2],
                            "def_4": def_lin[3],
                            "def_5": def_lin[4],
                            "points_scored": pts,
                            "poss_duration_sec": 0.0,
                            "recent_pace": compute_recent_pace(per, rem),
                            "had_sub_in_poss": False,
                            "lineup_valid": valid,
                            "is_tech_only": True,
                            "off_won": home_won if is_home else away_won,
                        }
                    )
                continue

            # Regular, flagrant, or clear-path free throw
            if active is not None and active["off_team"] != team:
                close_possession(rem, next_off=team)
            if active is None:
                active = open_possession(team, r, pre_away, pre_home)

            active["points_scored"] += pts

            ft_num = r[i_ftnum]
            ft_out = r[i_ftout]
            if (
                str(r[i_res]).lower() == "made"
                and pd.notna(ft_num)
                and pd.notna(ft_out)
                and int(ft_num) == int(ft_out)
                and not is_flag
            ):
                close_possession(rem, next_off=_other_team(team, away_team, home_team))
            continue

    if active is not None:
        close_possession(0, next_off=None)

    return possessions


def build_possessions(events_df: pd.DataFrame) -> tuple[pd.DataFrame, PossessionValidationReport]:
    """Reconstruct possessions for all games and validate points against final scores."""
    col_idx = {name: i for i, name in enumerate(events_df.columns)}
    all_poss: list[dict] = []

    game_finals: list[tuple[str, str, str, int, int]] = []
    for game_id, g_df in events_df.groupby("game_id", sort=False):
        game_poss = reconstruct_game_possessions(g_df, col_idx)
        all_poss.extend(game_poss)
        last = g_df.iloc[-1]
        game_finals.append(
            (
                str(game_id),
                str(last["away_team"]),
                str(last["home_team"]),
                int(last["away_score"]),
                int(last["home_score"]),
            )
        )

    poss_df = pd.DataFrame(all_poss)

    # Validate possession points against final game scores
    team_pts = (
        poss_df.groupby(["game_id", "off_team"])["points_scored"]
        .sum()
        .to_dict()
    )
    reconciled = 0
    max_disc = 0
    for game_id, away_t, home_t, final_a, final_h in game_finals:
        calc_a = int(team_pts.get((game_id, away_t), 0))
        calc_h = int(team_pts.get((game_id, home_t), 0))
        disc = max(abs(calc_a - final_a), abs(calc_h - final_h))
        max_disc = max(max_disc, disc)
        if disc == 0:
            reconciled += 1

    total_games = len(game_finals)
    by_season = {
        str(k): int(v) for k, v in poss_df["season"].value_counts().to_dict().items()
    }
    report = PossessionValidationReport(
        total_possessions=len(poss_df),
        by_season=by_season,
        total_games=total_games,
        exact_score_reconciled_games=reconciled,
        score_reconciliation_rate=reconciled / max(1, total_games),
        max_point_discrepancy=max_disc,
        invalid_lineup_possessions=int((~poss_df["lineup_valid"]).sum()),
        tech_only_possessions=int(poss_df["is_tech_only"].sum()),
        had_sub_possessions=int(poss_df["had_sub_in_poss"].sum()),
        mean_points_per_poss=float(poss_df["points_scored"].mean()),
        mean_poss_duration_sec=float(poss_df["poss_duration_sec"].mean()),
    )
    return poss_df, report


def run_possessions_pipeline(cache_dir: Path = CACHE_DIR) -> tuple[pd.DataFrame, PossessionValidationReport]:
    """Ingest both seasons, reconstruct possessions, validate, and save cache."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    events_df, ingest_reports = load_all_seasons((SEASON_2024_2025, SEASON_2025_2026))
    for rep in ingest_reports:
        print(rep)
    poss_df, val_report = build_possessions(events_df)
    out_path = cache_dir / "possessions.pkl"
    poss_df.to_pickle(out_path)
    print(f"Saved {len(poss_df)} possessions to {out_path} ({out_path.stat().st_size:,} bytes)")
    print(val_report)
    return poss_df, val_report


if __name__ == "__main__":
    run_possessions_pipeline()
