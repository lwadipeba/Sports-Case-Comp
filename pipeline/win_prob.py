"""Chronological Win-Probability model for contextual stakes (WP & WP Leverage).

Fits a compact logistic regression on earlier games using pre-possession
score margin, regulation time remaining fraction, and their interaction:

    logit(WP) = intercept + margin * m + timeRemainingFrac * t + marginXTime * (m * t)

Win-Probability Leverage measures sensitivity to a +2 point swing at the
current game state and is kept strictly separate from Substitution Advantage
(points per 100 possessions).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Sequence

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score

REGULATION_GAME_SECONDS = 2880.0


@dataclass
class WinProbModel:
    """Fitted logistic Win-Probability model and held-out calibration metrics."""

    intercept: float
    margin: float
    time_remaining_frac: float
    margin_x_time: float
    c_param: float
    metrics: dict[str, Any]

    def to_dict(self) -> dict[str, float]:
        """Serialize compact coefficients matching DATA_CONTRACT.md."""
        return {
            "intercept": round(float(self.intercept), 6),
            "margin": round(float(self.margin), 6),
            "timeRemainingFrac": round(float(self.time_remaining_frac), 6),
            "marginXTime": round(float(self.margin_x_time), 6),
        }


def build_wp_features(
    score_margin: np.ndarray | Sequence[float],
    game_sec_remaining: np.ndarray | Sequence[float],
) -> np.ndarray:
    """Build [margin, timeRemainingFrac, margin * timeRemainingFrac] design array."""
    margin_arr = np.asarray(score_margin, dtype=np.float64)
    sec_arr = np.asarray(game_sec_remaining, dtype=np.float64)
    time_frac = np.clip(sec_arr / REGULATION_GAME_SECONDS, 0.0, 1.0)
    return np.column_stack([margin_arr, time_frac, margin_arr * time_frac])


def predict_wp(
    score_margin: float | np.ndarray | Sequence[float],
    game_sec_remaining: float | np.ndarray | Sequence[float],
    wp_coeffs: dict[str, float],
) -> np.ndarray | float:
    """Predict calibrated Win Probability from serialized winProb coefficients."""
    is_scalar = np.ndim(score_margin) == 0 and np.ndim(game_sec_remaining) == 0
    feats = build_wp_features(np.atleast_1d(score_margin), np.atleast_1d(game_sec_remaining))
    logit = (
        float(wp_coeffs["intercept"])
        + float(wp_coeffs["margin"]) * feats[:, 0]
        + float(wp_coeffs["timeRemainingFrac"]) * feats[:, 1]
        + float(wp_coeffs["marginXTime"]) * feats[:, 2]
    )
    logit = np.clip(logit, -30.0, 30.0)
    probs = 1.0 / (1.0 + np.exp(-logit))
    return float(probs[0]) if is_scalar else probs


def compute_wp_leverage(
    score_margin: float | np.ndarray | Sequence[float],
    game_sec_remaining: float | np.ndarray | Sequence[float],
    wp_coeffs: dict[str, float],
    delta_pts: float = 2.0,
) -> np.ndarray | float:
    """Compute change in Win Probability for a +delta_pts (default +2) scoring swing."""
    wp_now = predict_wp(score_margin, game_sec_remaining, wp_coeffs)
    margin_plus = np.asarray(score_margin, dtype=np.float64) + delta_pts
    if np.ndim(score_margin) == 0 and np.ndim(game_sec_remaining) == 0:
        wp_plus = predict_wp(float(margin_plus), float(game_sec_remaining), wp_coeffs)
        return float(wp_plus - wp_now)
    wp_plus = predict_wp(margin_plus, game_sec_remaining, wp_coeffs)
    return np.asarray(wp_plus) - np.asarray(wp_now)


def _safe_classification_metrics(y_true: np.ndarray, y_prob: np.ndarray) -> dict[str, float | None]:
    """Compute Brier score, ROC AUC, and log loss with single-class guards."""
    if len(y_true) == 0:
        return {"brier": None, "auc": None, "logLoss": None}
    brier = float(brier_score_loss(y_true, y_prob))
    unique_classes = np.unique(y_true)
    if len(unique_classes) < 2:
        auc = None
        ll = None
    else:
        auc = float(roc_auc_score(y_true, y_prob))
        ll = float(log_loss(y_true, y_prob, labels=[0, 1]))
    return {
        "brier": round(brier, 6),
        "auc": round(auc, 6) if auc is not None else None,
        "logLoss": round(ll, 6) if ll is not None else None,
    }


def _compute_calibration_bins(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    n_bins: int = 10,
) -> list[dict[str, Any]]:
    """Compute reliability diagram bins for WP calibration validation."""
    if len(y_true) == 0:
        return []
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    bins: list[dict[str, Any]] = []
    for idx in range(n_bins):
        lo, hi = float(edges[idx]), float(edges[idx + 1])
        if idx == n_bins - 1:
            mask = (y_prob >= lo) & (y_prob <= hi)
        else:
            mask = (y_prob >= lo) & (y_prob < hi)
        count = int(mask.sum())
        if count == 0:
            continue
        bins.append(
            {
                "binMin": round(lo, 2),
                "binMax": round(hi, 2),
                "meanPred": round(float(y_prob[mask].mean()), 6),
                "empiricalRate": round(float(y_true[mask].mean()), 6),
                "count": count,
            }
        )
    return bins


def _is_monotone_margin(coef: np.ndarray) -> bool:
    """Verify WP increases with score margin at both t=0 and t=1."""
    slope_t0 = float(coef[0])
    slope_t1 = float(coef[0] + coef[2])
    return slope_t0 > 0.0 and slope_t1 > 0.0


def fit_win_prob_model(
    train_df: pd.DataFrame,
    val_df: pd.DataFrame,
    test_df: pd.DataFrame,
    c_grid: Sequence[float] = (0.01, 0.05, 0.25, 1.0, 5.0),
) -> WinProbModel:
    """Fit Win-Probability logistic regression chronologically on train games.

    Tunes L2 penalty C on chronological val games by Brier score, evaluates on
    held-out val and test games, and enforces positive margin sensitivity across
    all game-time fractions.
    """
    required = {"score_margin", "game_sec_remaining", "off_won", "game_id"}
    missing = required - set(train_df.columns)
    if missing:
        raise ValueError(f"Missing required columns for WP model: {sorted(missing)}")

    x_train = build_wp_features(train_df["score_margin"].to_numpy(), train_df["game_sec_remaining"].to_numpy())
    y_train = train_df["off_won"].to_numpy(dtype=np.int64)
    if not np.all(np.isfinite(x_train)):
        raise ValueError("Non-finite values in Win-Probability training features.")

    has_val = len(val_df) > 0
    has_test = len(test_df) > 0
    x_val = build_wp_features(val_df["score_margin"].to_numpy(), val_df["game_sec_remaining"].to_numpy()) if has_val else x_train
    y_val = val_df["off_won"].to_numpy(dtype=np.int64) if has_val else y_train

    best_clf: LogisticRegression | None = None
    best_brier = float("inf")
    best_c = float(c_grid[0])

    for c_val in c_grid:
        clf = LogisticRegression(C=float(c_val), solver="lbfgs", max_iter=1000)
        # Apple Silicon Accelerate BLAS raises spurious matmul FPU flags on small dense arrays.
        with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
            clf.fit(x_train, y_train)
            val_probs = clf.predict_proba(x_val)[:, 1]
        val_brier = float(brier_score_loss(y_val, val_probs))
        monotone = _is_monotone_margin(clf.coef_[0])
        if best_clf is None or (monotone and val_brier < best_brier) or (not _is_monotone_margin(best_clf.coef_[0]) and monotone):
            best_clf = clf
            best_brier = val_brier
            best_c = float(c_val)

    assert best_clf is not None
    coef = best_clf.coef_[0]
    intercept = float(best_clf.intercept_[0])

    wp_coeffs = {
        "intercept": intercept,
        "margin": float(coef[0]),
        "timeRemainingFrac": float(coef[1]),
        "marginXTime": float(coef[2]),
    }

    val_probs = predict_wp(val_df["score_margin"].to_numpy(), val_df["game_sec_remaining"].to_numpy(), wp_coeffs) if has_val else np.array([])
    test_probs = predict_wp(test_df["score_margin"].to_numpy(), test_df["game_sec_remaining"].to_numpy(), wp_coeffs) if has_test else np.array([])

    val_metrics = _safe_classification_metrics(
        val_df["off_won"].to_numpy(dtype=np.int64) if has_val else np.array([], dtype=np.int64),
        np.asarray(val_probs),
    )
    test_metrics = _safe_classification_metrics(
        test_df["off_won"].to_numpy(dtype=np.int64) if has_test else np.array([], dtype=np.int64),
        np.asarray(test_probs),
    )

    calib_y = test_df["off_won"].to_numpy(dtype=np.int64) if has_test else y_val
    calib_p = np.asarray(test_probs) if has_test else np.asarray(val_probs)

    metrics = {
        "trainGames": int(train_df["game_id"].nunique()),
        "valGames": int(val_df["game_id"].nunique()) if has_val else 0,
        "testGames": int(test_df["game_id"].nunique()) if has_test else 0,
        "bestC": best_c,
        "valBrier": val_metrics["brier"],
        "testBrier": test_metrics["brier"],
        "valAuc": val_metrics["auc"],
        "testAuc": test_metrics["auc"],
        "valLogLoss": val_metrics["logLoss"],
        "testLogLoss": test_metrics["logLoss"],
        "calibrationBins": _compute_calibration_bins(calib_y, calib_p, n_bins=10),
    }

    return WinProbModel(
        intercept=intercept,
        margin=float(coef[0]),
        time_remaining_frac=float(coef[1]),
        margin_x_time=float(coef[2]),
        c_param=best_c,
        metrics=metrics,
    )
