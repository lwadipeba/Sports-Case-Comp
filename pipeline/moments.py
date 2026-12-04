"""Curate 2025-2026 high-stakes Decision Moments and step-by-step replay timelines."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

import pandas as pd

from pipeline import (
    AWAY_LINEUP_COLS,
    CACHE_DIR,
    HOME_LINEUP_COLS,
    NBA_TEAMS,
    SEASON_2025_2026,
)
from pipeline.ingest import load_season


@dataclass(frozen=True)
class MomentSpec:
    """Configuration for a curated 2025-2026 Decision Moment game."""

    game_id: str
    title: str
    stage: str
    target_team: str
    target_period: int
    target_clock_sec: int  # Target substitution timestamp (remaining_sec)
    is_marquee: bool = True


CURATED_MOMENTS: list[MomentSpec] = [
    MomentSpec(
        game_id="0042500405",
        title="NBA Finals Game 5: NYK 94 @ SAS 90",
        stage="NBA Finals · Game 5",
        target_team="NYK",
        target_period=4,
        target_clock_sec=331,  # 0:05:31 — NYK trails 79-83, Towns <-> Robinson
    ),
    MomentSpec(
        game_id="0042500404",
        title="NBA Finals Game 4: SAS 106 @ NYK 107",
        stage="NBA Finals · Game 4",
        target_team="SAS",
        target_period=4,
        target_clock_sec=272,  # 0:04:32 — SAS leads 99-95, Castle <-> Harper
    ),
    MomentSpec(
        game_id="0042500317",
        title="West Finals Game 7: SAS 111 @ OKC 103",
        stage="Western Conf. Finals · Game 7",
        target_team="SAS",
        target_period=4,
        target_clock_sec=408,  # 0:06:48 — SAS leads 97-91, 3-man bench rotation
    ),
    MomentSpec(
        game_id="0042500301",
        title="East Finals Game 1 (OT): CLE 104 @ NYK 115",
        stage="Eastern Conf. Finals · Game 1 (OT)",
        target_team="NYK",
        target_period=5,
        target_clock_sec=105,  # OT 0:01:45 — NYK leads 110-104, Hart <-> Brunson
    ),
    MomentSpec(
        game_id="0052500111",
        title="East Play-In (OT): MIA 126 @ CHA 127",
        stage="Eastern Play-In · OT",
        target_team="CHA",
        target_period=4,
        target_clock_sec=225,  # 0:03:45 — CHA trails 102-105, Williams <-> Knueppel
    ),
    MomentSpec(
        game_id="0022501230",
        title="NBA Cup Semifinal: SAS 111 @ OKC 109",
        stage="NBA Cup · Semifinal",
        target_team="OKC",
        target_period=4,
        target_clock_sec=222,  # 0:03:42 — OKC trails 98-99, Mitchell <-> Caruso
    ),
    MomentSpec(
        game_id="0042500403",
        title="Knicks mid-game double substitution",
        stage="NBA Finals · Game 3",
        target_team="NYK",
        target_period=3,
        target_clock_sec=381,
    ),
]

STAGE_LABELS = {
    "playoff": "Playoffs",
    "playin": "Play-In",
    "ist": "NBA Cup",
    "regular": "Late Season",
}


def _format_clock(remaining_sec: int) -> str:
    mins, secs = divmod(max(0, int(remaining_sec)), 60)
    return f"{mins:02d}:{secs:02d}"


def _baseline_wp(margin_home: int, period: int, remaining_sec: int) -> float:
    """Preliminary logistic win-probability baseline (Stage 2 refines with fitted WP)."""
    if period <= 4:
        grem = (4 - period) * 720 + remaining_sec
    else:
        grem = remaining_sec
    time_frac = max(grem / 2880.0, 0.012)
    z = 0.145 * margin_home / math.sqrt(time_frac)
    z = max(-20.0, min(20.0, z))
    return round(1.0 / (1.0 + math.exp(-z)), 4)


def _baseline_wp_leverage(
    away_score: int,
    home_score: int,
    period: int,
    remaining_sec: int,
    target_is_home: bool,
) -> float:
    """Change in targetTeam win probability per +2 points at current game state."""
    margin_home = home_score - away_score
    wp_now_home = _baseline_wp(margin_home, period, remaining_sec)
    delta = 2 if target_is_home else -2
    wp_plus_home = _baseline_wp(margin_home + delta, period, remaining_sec)
    if target_is_home:
        return round(wp_plus_home - wp_now_home, 4)
    return round((1.0 - wp_plus_home) - (1.0 - wp_now_home), 4)


def _select_team_moment_specs(
    events_25: pd.DataFrame,
    marquee_specs: list[MomentSpec],
) -> list[MomentSpec]:
    """Select 1 high-leverage late-game stoppage MomentSpec for each remaining team."""
    covered = {m.target_team for m in marquee_specs}
    remaining = sorted(NBA_TEAMS - covered)

    # Precompute final scores per game for rich titles
    finals = (
        events_25.groupby("game_id", sort=False)
        .agg(
            away_team=("away_team", "first"),
            home_team=("home_team", "first"),
            away_final=("away_score", "last"),
            home_final=("home_score", "last"),
            max_period=("period", "max"),
        )
        .to_dict(orient="index")
    )

    subs = events_25[
        (events_25["event_type"] == "substitution")
        & (events_25["period"] >= 4)
        & (events_25["remaining_sec"] >= 45)
        & (events_25["remaining_sec"] <= 420)
        & ~((events_25["period"] >= 5) & (events_25["remaining_sec"] >= 299))
    ].copy()
    subs["margin"] = (subs["home_score"] - subs["away_score"]).abs()

    specs: list[MomentSpec] = []
    stage_rank = {"playoff": 0, "playin": 1, "regular": 2, "ist": 2}

    for team in remaining:
        t_subs = subs[subs["team"] == team]
        post_cut = t_subs[(t_subs["date"] >= "2026-03-21") & (t_subs["margin"] <= 8)]
        pool = post_cut if not post_cut.empty else t_subs[t_subs["margin"] <= 8]
        if pool.empty:
            pool = t_subs

        grp = (
            pool.groupby(
                ["game_id", "date", "game_type", "period", "remaining_sec"],
                sort=False,
            )
            .agg(
                n_out=("sub_direction", lambda s: int((s == "out").sum())),
                n_in=("sub_direction", lambda s: int((s == "in").sum())),
                margin=("margin", "first"),
            )
            .reset_index()
        )
        valid_swaps = grp[(grp["n_out"] == grp["n_in"]) & (grp["n_out"].isin([1, 2]))].copy()
        if valid_swaps.empty:
            valid_swaps = grp[(grp["n_out"] == grp["n_in"]) & (grp["n_out"] >= 1)].copy()

        valid_swaps["is_post"] = (valid_swaps["date"] >= "2026-03-21").astype(int)
        valid_swaps["stage_rank"] = valid_swaps["game_type"].map(stage_rank).fillna(3)
        valid_swaps = valid_swaps.sort_values(
            ["is_post", "stage_rank", "margin", "remaining_sec", "date"],
            ascending=[False, True, True, True, False],
        )

        best = valid_swaps.iloc[0]
        gid = str(best["game_id"])
        meta = finals[gid]
        ot_tag = " (OT)" if int(meta["max_period"]) > 4 else ""
        stage = f"{STAGE_LABELS.get(str(best['game_type']), 'Late Season')}{ot_tag}"
        title = (
            f"{team} Clutch Decision: "
            f"{meta['away_team']} {int(meta['away_final'])} @ "
            f"{meta['home_team']} {int(meta['home_final'])}"
        )
        specs.append(
            MomentSpec(
                game_id=gid,
                title=title,
                stage=stage,
                target_team=team,
                target_period=int(best["period"]),
                target_clock_sec=int(best["remaining_sec"]),
                is_marquee=False,
            )
        )

    return specs


def _collapse_game_timeline(
    game_df: pd.DataFrame,
    spec: MomentSpec,
) -> dict:
    """Build replay snapshots around a recorded substitution."""
    away_team = str(game_df["away_team"].iloc[0])
    home_team = str(game_df["home_team"].iloc[0])
    date = str(game_df["date"].iloc[0])
    target_is_home = spec.target_team == home_team

    # All participants for target_team across the entire game (for availableReserves)
    target_cols = HOME_LINEUP_COLS if target_is_home else AWAY_LINEUP_COLS
    all_target_players = sorted(
        {
            str(p)
            for p in game_df[target_cols].to_numpy().ravel()
            if pd.notna(p)
        }
    )

    # Late-game replays run through the final buzzer. A mid-game replay stays in
    # its quarter and starts two minutes before the substitution.
    mid_game = spec.target_period < 4
    start_period = spec.target_period if mid_game else 4
    start_sec = min(720, spec.target_clock_sec + 120) if mid_game else 480
    window = (game_df["period"] == start_period) & (game_df["remaining_sec"] <= start_sec)
    if not mid_game:
        window |= game_df["period"] > start_period
    clutch = game_df[window].reset_index(drop=True)
    pre_clutch = game_df[
        (game_df["period"] < start_period)
        | ((game_df["period"] == start_period) & (game_df["remaining_sec"] > start_sec))
    ]
    valid_pre = pre_clutch[pre_clutch["away_lineup_valid"] & pre_clutch["home_lineup_valid"]]
    init_row = valid_pre.iloc[-1] if not valid_pre.empty else clutch.iloc[0]

    curr_away_lineup = [str(init_row[c]) for c in AWAY_LINEUP_COLS]
    curr_home_lineup = [str(init_row[c]) for c in HOME_LINEUP_COLS]

    snapshots: list[dict] = []
    first_c = clutch.iloc[0]
    init_target_lineup = curr_home_lineup if target_is_home else curr_away_lineup
    init_per = int(first_c["period"])
    init_rem = int(first_c["remaining_sec"])
    init_as = int(first_c["away_score"])
    init_hs = int(first_c["home_score"])

    snapshots.append(
        {
            "period": init_per,
            "clock": _format_clock(init_rem),
            "remainingSec": init_rem,
            "awayScore": init_as,
            "homeScore": init_hs,
            "awayLineup": list(curr_away_lineup),
            "homeLineup": list(curr_home_lineup),
            "availableReserves": [p for p in all_target_players if p not in init_target_lineup],
            "wpHome": _baseline_wp(init_hs - init_as, init_per, init_rem),
            "wpLeverage": _baseline_wp_leverage(
                init_as, init_hs, init_per, init_rem, target_is_home
            ),
            "subEvent": None,
            "description": f"Replay begins (Q{init_per} {_format_clock(init_rem)})",
        }
    )

    n = len(clutch)
    idx = 0
    moment_index: int | None = None

    while idx < n:
        row = clutch.iloc[idx]
        ev = str(row["event_type"])
        per = int(row["period"])
        rem = int(row["remaining_sec"])
        a_sc = int(row["away_score"])
        h_sc = int(row["home_score"])

        # Group simultaneous substitutions at the exact same (period, remaining_sec)
        if ev == "substitution":
            pre_away = list(curr_away_lineup)
            pre_home = list(curr_home_lineup)
            subs_by_team: dict[str, dict[str, list[str]]] = {}

            j = idx
            while j < n:
                rj = clutch.iloc[j]
                if (
                    str(rj["event_type"]) != "substitution"
                    or int(rj["period"]) != per
                    or int(rj["remaining_sec"]) != rem
                ):
                    break
                t_sub = str(rj["team"])
                bucket = subs_by_team.setdefault(t_sub, {"out": [], "in": []})
                if str(rj["sub_direction"]) == "out" and pd.notna(rj["left"]):
                    bucket["out"].append(str(rj["left"]))
                elif str(rj["sub_direction"]) == "in" and pd.notna(rj["entered"]):
                    bucket["in"].append(str(rj["entered"]))
                else:
                    if pd.notna(rj["left"]):
                        bucket["out"].append(str(rj["left"]))
                    if pd.notna(rj["entered"]):
                        bucket["in"].append(str(rj["entered"]))
                if bool(rj["away_lineup_valid"]):
                    curr_away_lineup = [str(rj[c]) for c in AWAY_LINEUP_COLS]
                if bool(rj["home_lineup_valid"]):
                    curr_home_lineup = [str(rj[c]) for c in HOME_LINEUP_COLS]
                j += 1

            if j < n:
                rn = clutch.iloc[j]
                if bool(rn["away_lineup_valid"]):
                    curr_away_lineup = [str(rn[c]) for c in AWAY_LINEUP_COLS]
                if bool(rn["home_lineup_valid"]):
                    curr_home_lineup = [str(rn[c]) for c in HOME_LINEUP_COLS]

            is_target_moment = (
                per == spec.target_period
                and rem == spec.target_clock_sec
                and spec.target_team in subs_by_team
                and moment_index is None
            )
            if is_target_moment:
                pre_target_lin = pre_home if target_is_home else pre_away
                target_sub = subs_by_team[spec.target_team]
                out_str = ", ".join(target_sub["out"])
                in_str = ", ".join(target_sub["in"])
                eligible = all_target_players
                if mid_game:
                    # Use only prior appearances to establish availability for this comparison.
                    earlier = game_df[(game_df["period"] < per) | (
                        (game_df["period"] == per) & (game_df["remaining_sec"] > rem)
                    )]
                    eligible = sorted({str(p) for p in earlier[target_cols].to_numpy().ravel() if pd.notna(p)})
                snapshots.append(
                    {
                        "period": per,
                        "clock": _format_clock(rem),
                        "remainingSec": rem,
                        "awayScore": a_sc,
                        "homeScore": h_sc,
                        "awayLineup": pre_away,
                        "homeLineup": pre_home,
                        "availableReserves": [
                            p for p in eligible if p not in pre_target_lin
                        ],
                        "wpHome": _baseline_wp(h_sc - a_sc, per, rem),
                        "wpLeverage": _baseline_wp_leverage(
                            a_sc, h_sc, per, rem, target_is_home
                        ),
                        "subEvent": None,
                        "description": (
                            f"Decision Moment ({spec.target_team} stoppage): "
                            f"Historical choice substituted {in_str} for {out_str}"
                        ),
                    }
                )
                moment_index = len(snapshots) - 1

            post_target_lin = curr_home_lineup if target_is_home else curr_away_lineup
            sub_team_primary = (
                spec.target_team
                if spec.target_team in subs_by_team
                else next(iter(subs_by_team))
            )
            desc_parts = [
                f"{st}: {', '.join(pairs['in'])} in for {', '.join(pairs['out'])}"
                for st, pairs in subs_by_team.items()
            ]
            snapshots.append(
                {
                    "period": per,
                    "clock": _format_clock(rem),
                    "remainingSec": rem,
                    "awayScore": a_sc,
                    "homeScore": h_sc,
                    "awayLineup": list(curr_away_lineup),
                    "homeLineup": list(curr_home_lineup),
                    "availableReserves": [
                        p for p in all_target_players if p not in post_target_lin
                    ],
                    "wpHome": _baseline_wp(h_sc - a_sc, per, rem),
                    "wpLeverage": _baseline_wp_leverage(
                        a_sc, h_sc, per, rem, target_is_home
                    ),
                    "subEvent": {
                        "team": sub_team_primary,
                        "out": subs_by_team[sub_team_primary]["out"],
                        "in": subs_by_team[sub_team_primary]["in"],
                    },
                    "description": "Sub — " + "; ".join(desc_parts),
                }
            )
            idx = j
            continue

        if bool(row["away_lineup_valid"]):
            curr_away_lineup = [str(row[c]) for c in AWAY_LINEUP_COLS]
        if bool(row["home_lineup_valid"]):
            curr_home_lineup = [str(row[c]) for c in HOME_LINEUP_COLS]

        include_play = (
            int(row["points"]) > 0
            or ev in {"start of period", "end of period", "end of game"}
            or (ev == "turnover" and rem <= 120)
        )
        if include_play:
            target_lin = curr_home_lineup if target_is_home else curr_away_lineup
            desc = str(row["description"]) if pd.notna(row["description"]) else ev.title()
            if ev == "end of game":
                desc = f"Final: {away_team} {a_sc} — {home_team} {h_sc}"
            elif ev == "end of period":
                desc = f"End of Q{per}: {away_team} {a_sc} — {home_team} {h_sc}"
            snapshots.append(
                {
                    "period": per,
                    "clock": _format_clock(rem),
                    "remainingSec": rem,
                    "awayScore": a_sc,
                    "homeScore": h_sc,
                    "awayLineup": list(curr_away_lineup),
                    "homeLineup": list(curr_home_lineup),
                    "availableReserves": [p for p in all_target_players if p not in target_lin],
                    "wpHome": _baseline_wp(h_sc - a_sc, per, rem),
                    "wpLeverage": _baseline_wp_leverage(
                        a_sc, h_sc, per, rem, target_is_home
                    ),
                    "subEvent": None,
                    "description": desc,
                }
            )

        idx += 1

    if moment_index is None:
        raise ValueError(
            f"Target Decision Moment not found for game {spec.game_id} "
            f"({spec.target_team} P{spec.target_period} {spec.target_clock_sec}s)"
        )

    # Keep non-marquee team moments compact (~10-16 snapshots around the decision window)
    if not spec.is_marquee and len(snapshots) > 15:
        lo = max(0, moment_index - 4)
        hi = min(len(snapshots), lo + 14)
        if hi - lo < 12 and lo > 0:
            lo = max(0, hi - 14)
        sliced = snapshots[lo:hi]
        # Ensure final game state is preserved if immediately after window
        if hi < len(snapshots) and sliced[-1]["clock"] != snapshots[-1]["clock"]:
            sliced = sliced[:-1] + [snapshots[-1]]
        moment_index = moment_index - lo
        snapshots = sliced

    return {
        "gameId": spec.game_id,
        "date": date,
        "title": spec.title,
        "stage": spec.stage,
        "isMarquee": spec.is_marquee,
        "awayTeam": away_team,
        "homeTeam": home_team,
        "targetTeam": spec.target_team,
        "momentIndex": moment_index,
        "snapshots": snapshots,
    }


def build_moments_2025_2026(
    events_25: pd.DataFrame,
    marquee_specs: list[MomentSpec] = CURATED_MOMENTS,
    include_all_teams: bool = True,
) -> list[dict]:
    """Build marquee Decision Moments plus 1 late-game moment for all remaining NBA teams."""
    specs = list(marquee_specs)
    if include_all_teams:
        specs.extend(_select_team_moment_specs(events_25, marquee_specs))

    target_ids = {s.game_id for s in specs}
    subset = events_25[events_25["game_id"].isin(target_ids)]
    by_game = {gid: g.reset_index(drop=True) for gid, g in subset.groupby("game_id", sort=False)}

    moments: list[dict] = []
    for spec in specs:
        g_df = by_game.get(spec.game_id)
        if g_df is None or g_df.empty:
            raise ValueError(f"Curated game_id {spec.game_id} not found in 2025-2026 CSV")
        moments.append(_collapse_game_timeline(g_df, spec))
    return moments


def run_moments_pipeline(cache_dir: Path = CACHE_DIR) -> list[dict]:
    """Generate moments_2025_2026.json covering all 30 teams into cache_dir."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    events_25, _ = load_season(SEASON_2025_2026)
    moments = build_moments_2025_2026(events_25)
    out_path = cache_dir / "moments_2025_2026.json"
    out_path.write_text(json.dumps(moments, separators=(",", ":")), encoding="utf-8")

    covered_teams = {m["targetTeam"] for m in moments}
    print(
        f"Saved {len(moments)} Decision Moments covering {len(covered_teams)}/30 teams "
        f"to {out_path} ({out_path.stat().st_size:,} bytes)"
    )
    for m in moments[:8]:
        snap = m["snapshots"][m["momentIndex"]]
        nxt = m["snapshots"][m["momentIndex"] + 1]
        print(
            f"  [{m['gameId']}] ({m['targetTeam']}) {m['title']} | "
            f"snapshots={len(m['snapshots'])}, momentIndex={m['momentIndex']} "
            f"(P{snap['period']} {snap['clock']} {m['awayTeam']} {snap['awayScore']}-"
            f"{snap['homeScore']} {m['homeTeam']}, reserves={len(snap['availableReserves'])}) "
            f"-> next sub={nxt['subEvent']}"
        )
    return moments


if __name__ == "__main__":
    run_moments_pipeline()
