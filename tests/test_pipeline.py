"""Unit and artifact verification tests for Stage 1 of the Sixth Man pipeline."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

import pandas as pd

from pipeline import (
    CACHE_DIR,
    NBA_TEAMS,
    SEASON_2024_2025,
    SEASON_2025_2026,
    extract_player_id,
    map_game_type,
    parse_clock_to_sec,
    strip_player_id,
)
from pipeline.heatmaps import (
    GRID_COLS,
    GRID_ROWS,
    build_heatmaps_2025_2026,
    build_rosters_2025_2026,
    normalize_half_court_coords,
)
from pipeline.ingest import extract_opening_lineups, normalize_season_df
from pipeline.possessions import build_possessions


def _make_2024_2025_sample_df() -> pd.DataFrame:
    """Create a minimal 44-col 2024-2025 game with sub, and-1, O-reb, turnover, and tech FT."""
    away = ["A1", "A2", "A3", "A4", "A5"]
    home = ["H1", "H2", "H3", "H4", "H5"]
    away_sub = ["A1", "A2", "A3", "A4", "A6"]

    def row(
        play_id: int,
        period: int,
        rem: str,
        ev: str,
        typ: str,
        team: str | None,
        player: str | None,
        pts: int,
        a_sc: int,
        h_sc: int,
        res: str | None = None,
        a_lin: list[str] = away,
        h_lin: list[str] = home,
        entered: str | None = None,
        left: str | None = None,
        num: float | None = None,
        outof: float | None = None,
        poss: str | None = None,
        desc: str = "",
    ) -> dict:
        return {
            "game_id": "0022400001",
            "data_set": "NBA 2024-2025 Regular Season",
            "date": "1/14/2025",
            "a1": a_lin[0], "a2": a_lin[1], "a3": a_lin[2], "a4": a_lin[3], "a5": a_lin[4],
            "h1": h_lin[0], "h2": h_lin[1], "h3": h_lin[2], "h4": h_lin[3], "h5": h_lin[4],
            "period": period,
            "away_score": a_sc,
            "home_score": h_sc,
            "remaining_time": rem,
            "elapsed": "0:00:00",
            "play_length": "0:00:10",
            "play_id": play_id,
            "team": team,
            "event_type": ev,
            "assist": None,
            "away": None,
            "home": None,
            "block": None,
            "entered": entered,
            "left": left,
            "num": num,
            "opponent": None,
            "outof": outof,
            "player": player,
            "points": pts,
            "possession": poss,
            "reason": None,
            "result": res,
            "steal": None,
            "type": typ,
            "shot_distance": 12.0 if ev == "shot" else None,
            "original_x": 0.0,
            "original_y": 100.0,
            "converted_x": 25.0,
            "converted_y": 15.0,
            "description": desc,
        }

    rows = [
        row(1, 1, "0:12:00", "start of period", "start of period", None, None, 0, 0, 0),
        row(2, 1, "0:12:00", "jump ball", "jump ball", "BOS", "H1", 0, 0, 0, poss="A1"),
        # Away misses shot, O-reb, then makes layup + and-1 FT (3 pts total in 1 poss)
        row(3, 1, "0:11:45", "shot", "jump shot", "NYK", "A1", 0, 0, 0, res="missed"),
        row(4, 1, "0:11:42", "rebound", "rebound offensive", "NYK", "A2", 0, 0, 0),
        row(5, 1, "0:11:40", "shot", "layup", "NYK", "A2", 2, 2, 0, res="made"),
        row(6, 1, "0:11:40", "foul", "personal", "BOS", "H2", 0, 2, 0),
        row(7, 1, "0:11:40", "free throw", "free throw 1/1", "NYK", "A2", 1, 3, 0, res="made", num=1, outof=1),
        # Dead-ball sub between possessions (A6 for A5)
        row(8, 1, "0:11:40", "substitution", "sub", "NYK", "A5", 0, 3, 0, a_lin=away_sub, entered="A6", left="A5"),
        # Home misses shot, away gets defensive rebound
        row(9, 1, "0:11:20", "shot", "3pt jump shot", "BOS", "H1", 0, 3, 0, res="missed", a_lin=away_sub),
        row(10, 1, "0:11:17", "rebound", "rebound defensive", "NYK", "A6", 0, 3, 0, a_lin=away_sub),
        # Away turnover, then dead-ball tech by NYK -> BOS shoots tech FT
        row(11, 1, "0:11:05", "turnover", "bad pass", "NYK", "A1", 0, 3, 0, a_lin=away_sub),
        row(12, 1, "0:11:05", "foul", "technical", "NYK", "A1", 0, 3, 0, a_lin=away_sub),
        row(13, 1, "0:11:05", "free throw", "free throw technical", "BOS", "H3", 1, 3, 1, res="made", num=1, outof=1, a_lin=away_sub),
        row(14, 1, "0:00:00", "end of period", "end of period", None, None, 0, 3, 1, a_lin=away_sub),
    ]
    return pd.DataFrame(rows)


def _make_2025_2026_sample_df() -> pd.DataFrame:
    """Create a minimal 53-col 2025-2026 game with ID/Name prefixes and two-row subs."""
    away = ["A1", "A2", "A3", "A4", "A5"]
    home = ["H1", "H2", "H3", "H4", "H5"]

    def row(
        play_id: int,
        period: int,
        rem: str,
        ev: str,
        typ: str,
        team: str | None,
        player: str | None,
        pts: float | None,
        a_sc: int,
        h_sc: int,
        res: str | None = None,
        a_lin: list[str | None] = away,
        h_lin: list[str | None] = home,
        entered: str | None = None,
        left: str | None = None,
        num: float | None = None,
        outof: float | None = None,
        area: str | None = None,
        area_detail: str | None = None,
        ox: float | None = None,
        oy: float | None = None,
        desc: str = "",
    ) -> dict:
        return {
            "game_id": "0022500001",
            "data_set": "NBA 2025-2026 Regular Season",
            "date": "2025-10-21",
            "a1": a_lin[0], "a2": a_lin[1], "a3": a_lin[2], "a4": a_lin[3], "a5": a_lin[4],
            "h1": h_lin[0], "h2": h_lin[1], "h3": h_lin[2], "h4": h_lin[3], "h5": h_lin[4],
            "period": period,
            "away_score": a_sc,
            "home_score": h_sc,
            "remaining_time": rem,
            "elapsed": "0:00:00",
            "play_length": "0:00:10",
            "play_id": play_id,
            "team": team,
            "event_type": ev,
            "assist": None,
            "away": None,
            "home": None,
            "block": None,
            "entered": entered,
            "left": left,
            "num": num,
            "opponent": None,
            "outof": outof,
            "player": player,
            "points": pts,
            "possession": None,
            "reason": None,
            "result": res,
            "steal": None,
            "type": typ,
            "shot_distance": 25.0 if ev == "shot" else None,
            "original_x": ox,
            "original_y": oy,
            "description": desc,
            "away_team": "HOU",
            "home_team": "OKC",
            "team_possession": team,
            "time_actual": "2025-10-21T23:43:24Z",
            "qualifiers1": None,
            "qualifiers2": None,
            "qualifiers3": None,
            "qualifiers4": None,
            "area": area,
            "area_detail": area_detail,
            "official": None,
        }

    away_out = ["A1", "A2", None, "A4", "A5"]
    away_in = ["A1", "A2", "A6", "A4", "A5"]
    away_dup = ["A1", "A2", "A2", "A4", "A5"]

    rows = [
        row(100, 1, "0:12:00", "start of period", "start", None, None, None, 0, 0),
        row(200, 1, "0:11:30", "shot", "jump shot", "HOU", "1630578/A1", 3.0, 3, 0, res="made", area="left", area_detail="24+ Center", ox=32.0, oy=50.0),
        # Two-row substitution (out leaves None in a3, then in fills A6)
        row(300, 1, "0:11:30", "substitution", "out", "HOU", "1631095/A3", None, 3, 0, a_lin=away_out, left="A3"),
        row(400, 1, "0:11:30", "substitution", "in", "HOU", "1631106/A6", None, 3, 0, a_lin=away_in, entered="A6"),
        # Technical foul with /undefined player -> should map to None
        row(500, 1, "0:11:00", "technical foul", "technical", "OKC", "201690/undefined", None, 3, 0, a_lin=away_in),
        # Duplicate player row -> should flag away_lineup_valid = False
        row(600, 1, "0:10:50", "shot", "layup", "OKC", "1628983/H1", 2.0, 3, 2, res="made", a_lin=away_dup, area="right", area_detail="0-8 Center", ox=94.4, oy=50.0),
        row(700, 1, "0:00:00", "end of period", "end", None, None, None, 3, 2, a_lin=away_in),
    ]
    return pd.DataFrame(rows)


class TestHelpers(unittest.TestCase):
    def test_strip_player_id(self) -> None:
        self.assertEqual(strip_player_id("203500/Steven Adams"), "Steven Adams")
        self.assertEqual(strip_player_id("Jayson Tatum"), "Jayson Tatum")
        self.assertIsNone(strip_player_id("201690/undefined"))
        self.assertIsNone(strip_player_id(None))
        self.assertIsNone(strip_player_id(float("nan")))
        self.assertEqual(extract_player_id("203500/Steven Adams"), "203500")
        self.assertIsNone(extract_player_id("Jayson Tatum"))
        self.assertIsNone(extract_player_id("201690/undefined"))

    def test_parse_clock_to_sec(self) -> None:
        self.assertEqual(parse_clock_to_sec("0:12:00"), 720)
        self.assertEqual(parse_clock_to_sec("0:05:31"), 331)
        self.assertEqual(parse_clock_to_sec("00:00"), 0)

    def test_map_game_type(self) -> None:
        self.assertEqual(map_game_type("NBA 2025-2026 Regular Season"), "regular")
        self.assertEqual(map_game_type("NBA 2026 Playoffs"), "playoff")
        self.assertEqual(map_game_type("NBA 2026 Play-In"), "playin")
        self.assertEqual(map_game_type("NBA 2025 In-Season Tournament"), "ist")


class TestIngestAndPossessions(unittest.TestCase):
    def test_ingest_2024_2025_and_possessions(self) -> None:
        raw24 = _make_2024_2025_sample_df()
        df24, rep = normalize_season_df(raw24, SEASON_2024_2025)
        self.assertEqual(rep.games, 1)
        self.assertEqual(rep.unresolved_team_games, 0)
        self.assertEqual(rep.missing_opening_lineup_games, 0)
        self.assertEqual(df24["date"].iloc[0], "2025-01-14")
        self.assertEqual(df24["away_team"].iloc[0], "NYK")
        self.assertEqual(df24["home_team"].iloc[0], "BOS")

        opening = extract_opening_lineups(df24)
        self.assertEqual(len(opening), 1)
        self.assertEqual(list(opening[["a1", "a2", "a3", "a4", "a5"]].iloc[0]), ["A1", "A2", "A3", "A4", "A5"])

        poss_df, p_rep = build_possessions(df24)
        self.assertEqual(p_rep.total_games, 1)
        self.assertEqual(p_rep.exact_score_reconciled_games, 1)
        self.assertEqual(p_rep.max_point_discrepancy, 0)
        # First NYK possession: missed shot + O-reb + made layup + and-1 = 3 pts
        first_poss = poss_df.iloc[0]
        self.assertEqual(first_poss["off_team"], "NYK")
        self.assertEqual(int(first_poss["points_scored"]), 3)
        self.assertEqual(int(first_poss["score_margin"]), 0)
        self.assertFalse(bool(first_poss["had_sub_in_poss"]))
        # Second possession (BOS): A6 entered between possessions so A6 is in def lineup
        second_poss = poss_df.iloc[1]
        self.assertEqual(second_poss["off_team"], "BOS")
        self.assertIn("A6", [second_poss[f"def_{i}"] for i in range(1, 6)])

    def test_ingest_2025_2026_two_row_subs_and_validation(self) -> None:
        raw25 = _make_2025_2026_sample_df()
        df25, rep = normalize_season_df(raw25, SEASON_2025_2026)
        self.assertEqual(rep.games, 1)
        self.assertEqual(df25.loc[df25["play_id"] == 200, "player"].iloc[0], "A1")
        self.assertTrue(pd.isna(df25.loc[df25["play_id"] == 500, "player"].iloc[0]))
        self.assertEqual(df25.loc[df25["play_id"] == 300, "sub_direction"].iloc[0], "out")
        self.assertEqual(df25.loc[df25["play_id"] == 400, "sub_direction"].iloc[0], "in")
        self.assertFalse(bool(df25.loc[df25["play_id"] == 300, "away_lineup_valid"].iloc[0]))
        self.assertTrue(bool(df25.loc[df25["play_id"] == 400, "away_lineup_valid"].iloc[0]))
        # Duplicate player A2 in row 600 must fail validation
        self.assertFalse(bool(df25.loc[df25["play_id"] == 600, "away_lineup_valid"].iloc[0]))

        poss_df, p_rep = build_possessions(df25)
        self.assertEqual(p_rep.exact_score_reconciled_games, 1)
        # Row 600 falls back to last valid away lineup (with A6), preserving 5 distinct players
        self.assertTrue(bool(poss_df["lineup_valid"].all()))

    def test_heatmaps_and_rosters_on_sample(self) -> None:
        raw25 = _make_2025_2026_sample_df()
        df25, _ = normalize_season_df(raw25, SEASON_2025_2026)
        poss_df, _ = build_possessions(df25)

        rosters = build_rosters_2025_2026(df25, poss_df)
        hou_by_id = {p["id"]: p for p in rosters["HOU"]}
        self.assertEqual(hou_by_id["A1"]["nbaId"], "1630578")
        self.assertEqual(hou_by_id["A6"]["nbaId"], "1631106")
        self.assertEqual(hou_by_id["A1"]["starts"], 1)
        self.assertEqual(hou_by_id["A1"]["reserveGames"], 0)
        self.assertTrue(hou_by_id["A1"]["defaultStarter"])
        self.assertEqual(hou_by_id["A6"]["starts"], 0)
        self.assertEqual(hou_by_id["A6"]["reserveGames"], 1)
        self.assertFalse(hou_by_id["A6"]["defaultStarter"])

        heatmaps = build_heatmaps_2025_2026(df25)
        self.assertEqual(heatmaps["A1"]["totalPoints"], 3)
        self.assertEqual(len(heatmaps["A1"]["grid"]), GRID_ROWS)
        self.assertEqual(len(heatmaps["A1"]["grid"][0]), GRID_COLS)
        self.assertEqual(sum(sum(r) for r in heatmaps["A1"]["grid"]), 3)

        # Verify left & right rim coordinates both map near (50, 88.8)
        hx, hy = normalize_half_court_coords(
            pd.Series([5.6, 94.4]), pd.Series([50.0, 50.0]), pd.Series(["left", "right"])
        )
        self.assertAlmostEqual(float(hx[0]), 50.0, places=1)
        self.assertAlmostEqual(float(hx[1]), 50.0, places=1)
        self.assertAlmostEqual(float(hy[0]), 88.8, places=1)
        self.assertAlmostEqual(float(hy[1]), 88.8, places=1)


class TestStage1GeneratedArtifacts(unittest.TestCase):
    """Verify the real full-season Stage 1 artifacts in pipeline/_cache/."""

    def test_possessions_cache(self) -> None:
        path = CACHE_DIR / "possessions.pkl"
        self.assertTrue(path.exists(), f"Missing {path}")
        df = pd.read_pickle(path)
        required_cols = {
            "season", "game_id", "date", "game_type", "period", "remaining_sec",
            "game_sec_remaining", "score_margin", "off_team", "def_team", "is_home_off",
            "off_1", "off_2", "off_3", "off_4", "off_5",
            "def_1", "def_2", "def_3", "def_4", "def_5",
            "points_scored", "poss_duration_sec", "recent_pace",
            "had_sub_in_poss", "lineup_valid", "off_won",
        }
        self.assertTrue(required_cols.issubset(set(df.columns)))
        self.assertEqual(int(df.isna().sum().sum()), 0)
        self.assertEqual(set(df["season"].unique()), {SEASON_2024_2025, SEASON_2025_2026})
        self.assertGreater(len(df), 500_000)
        self.assertTrue(bool(df["lineup_valid"].all()))

    def test_rosters_cache(self) -> None:
        path = CACHE_DIR / "rosters_2025_2026.json"
        self.assertTrue(path.exists(), f"Missing {path}")
        rosters = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(set(rosters.keys()), set(NBA_TEAMS))
        for team, players in rosters.items():
            self.assertGreater(len(players), 10)
            for p in players:
                self.assertEqual(p["team"], team)
                self.assertNotIn("/", p["id"])
                self.assertNotEqual(p["id"].lower(), "undefined")
                self.assertEqual(p["gamesPlayed"], p["starts"] + p["reserveGames"])
                self.assertIsInstance(p["defaultStarter"], bool)
                self.assertIsInstance(p.get("nbaId"), str)
                self.assertTrue(p["nbaId"].isdigit())

    def test_heatmaps_cache(self) -> None:
        path = CACHE_DIR / "heatmaps_2025_2026.json"
        self.assertTrue(path.exists(), f"Missing {path}")
        heatmaps = json.loads(path.read_text(encoding="utf-8"))
        self.assertGreater(len(heatmaps), 500)
        for player, hm in list(heatmaps.items())[:100]:
            self.assertNotIn("/", player)
            self.assertEqual(len(hm["grid"]), GRID_ROWS)
            self.assertEqual(len(hm["grid"][0]), GRID_COLS)
            self.assertEqual(sum(sum(r) for r in hm["grid"]), hm["totalPoints"])
            self.assertEqual(sum(z["shots"] for z in hm["zones"]), hm["totalShots"])
            self.assertEqual(sum(z["points"] for z in hm["zones"]), hm["totalPoints"])

    def test_moments_cache(self) -> None:
        path = CACHE_DIR / "moments_2025_2026.json"
        self.assertTrue(path.exists(), f"Missing {path}")
        moments = json.loads(path.read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(moments), 30)
        self.assertEqual({m["targetTeam"] for m in moments}, set(NBA_TEAMS))
        marquee_count = sum(1 for m in moments if m.get("isMarquee"))
        self.assertEqual(marquee_count, 7)
        for m in moments:
            idx = m["momentIndex"]
            self.assertGreaterEqual(idx, 0)
            self.assertLess(idx + 1, len(m["snapshots"]))
            if not m.get("isMarquee"):
                self.assertLessEqual(len(m["snapshots"]), 16)
                self.assertGreaterEqual(len(m["snapshots"]), 6)
            self.assertIsNotNone(m["snapshots"][idx + 1]["subEvent"])
            target_is_home = m["targetTeam"] == m["homeTeam"]
            for snap in m["snapshots"]:
                self.assertEqual(len(set(snap["awayLineup"])), 5)
                self.assertEqual(len(set(snap["homeLineup"])), 5)
                target_lin = set(snap["homeLineup"] if target_is_home else snap["awayLineup"])
                self.assertEqual(len(target_lin & set(snap["availableReserves"])), 0)
                self.assertGreaterEqual(snap["wpHome"], 0.0)
                self.assertLessEqual(snap["wpHome"], 1.0)


if __name__ == "__main__":
    unittest.main()
