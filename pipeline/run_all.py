"""End-to-end pipeline entrypoint for Stage 1 (if present) and Stage 2 modeling/export."""

from __future__ import annotations

import argparse
import importlib
import json
from pathlib import Path

from pipeline.export_json import refresh_moments_json, run_stage2_export

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CACHE_DIR = REPO_ROOT / "pipeline" / "_cache"
DEFAULT_OUTPUT_DIR = REPO_ROOT / "web" / "public" / "data"


def _maybe_run_stage1(cache_dir: Path, force_stage1: bool) -> None:
    """Invoke Stage 1 cache builders if any Stage 1 cache is missing or force_stage1 is set."""
    poss_path = cache_dir / "possessions.pkl"
    rosters_path = cache_dir / "rosters_2025_2026.json"
    heatmaps_path = cache_dir / "heatmaps_2025_2026.json"
    moments_path = cache_dir / "moments_2025_2026.json"

    if (
        not force_stage1
        and poss_path.exists()
        and rosters_path.exists()
        and heatmaps_path.exists()
        and moments_path.exists()
    ):
        print(f"[Stage 1] Found all Stage 1 caches in {cache_dir}; skipping ingestion.")
        return

    if force_stage1 or not poss_path.exists():
        for module_name, fn_name in (
            ("pipeline.possessions", "run_possessions_pipeline"),
            ("pipeline.ingest", "build_stage1_cache"),
            ("pipeline.ingest", "run_stage1"),
            ("pipeline.build_cache", "main"),
        ):
            try:
                mod = importlib.import_module(module_name)
            except ImportError:
                continue
            fn = getattr(mod, fn_name, None)
            if callable(fn):
                print(f"[Stage 1] Running {module_name}.{fn_name}(cache_dir={cache_dir})...")
                res = fn(cache_dir=cache_dir)
                if (
                    isinstance(res, tuple)
                    and len(res) == 2
                    and hasattr(res[1], "exact_score_reconciled_games")
                    and not (cache_dir / "reconciliation.json").exists()
                ):
                    rep = res[1]
                    recon = {
                        "status": "verified",
                        "gamesChecked": int(rep.total_games),
                        "exactScoreMatches": int(rep.exact_score_reconciled_games),
                        "matchRate": round(float(rep.score_reconciliation_rate), 6),
                        "maxPointDiscrepancy": int(rep.max_point_discrepancy),
                        "invalidLineupPossessions": int(rep.invalid_lineup_possessions),
                        "techOnlyPossessions": int(rep.tech_only_possessions),
                        "hadSubPossessions": int(rep.had_sub_possessions),
                    }
                    cache_dir.mkdir(parents=True, exist_ok=True)
                    with (cache_dir / "reconciliation.json").open("w", encoding="utf-8") as fh:
                        json.dump(recon, fh, indent=2)
                break

    if force_stage1 or not rosters_path.exists() or not heatmaps_path.exists():
        from pipeline.heatmaps import run_heatmaps_pipeline

        print(f"[Stage 1] Running pipeline.heatmaps.run_heatmaps_pipeline(cache_dir={cache_dir})...")
        run_heatmaps_pipeline(cache_dir=cache_dir)

    if force_stage1 or not moments_path.exists():
        from pipeline.moments import run_moments_pipeline

        print(f"[Stage 1] Running pipeline.moments.run_moments_pipeline(cache_dir={cache_dir})...")
        run_moments_pipeline(cache_dir=cache_dir)

    if not poss_path.exists():
        raise FileNotFoundError(
            f"Missing {poss_path} and no Stage 1 entrypoint module found in pipeline/."
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Sixth Man Advantage modeling & export pipeline.")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--n-bootstrap", type=int, default=30)
    parser.add_argument("--min-pair-poss", type=int, default=20)
    parser.add_argument("--min-matchup-poss", type=int, default=50)
    parser.add_argument("--half-life-days", type=float, default=210.0)
    parser.add_argument("--force-stage1", action="store_true")
    parser.add_argument("--moments-only", action="store_true")
    args = parser.parse_args()

    if args.moments_only:
        moments_path = refresh_moments_json(args.cache_dir, args.output_dir)
        size_kb = moments_path.stat().st_size / 1024.0
        print(f"[Export] moments refreshed: {moments_path} ({size_kb:.1f} KB)")
        return

    _maybe_run_stage1(args.cache_dir, force_stage1=args.force_stage1)

    print("[Stage 2] Fitting Win-Probability model, running 3-layer chronological ablation, and exporting JSONs...")
    paths = run_stage2_export(
        cache_dir=args.cache_dir,
        output_dir=args.output_dir,
        n_bootstrap=args.n_bootstrap,
        min_pair_poss=args.min_pair_poss,
        min_matchup_poss=args.min_matchup_poss,
        half_life_days=args.half_life_days,
    )

    with paths["validation"].open("r", encoding="utf-8") as fh:
        val = json.load(fh)

    print("[Stage 2] Ablation Summary:")
    for row in val["ablation"]:
        mark = " <-- SELECTED" if row.get("selected") else ""
        print(
            f"  {row['layer']}: valRMSE={row['valRmse']:.6f}, testRMSE={row['testRmse']:.6f}, "
            f"valMAE={row['valMae']:.6f}, testMAE={row['testMae']:.6f}, "
            f"deltaVsBase={row['deltaVsBase']:+.6f}, retained={row['retained']}{mark}"
        )
    wp = val["winProb"]
    print(
        f"[Stage 2] Win-Prob Calibration: valBrier={wp['valBrier']}, testBrier={wp['testBrier']}, "
        f"valAUC={wp['valAuc']}, testAUC={wp['testAuc']}"
    )
    for name, path in paths.items():
        size_kb = path.stat().st_size / 1024.0
        print(f"[Export] {name}: {path} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
