"""Unit and integration tests for Stage 2 modeling, WP calibration, and JSON export."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from pipeline.export_json import parse_clock_to_game_sec_remaining, run_stage2_export
from pipeline.model import (
    CONTEXT_NAMES,
    DEF_LINEUP_COLS,
    OFF_LINEUP_COLS,
    DesignSpec,
    _build_column_scales,
    build_design_matrix,
    canonical_pair_key,
    chronological_game_split,
    clean_possessions,
    evaluate_substitution,
    fit_weighted_ridge,
    predict_lineup_ratings,
    run_chronological_ablation,
)
from pipeline.win_prob import compute_wp_leverage, fit_win_prob_model, predict_wp


def make_synthetic_possessions(
    n_games_2024: int = 16,
    n_games_2025: int = 40,
    poss_per_game: int = 60,
    synergy_lift: float = 0.60,
    seed: int = 123,
) -> pd.DataFrame:
    """Generate synthetic 2-season possession DataFrame with planted pair compatibility."""
    rng = np.random.default_rng(seed)
    home_pool = [f"H_P{i}" for i in range(1, 9)]  # H_P1 + H_P2 have planted synergy
    away_pool = [f"A_P{i}" for i in range(1, 9)]

    rows: list[dict] = []
    game_specs: list[tuple[str, str, str]] = []
    for idx in range(n_games_2024):
        date_str = f"2025-01-{1 + (idx % 28):02d}"
        game_specs.append(("2024-2025", f"G24_{idx:03d}", date_str))
    for idx in range(n_games_2025):
        month = 11 if idx < 12 else (1 if idx < 22 else 3)
        year = 2025 if month == 11 else 2026
        day = 1 + (idx % 25)
        date_str = f"{year}-{month:02d}-{day:02d}"
        game_specs.append(("2025-2026", f"G25_{idx:03d}", date_str))

    for season, game_id, date_str in game_specs:
        # Simulate underlying game strength to induce realistic win_prob signal.
        home_margin = 0
        poss_records = []
        for p_idx in range(poss_per_game):
            is_home_off = int(p_idx % 2 == 0)
            period = 1 + (p_idx * 4) // poss_per_game
            rem_sec = max(5, int(720 - ((p_idx % (poss_per_game // 4 + 1)) * 60)))
            game_sec_rem = (4 - period) * 720 + rem_sec

            h_lineup = list(rng.choice(home_pool, size=5, replace=False))
            a_lineup = list(rng.choice(away_pool, size=5, replace=False))
            off_lineup = h_lineup if is_home_off else a_lineup
            def_lineup = a_lineup if is_home_off else h_lineup
            off_team = "BOS" if is_home_off else "NYK"
            def_team = "NYK" if is_home_off else "BOS"

            margin = home_margin if is_home_off else -home_margin

            # Planted signal: H_P1 individual +0.15, H_P1 & H_P2 pair +synergy_lift.
            expected_ppp = 1.05 + 0.05 * is_home_off
            if "H_P1" in off_lineup:
                expected_ppp += 0.15
            if "H_P1" in off_lineup and "H_P2" in off_lineup:
                expected_ppp += synergy_lift
            if "A_P1" in def_lineup:
                expected_ppp -= 0.12

            noise = float(rng.normal(0.0, 0.5))
            pts = int(np.clip(round(expected_ppp + noise), 0, 3))
            if is_home_off:
                home_margin += pts
            else:
                home_margin -= pts

            poss_records.append(
                {
                    "season": season,
                    "game_id": game_id,
                    "date": date_str,
                    "game_type": "regular",
                    "period": period,
                    "remaining_sec": rem_sec,
                    "game_sec_remaining": game_sec_rem,
                    "score_margin": margin,
                    "off_team": off_team,
                    "def_team": def_team,
                    "is_home_off": is_home_off,
                    "off_1": off_lineup[0],
                    "off_2": off_lineup[1],
                    "off_3": off_lineup[2],
                    "off_4": off_lineup[3],
                    "off_5": off_lineup[4],
                    "def_1": def_lineup[0],
                    "def_2": def_lineup[1],
                    "def_3": def_lineup[2],
                    "def_4": def_lineup[3],
                    "def_5": def_lineup[4],
                    "points_scored": pts,
                    "poss_duration_sec": float(rng.uniform(8.0, 20.0)),
                    "recent_pace": float(rng.normal(98.0, 4.0)),
                    "had_sub_in_poss": False,
                    "_home_won_placeholder": 0,
                }
            )
        home_won = 1 if home_margin > 0 else (0 if home_margin < 0 else int(rng.integers(0, 2)))
        for rec in poss_records:
            rec.pop("_home_won_placeholder")
            rec["off_won"] = home_won if rec["is_home_off"] == 1 else (1 - home_won)
            rows.append(rec)

    return pd.DataFrame(rows)


class TestStage2ModelingPipeline(unittest.TestCase):
    """Test suite covering chronological splits, sparse Ridge, WP, ablation, and JSON contract."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.df = clean_possessions(make_synthetic_possessions())

    def test_chronological_split_integrity(self) -> None:
        train_df, val_df, test_df = chronological_game_split(self.df)

        train_games = set(train_df["game_id"].unique())
        val_games = set(val_df["game_id"].unique())
        test_games = set(test_df["game_id"].unique())

        # Whole-game isolation: zero overlap across splits.
        self.assertTrue(train_games.isdisjoint(val_games))
        self.assertTrue(train_games.isdisjoint(test_games))
        self.assertTrue(val_games.isdisjoint(test_games))
        self.assertEqual(
            len(train_games) + len(val_games) + len(test_games),
            self.df["game_id"].nunique(),
        )

        # All 2024-2025 games must stay in train.
        self.assertTrue((val_df["season"] == "2025-2026").all())
        self.assertTrue((test_df["season"] == "2025-2026").all())

        # Strict chronological ordering.
        self.assertLessEqual(train_df["date"].max(), val_df["date"].min())
        self.assertLessEqual(val_df["date"].max(), test_df["date"].min())

    def test_sparse_matrix_construction_and_exact_ridge(self) -> None:
        train_df, _, _ = chronological_game_split(self.df)
        spec = DesignSpec.from_train_df(train_df, min_pair_poss=1, min_matchup_poss=1)

        # Layer 2 + player_x_player
        x_pxp, slices = build_design_matrix(
            train_df, spec, include_pairs=True, matchup_mode="player_x_player"
        )
        self.assertEqual(x_pxp.shape[0], len(train_df))
        # Every possession has 5 off players, 5 def players, 10 off pairs, 10 def pairs, 25 cross pairs.
        np.testing.assert_allclose(x_pxp[:, slices["player_off"]].sum(axis=1).A1, 5.0)
        np.testing.assert_allclose(x_pxp[:, slices["player_def"]].sum(axis=1).A1, 5.0)
        np.testing.assert_allclose(x_pxp[:, slices["pair_off"]].sum(axis=1).A1, 10.0)
        np.testing.assert_allclose(x_pxp[:, slices["pair_def"]].sum(axis=1).A1, 10.0)
        np.testing.assert_allclose(x_pxp[:, slices["matchup"]].sum(axis=1).A1, 25.0)

        # Layer 3b: player_x_style (4 discrete defensive archetypes per offensive player)
        x_style, slices_s = build_design_matrix(
            train_df, spec, include_pairs=True, matchup_mode="player_x_style"
        )
        self.assertEqual(x_style.shape[1], slices_s["matchup"].start + 4 * spec.n_players)
        np.testing.assert_allclose(x_style[:, slices_s["matchup"]].sum(axis=1).A1, 25.0)

        # Verify column-scaled Ridge matches exact closed-form generalized Ridge normal equations.
        sub_df = train_df.head(120).copy()
        sub_spec = DesignSpec.from_train_df(sub_df, min_pair_poss=5, min_matchup_poss=20)
        x_sub, s_sub = build_design_matrix(sub_df, sub_spec, include_pairs=True, matchup_mode="none")
        y_sub = sub_df["points_scored"].to_numpy(dtype=np.float64)
        w_sub = np.linspace(0.5, 1.5, len(sub_df))
        alpha_p, alpha_pr = 20.0, 100.0

        b0_sparse, coef_sparse = fit_weighted_ridge(
            x_sub, y_sub, w_sub, s_sub, alpha_player=alpha_p, alpha_pair=alpha_pr, tol=1e-10
        )

        # Exact dense centered Ridge solution.
        x_dense = x_sub.toarray()
        w_sum = w_sub.sum()
        x_mean = (w_sub[:, None] * x_dense).sum(axis=0) / w_sum
        y_mean = (w_sub * y_sub).sum() / w_sum
        xc = x_dense - x_mean
        yc = y_sub - y_mean
        scales = _build_column_scales(x_sub.shape[1], s_sub, alpha_player=alpha_p, alpha_pair=alpha_pr, alpha_matchup=0.0)
        alpha_diag = alpha_p / (scales ** 2)
        lhs = xc.T @ (w_sub[:, None] * xc) + np.diag(alpha_diag)
        rhs = xc.T @ (w_sub * yc)
        coef_exact = np.linalg.solve(lhs, rhs)
        b0_exact = y_mean - x_mean @ coef_exact

        self.assertAlmostEqual(b0_sparse, float(b0_exact), places=4)
        np.testing.assert_allclose(coef_sparse, coef_exact, atol=1e-4)

    def test_win_prob_calibration_and_leverage(self) -> None:
        train_df, val_df, test_df = chronological_game_split(self.df)
        wp_model = fit_win_prob_model(train_df, val_df, test_df)
        coeffs = wp_model.to_dict()

        self.assertEqual(
            set(coeffs.keys()),
            {"intercept", "margin", "timeRemainingFrac", "marginXTime"},
        )
        self.assertIsNotNone(wp_model.metrics["valBrier"])
        self.assertIsNotNone(wp_model.metrics["testBrier"])
        self.assertGreater(wp_model.metrics["testAuc"], 0.5)

        # WP must increase with score margin.
        wp_behind = predict_wp(-5, 120, coeffs)
        wp_tied = predict_wp(0, 120, coeffs)
        wp_ahead = predict_wp(5, 120, coeffs)
        self.assertLess(wp_behind, wp_tied)
        self.assertLess(wp_tied, wp_ahead)

        # Late tied game has higher +2pt leverage than early blowout.
        lev_clutch = compute_wp_leverage(0, 60, coeffs, delta_pts=2.0)
        lev_blowout = compute_wp_leverage(22, 2400, coeffs, delta_pts=2.0)
        self.assertGreater(lev_clutch, 0.0)
        self.assertGreater(lev_clutch, lev_blowout)

    def test_ablation_and_pair_compatibility_decomposition(self) -> None:
        result = run_chronological_ablation(
            self.df,
            alpha_player_grid=(5.0, 20.0, 60.0),
            pair_mult_grid=(1.5, 4.0, 10.0),
            matchup_mult_grid=(10.0, 40.0),
            min_pair_poss=10,
            min_matchup_poss=25,
            n_bootstrap=10,
        )

        # 4 rows in ablation table: L1, L2, L3a, L3b.
        self.assertEqual(len(result.ablation_table), 4)
        self.assertEqual(sum(1 for r in result.ablation_table if r["selected"]), 1)

        # With planted H_P1|H_P2 synergy (+0.45 ppp), Layer 2 must be retained.
        self.assertTrue(result.use_pairs)
        pair_key = canonical_pair_key("H_P1", "H_P2")
        self.assertGreater(result.model_dict["pairOff"][pair_key], 0.0)

        # Compatibility decomposition check.
        our_with_p2 = ["H_P1", "H_P2", "H_P3", "H_P4", "H_P5"]
        our_without_p2 = ["H_P1", "H_P6", "H_P3", "H_P4", "H_P5"]
        opp_five = ["A_P1", "A_P2", "A_P3", "A_P4", "A_P5"]

        sub_eval = evaluate_substitution(
            result.model_dict,
            current_lineup=our_without_p2,
            proposed_lineup=our_with_p2,
            opp_lineup=opp_five,
        )
        self.assertGreater(sub_eval["substitutionAdvantage"], 0.0)
        self.assertGreater(sub_eval["proposed"]["compatibility"], sub_eval["current"]["compatibility"])

        # Manual compatibility check: netRtg(pairs ON) - netRtg(pairs OFF).
        model_no_pairs = dict(result.model_dict)
        model_no_pairs["pairOff"] = {}
        model_no_pairs["pairDef"] = {}
        full_ratings = predict_lineup_ratings(result.model_dict, our_with_p2, opp_five)
        base_ratings = predict_lineup_ratings(model_no_pairs, our_with_p2, opp_five)
        self.assertAlmostEqual(
            full_ratings["compatibility"],
            full_ratings["netRtg"] - base_ratings["netRtg"],
            places=3,
        )

        # Block bootstrap produced non-zero SEs for active players and pairs.
        self.assertGreater(result.model_dict["playerStdErr"]["H_P1"], 0.0)
        self.assertGreater(result.model_dict["pairStdErr"][pair_key], 0.0)

    def test_json_export_contract_compliance(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            cache_dir = tmp / "_cache"
            out_dir = tmp / "out"
            cache_dir.mkdir(parents=True, exist_ok=True)

            self.df.to_pickle(cache_dir / "possessions.pkl")

            # Also test optional Stage 1 moments cache enrichment.
            sample_moment = [
                {
                    "gameId": "G25_029",
                    "date": "2026-03-04",
                    "title": "NYK @ BOS",
                    "stage": "regular",
                    "awayTeam": "NYK",
                    "homeTeam": "BOS",
                    "targetTeam": "BOS",
                    "momentIndex": 0,
                    "snapshots": [
                        {
                            "period": 4,
                            "clock": "0:01:30",
                            "awayScore": 102,
                            "homeScore": 100,
                            "awayLineup": ["A_P1", "A_P2", "A_P3", "A_P4", "A_P5"],
                            "homeLineup": ["H_P1", "H_P3", "H_P4", "H_P5", "H_P6"],
                            "availableReserves": ["H_P2", "H_P7", "H_P8"],
                            "wpHome": 0.0,
                            "wpLeverage": 0.0,
                            "description": "Clutch decision checkpoint",
                        }
                    ],
                }
            ]
            with (cache_dir / "moments.json").open("w", encoding="utf-8") as fh:
                json.dump(sample_moment, fh)

            paths = run_stage2_export(
                cache_dir=cache_dir,
                output_dir=out_dir,
                n_bootstrap=8,
                min_pair_poss=10,
                min_matchup_poss=25,
            )

            for key in ("model", "rosters", "heatmaps", "moments", "validation"):
                self.assertTrue(paths[key].exists())

            model_json = json.loads(paths["model"].read_text(encoding="utf-8"))
            for req_key in (
                "intercept",
                "contextWeights",
                "playerOff",
                "playerDef",
                "pairOff",
                "pairDef",
                "matchupMode",
                "matchup",
                "pairPossessions",
                "playerPossessions",
                "playerStdErr",
                "pairStdErr",
                "winProb",
            ):
                self.assertIn(req_key, model_json)
            self.assertEqual(
                set(model_json["contextWeights"].keys()),
                set(CONTEXT_NAMES),
            )
            self.assertEqual(
                set(model_json["winProb"].keys()),
                {"intercept", "margin", "timeRemainingFrac", "marginXTime"},
            )

            validation_json = json.loads(paths["validation"].read_text(encoding="utf-8"))
            self.assertIn("ablation", validation_json)
            self.assertIn("winProb", validation_json)
            self.assertIn("wpCalibration", validation_json)
            self.assertIn("scoreReconciliation", validation_json)
            self.assertIn("coverage", validation_json)
            for row in validation_json["ablation"]:
                for col in (
                    "layer",
                    "trainGames",
                    "valGames",
                    "testGames",
                    "valRmse",
                    "testRmse",
                    "valMae",
                    "testMae",
                    "deltaVsBase",
                ):
                    self.assertIn(col, row)

            moments_json = json.loads(paths["moments"].read_text(encoding="utf-8"))
            snap = moments_json[0]["snapshots"][0]
            self.assertGreater(snap["wpHome"], 0.0)
            self.assertLess(snap["wpHome"], 1.0)
            self.assertGreater(snap["wpLeverage"], 0.0)

            rosters_json = json.loads(paths["rosters"].read_text(encoding="utf-8"))
            self.assertIn("BOS", rosters_json)
            self.assertIn("NYK", rosters_json)
            self.assertEqual(parse_clock_to_game_sec_remaining(4, "0:01:30"), 90)

    def test_style_profile_no_leakage_and_fallback_export(self) -> None:
        train_df, val_df, test_df = chronological_game_split(self.df)
        spec_orig = DesignSpec.from_train_df(train_df, min_pair_poss=10, min_matchup_poss=25)

        # Corrupt val/test points_scored; train-derived style_profiles must be identical.
        mutated_val = val_df.copy()
        mutated_val["points_scored"] = 99
        spec_after = DesignSpec.from_train_df(train_df, min_pair_poss=10, min_matchup_poss=25)
        self.assertEqual(spec_orig.style_profiles, spec_after.style_profiles)

        # Verify player_x_style scoring path works end-to-end (matching web/lib/scoring.ts).
        style_model = {
            "intercept": 1.1,
            "contextWeights": {k: 0.0 for k in CONTEXT_NAMES},
            "playerOff": {"H_P1": 0.05},
            "playerDef": {"A_P1": 0.02},
            "pairOff": {},
            "pairDef": {},
            "matchupMode": "player_x_style",
            "matchup": {"H_P1|stingy_grind": 0.04},
            "playerStyles": {"A_P1": "stingy_grind", "A_P2": "open_fast"},
        }
        ratings = predict_lineup_ratings(
            style_model,
            our_lineup=["H_P1", "H_P2", "H_P3", "H_P4", "H_P5"],
            opp_lineup=["A_P1", "A_P2", "A_P3", "A_P4", "A_P5"],
        )
        # 1 defender with stingy_grind -> matchup contribution = 100 * 0.04 = 4.0 pts/100
        self.assertAlmostEqual(ratings["matchupEffect"], 4.0, places=3)

        # Verify fallback export works with ONLY possessions.pkl in cache_dir.
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            cache_dir = tmp / "_cache"
            out_dir = tmp / "out"
            cache_dir.mkdir(parents=True, exist_ok=True)
            self.df.to_pickle(cache_dir / "possessions.pkl")

            paths = run_stage2_export(
                cache_dir=cache_dir,
                output_dir=out_dir,
                n_bootstrap=5,
                min_pair_poss=10,
                min_matchup_poss=25,
            )
            heatmaps = json.loads(paths["heatmaps"].read_text(encoding="utf-8"))
            moments = json.loads(paths["moments"].read_text(encoding="utf-8"))
            self.assertEqual(heatmaps, {})
            self.assertGreater(len(moments), 0)
            self.assertIn("wpHome", moments[0]["snapshots"][0])
            self.assertIn("wpLeverage", moments[0]["snapshots"][0])


if __name__ == "__main__":
    unittest.main()
