"""Chronological whole-game Ridge regression ablation and block-bootstrap model.

Implements the 3-layer incremental ablation defined in ADR-0003 and FRAMEWORK.md:
  Layer 1: Individual Offensive/Defensive Player Effects + Game Context
  Layer 2: + Offensive & Defensive Teammate Pairs (Compatibility)
  Layer 3: + Regularized Matchup Interactions (benchmarks player x player vs
           player x opponent-lineup-style, retaining only what improves held-out error)

All splits are strictly whole-game chronological (never random play-level splits),
and uncertainty intervals are estimated via whole-game block bootstrap resampling.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Sequence

import numpy as np
import pandas as pd
from scipy import sparse
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error

CONTEXT_SCALERS: dict[str, float] = {
    "scoreMarginDivisor": 15.0,
    "recentPaceMean": 98.0,
    "recentPaceStd": 10.0,
    "latePeriodThreshold": 4,
}

CONTEXT_NAMES: tuple[str, ...] = (
    "isHome",
    "scoreMarginScaled",
    "periodLate",
    "recentPaceScaled",
)

STYLE_LABELS: tuple[str, ...] = ("stingy_grind", "stingy_fast", "open_grind", "open_fast")

OFF_LINEUP_COLS: list[str] = ["off_1", "off_2", "off_3", "off_4", "off_5"]
DEF_LINEUP_COLS: list[str] = ["def_1", "def_2", "def_3", "def_4", "def_5"]
PAIR_INDEX_COMBOS: tuple[tuple[int, int], ...] = (
    (0, 1),
    (0, 2),
    (0, 3),
    (0, 4),
    (1, 2),
    (1, 3),
    (1, 4),
    (2, 3),
    (2, 4),
    (3, 4),
)

REQUIRED_POSSESSION_COLS: set[str] = {
    "season",
    "game_id",
    "date",
    "period",
    "remaining_sec",
    "game_sec_remaining",
    "score_margin",
    "off_team",
    "def_team",
    "is_home_off",
    "points_scored",
    "recent_pace",
    "off_won",
    *OFF_LINEUP_COLS,
    *DEF_LINEUP_COLS,
}


def canonical_pair_key(player_a: str, player_b: str) -> str:
    """Return alphabetically sorted '|'-joined teammate pair key."""
    return f"{player_a}|{player_b}" if player_a <= player_b else f"{player_b}|{player_a}"


def clean_possessions(df: pd.DataFrame) -> pd.DataFrame:
    """Validate required columns and drop rows with incomplete or invalid 5-man lineups."""
    missing = REQUIRED_POSSESSION_COLS - set(df.columns)
    if missing:
        raise ValueError(f"possessions DataFrame missing required columns: {sorted(missing)}")

    work = df.copy()
    lineup_cols = OFF_LINEUP_COLS + DEF_LINEUP_COLS
    valid_mask = work["points_scored"].notna() & work["game_id"].notna() & work["date"].notna()
    if "lineup_valid" in work.columns:
        valid_mask &= work["lineup_valid"].astype(bool)
    if "is_tech_only" in work.columns:
        valid_mask &= ~work["is_tech_only"].astype(bool)
    for col in lineup_cols:
        valid_mask &= work[col].notna() & (work[col].astype(str).str.strip() != "")

    work = work.loc[valid_mask].copy()
    for col in lineup_cols:
        work[col] = work[col].astype(str).str.strip()

    # Verify 5 distinct players per side (row-wise fast array check).
    off_vals = work[OFF_LINEUP_COLS].to_numpy()
    def_vals = work[DEF_LINEUP_COLS].to_numpy()
    distinct_ok = np.array(
        [len(set(off_vals[i])) == 5 and len(set(def_vals[i])) == 5 for i in range(len(work))],
        dtype=bool,
    )
    return work.loc[distinct_ok].reset_index(drop=True)


def _cut_at_date_boundary(dates_sorted: np.ndarray, target_idx: int, min_idx: int, max_idx: int) -> int:
    """Nudge a split index to the nearest date boundary so same-day games stay together."""
    if target_idx <= min_idx:
        return min_idx
    if target_idx >= max_idx:
        return max_idx
    if dates_sorted[target_idx - 1] != dates_sorted[target_idx]:
        return target_idx

    # Search forward and backward for the closest date transition.
    fwd = target_idx
    while fwd < max_idx and dates_sorted[fwd - 1] == dates_sorted[fwd]:
        fwd += 1
    bwd = target_idx
    while bwd > min_idx and dates_sorted[bwd - 1] == dates_sorted[bwd]:
        bwd -= 1

    fwd_valid = fwd < max_idx and dates_sorted[fwd - 1] != dates_sorted[fwd]
    bwd_valid = bwd > min_idx and dates_sorted[bwd - 1] != dates_sorted[bwd]
    if fwd_valid and bwd_valid:
        return fwd if (fwd - target_idx) <= (target_idx - bwd) else bwd
    if fwd_valid:
        return fwd
    if bwd_valid:
        return bwd
    return target_idx


def chronological_game_split(
    df: pd.DataFrame,
    train_2025_frac: float = 0.60,
    val_2025_frac: float = 0.20,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Split possessions strictly by whole games in chronological order.

    When both '2024-2025' and '2025-2026' are present with >= 10 games in '2025-2026',
    all '2024-2025' games plus early '2025-2026' games form the training set, mid
    '2025-2026' games form validation, and late '2025-2026' games form the test set.
    Otherwise, all sorted games are split 60% / 20% / 20% chronologically.
    """
    games = (
        df.groupby("game_id", as_index=False)
        .agg(date=("date", "min"), season=("season", "first"))
        .sort_values(["date", "season", "game_id"])
        .reset_index(drop=True)
    )
    if len(games) < 3:
        raise ValueError(f"Need at least 3 distinct games for train/val/test split; got {len(games)}.")

    has_two_seasons = (
        set(games["season"].unique()) >= {"2024-2025", "2025-2026"}
        and int((games["season"] == "2025-2026").sum()) >= 10
    )

    if has_two_seasons:
        g24 = games[games["season"] == "2024-2025"]
        g25 = games[games["season"] == "2025-2026"].reset_index(drop=True)
        n25 = len(g25)
        dates25 = g25["date"].to_numpy()
        cut1 = _cut_at_date_boundary(dates25, max(1, int(round(n25 * train_2025_frac))), 1, n25 - 2)
        cut2 = _cut_at_date_boundary(
            dates25,
            max(cut1 + 1, int(round(n25 * (train_2025_frac + val_2025_frac)))),
            cut1 + 1,
            n25 - 1,
        )
        train_ids = set(g24["game_id"]).union(set(g25.iloc[:cut1]["game_id"]))
        val_ids = set(g25.iloc[cut1:cut2]["game_id"])
        test_ids = set(g25.iloc[cut2:]["game_id"])
    else:
        n_games = len(games)
        dates_all = games["date"].to_numpy()
        cut1 = _cut_at_date_boundary(dates_all, max(1, int(round(n_games * train_2025_frac))), 1, n_games - 2)
        cut2 = _cut_at_date_boundary(
            dates_all,
            max(cut1 + 1, int(round(n_games * (train_2025_frac + val_2025_frac)))),
            cut1 + 1,
            n_games - 1,
        )
        train_ids = set(games.iloc[:cut1]["game_id"])
        val_ids = set(games.iloc[cut1:cut2]["game_id"])
        test_ids = set(games.iloc[cut2:]["game_id"])

    train_df = df[df["game_id"].isin(train_ids)].reset_index(drop=True)
    val_df = df[df["game_id"].isin(val_ids)].reset_index(drop=True)
    test_df = df[df["game_id"].isin(test_ids)].reset_index(drop=True)
    return train_df, val_df, test_df


def compute_recency_weights(df: pd.DataFrame, half_life_days: float = 210.0) -> np.ndarray:
    """Compute normalized exponential recency weights decaying with days before max date."""
    if len(df) == 0:
        return np.array([], dtype=np.float64)
    dates = pd.to_datetime(df["date"])
    max_date = dates.max()
    days_ago = (max_date - dates).dt.days.clip(lower=0).to_numpy(dtype=np.float64)
    if half_life_days <= 0:
        weights = np.ones(len(df), dtype=np.float64)
    else:
        weights = np.exp(-np.log(2.0) * days_ago / float(half_life_days))
    mean_w = float(weights.mean())
    return weights / mean_w if mean_w > 0 else np.ones(len(df), dtype=np.float64)


def compute_player_style_profiles(
    train_df: pd.DataFrame,
    prior_poss: float = 250.0,
) -> dict[str, str]:
    """Assign discrete defensive style archetypes strictly from training possessions.

    Uses Empirical-Bayes-shrunk defensive points allowed per possession and pace
    across training possessions only, split at training medians into 4 archetypes:
    {'stingy_grind', 'stingy_fast', 'open_grind', 'open_fast'}.
    """
    pts = train_df["points_scored"].to_numpy(dtype=np.float64)
    pace = train_df["recent_pace"].fillna(CONTEXT_SCALERS["recentPaceMean"]).to_numpy(dtype=np.float64)

    league_ppp = float(pts.mean()) if len(pts) else 1.1
    league_pace = float(pace.mean()) if len(pace) else CONTEXT_SCALERS["recentPaceMean"]

    def_counts: dict[str, list[float]] = {}
    def_mat = train_df[DEF_LINEUP_COLS].to_numpy()
    for i in range(len(train_df)):
        p_i = pts[i]
        r_i = pace[i]
        for j in range(5):
            player = def_mat[i, j]
            acc = def_counts.get(player)
            if acc is None:
                def_counts[player] = [1.0, p_i, r_i]
            else:
                acc[0] += 1.0
                acc[1] += p_i
                acc[2] += r_i

    if not def_counts:
        return {}

    players = sorted(def_counts.keys())
    raw_ppp = np.empty(len(players), dtype=np.float64)
    raw_pace = np.empty(len(players), dtype=np.float64)

    for idx, player in enumerate(players):
        n, sum_p, sum_r = def_counts[player]
        denom = n + prior_poss
        raw_ppp[idx] = (sum_p + prior_poss * league_ppp) / denom
        raw_pace[idx] = (sum_r + prior_poss * league_pace) / denom

    med_ppp = float(np.median(raw_ppp))
    med_pace = float(np.median(raw_pace))

    styles: dict[str, str] = {}
    for idx, player in enumerate(players):
        stingy = raw_ppp[idx] <= med_ppp
        fast = raw_pace[idx] > med_pace
        if stingy and not fast:
            styles[player] = "stingy_grind"
        elif stingy and fast:
            styles[player] = "stingy_fast"
        elif not stingy and not fast:
            styles[player] = "open_grind"
        else:
            styles[player] = "open_fast"
    return styles


def compute_possession_counts(df: pd.DataFrame) -> tuple[dict[str, int], dict[str, int]]:
    """Count total offensive + defensive supporting possessions per player and per pair."""
    player_counts: dict[str, int] = {}
    pair_counts: dict[str, int] = {}

    for cols in (OFF_LINEUP_COLS, DEF_LINEUP_COLS):
        mat = df[cols].to_numpy()
        for i in range(len(df)):
            row = sorted((mat[i, 0], mat[i, 1], mat[i, 2], mat[i, 3], mat[i, 4]))
            for p in row:
                player_counts[p] = player_counts.get(p, 0) + 1
            for a_idx, b_idx in PAIR_INDEX_COMBOS:
                key = f"{row[a_idx]}|{row[b_idx]}"
                pair_counts[key] = pair_counts.get(key, 0) + 1

    return player_counts, pair_counts


@dataclass
class DesignSpec:
    """Vocabulary and column layout for sparse possession design matrices."""

    players: list[str]
    player_to_idx: dict[str, int]
    pairs: list[str]
    pair_keys_int: np.ndarray
    pair_col_lookup: np.ndarray
    matchups_pxp: list[str]
    matchup_keys_int: np.ndarray
    matchup_col_lookup: np.ndarray
    style_profiles: dict[str, str]
    style_idx_array: np.ndarray
    n_players: int
    n_pairs: int
    n_matchups_pxp: int

    @classmethod
    def from_train_df(
        cls,
        train_df: pd.DataFrame,
        min_pair_poss: int = 20,
        min_matchup_poss: int = 50,
    ) -> "DesignSpec":
        """Build player, pair, and matchup vocabularies strictly from training data."""
        player_set: set[str] = set()
        for col in OFF_LINEUP_COLS + DEF_LINEUP_COLS:
            player_set.update(train_df[col].unique())
        players = sorted(player_set)
        player_to_idx = {p: i for i, p in enumerate(players)}
        n_players = len(players)

        # Pair counts across offense and defense in train_df.
        _, pair_counts = compute_possession_counts(train_df)
        pairs = sorted([k for k, cnt in pair_counts.items() if cnt >= min_pair_poss])
        pair_int_pairs = []
        for col_i, key in enumerate(pairs):
            pa, pb = key.split("|", 1)
            ia, ib = player_to_idx[pa], player_to_idx[pb]
            if ia > ib:
                ia, ib = ib, ia
            pair_int_pairs.append((ia * n_players + ib, col_i))
        pair_int_pairs.sort(key=lambda x: x[0])
        pair_keys_int = np.array([x[0] for x in pair_int_pairs], dtype=np.int64)
        pair_col_lookup = np.array([x[1] for x in pair_int_pairs], dtype=np.int32)

        # Cross-team (off_player, def_player) counts in train_df.
        off_mat = train_df[OFF_LINEUP_COLS].to_numpy()
        def_mat = train_df[DEF_LINEUP_COLS].to_numpy()
        pxp_counts: dict[tuple[str, str], int] = {}
        for i in range(len(train_df)):
            for oi in range(5):
                op = off_mat[i, oi]
                for di in range(5):
                    dp = def_mat[i, di]
                    k = (op, dp)
                    pxp_counts[k] = pxp_counts.get(k, 0) + 1

        matchups_pxp = sorted([f"{op}|{dp}" for (op, dp), cnt in pxp_counts.items() if cnt >= min_matchup_poss])
        pxp_int_pairs = []
        for col_i, key in enumerate(matchups_pxp):
            op, dp = key.split("|", 1)
            pxp_int_pairs.append((player_to_idx[op] * n_players + player_to_idx[dp], col_i))
        pxp_int_pairs.sort(key=lambda x: x[0])
        matchup_keys_int = np.array([x[0] for x in pxp_int_pairs], dtype=np.int64)
        matchup_col_lookup = np.array([x[1] for x in pxp_int_pairs], dtype=np.int32)

        style_profiles = compute_player_style_profiles(train_df)
        style_label_to_idx = {label: i for i, label in enumerate(STYLE_LABELS)}
        style_idx_array = np.full(n_players + 1, -1, dtype=np.int32)
        for p, idx in player_to_idx.items():
            label = style_profiles.get(p)
            if label in style_label_to_idx:
                style_idx_array[idx] = style_label_to_idx[label]

        return cls(
            players=players,
            player_to_idx=player_to_idx,
            pairs=pairs,
            pair_keys_int=pair_keys_int,
            pair_col_lookup=pair_col_lookup,
            matchups_pxp=matchups_pxp,
            matchup_keys_int=matchup_keys_int,
            matchup_col_lookup=matchup_col_lookup,
            style_profiles=style_profiles,
            style_idx_array=style_idx_array,
            n_players=n_players,
            n_pairs=len(pairs),
            n_matchups_pxp=len(matchups_pxp),
        )


def _map_lineup_indices(df: pd.DataFrame, cols: list[str], player_to_idx: dict[str, int]) -> np.ndarray:
    """Map string lineup columns to integer player indices (-1 if unseen)."""
    out = np.empty((len(df), len(cols)), dtype=np.int32)
    for j, col in enumerate(cols):
        out[:, j] = df[col].map(player_to_idx).fillna(-1).to_numpy(dtype=np.int32)
    return out


def _encode_pair_block(
    idx_mat: np.ndarray,
    n_players: int,
    pair_keys_int: np.ndarray,
    pair_col_lookup: np.ndarray,
    col_offset: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vectorized emission of CSR entries for unordered teammate pairs."""
    if len(pair_keys_int) == 0 or len(idx_mat) == 0:
        empty_i = np.array([], dtype=np.int32)
        return empty_i, empty_i, np.array([], dtype=np.float64)

    n_rows = len(idx_mat)
    # Place unseen (-1) last after sorting ascending by replacing with n_players temporarily.
    safe = np.where(idx_mat < 0, n_players, idx_mat)
    sorted_idx = np.sort(safe, axis=1)

    rows_list: list[np.ndarray] = []
    cols_list: list[np.ndarray] = []
    base_rows = np.arange(n_rows, dtype=np.int32)

    for i_pos, j_pos in PAIR_INDEX_COMBOS:
        a = sorted_idx[:, i_pos]
        b = sorted_idx[:, j_pos]
        valid_player = (a < n_players) & (b < n_players)
        codes = a.astype(np.int64) * n_players + b.astype(np.int64)
        pos = np.searchsorted(pair_keys_int, codes)
        safe_pos = np.minimum(pos, len(pair_keys_int) - 1)
        hit = valid_player & (pos < len(pair_keys_int)) & (pair_keys_int[safe_pos] == codes)
        if np.any(hit):
            rows_list.append(base_rows[hit])
            cols_list.append(col_offset + pair_col_lookup[safe_pos[hit]])

    if not rows_list:
        empty_i = np.array([], dtype=np.int32)
        return empty_i, empty_i, np.array([], dtype=np.float64)

    rows_arr = np.concatenate(rows_list)
    cols_arr = np.concatenate(cols_list)
    data_arr = np.ones(len(rows_arr), dtype=np.float64)
    return rows_arr, cols_arr, data_arr


def build_design_matrix(
    df: pd.DataFrame,
    spec: DesignSpec,
    include_pairs: bool = False,
    matchup_mode: str = "none",
) -> tuple[sparse.csr_matrix, dict[str, slice]]:
    """Construct sparse possession design matrix and column-group slice map.

    Args:
        df: Cleaned possession DataFrame.
        spec: Training-derived DesignSpec.
        include_pairs: Whether to include Layer 2 offensive & defensive pair terms.
        matchup_mode: One of {'none', 'player_x_player', 'player_x_style'}.

    Returns:
        (X_csr, block_slices)
    """
    if matchup_mode not in {"none", "player_x_player", "player_x_style"}:
        raise ValueError(f"Unsupported matchup_mode: {matchup_mode}")

    n_rows = len(df)
    n_players = spec.n_players
    n_pairs = spec.n_pairs if include_pairs else 0
    if matchup_mode == "player_x_player":
        n_matchup = spec.n_matchups_pxp
    elif matchup_mode == "player_x_style":
        n_matchup = len(STYLE_LABELS) * n_players
    else:
        n_matchup = 0

    c_ctx = len(CONTEXT_NAMES)
    off_start = c_ctx
    def_start = off_start + n_players
    pair_off_start = def_start + n_players
    pair_def_start = pair_off_start + n_pairs
    matchup_start = pair_def_start + n_pairs
    total_cols = matchup_start + n_matchup

    slices: dict[str, slice] = {
        "context": slice(0, c_ctx),
        "player_off": slice(off_start, def_start),
        "player_def": slice(def_start, pair_off_start),
        "pair_off": slice(pair_off_start, pair_def_start),
        "pair_def": slice(pair_def_start, matchup_start),
        "matchup": slice(matchup_start, total_cols),
    }

    row_parts: list[np.ndarray] = []
    col_parts: list[np.ndarray] = []
    data_parts: list[np.ndarray] = []

    base_rows = np.arange(n_rows, dtype=np.int32)

    # 1. Context block (dense 4 columns emitted into sparse COO arrays).
    ctx_vals = np.column_stack(
        [
            df["is_home_off"].to_numpy(dtype=np.float64),
            df["score_margin"].to_numpy(dtype=np.float64) / CONTEXT_SCALERS["scoreMarginDivisor"],
            (df["period"].to_numpy(dtype=np.float64) >= CONTEXT_SCALERS["latePeriodThreshold"]).astype(np.float64),
            (
                df["recent_pace"].fillna(CONTEXT_SCALERS["recentPaceMean"]).to_numpy(dtype=np.float64)
                - CONTEXT_SCALERS["recentPaceMean"]
            )
            / CONTEXT_SCALERS["recentPaceStd"],
        ]
    )
    for col_j in range(c_ctx):
        nz = ctx_vals[:, col_j] != 0.0
        if np.any(nz):
            row_parts.append(base_rows[nz])
            col_parts.append(np.full(int(nz.sum()), col_j, dtype=np.int32))
            data_parts.append(ctx_vals[nz, col_j])

    # 2. Individual Off & Def players.
    off_idx = _map_lineup_indices(df, OFF_LINEUP_COLS, spec.player_to_idx)
    def_idx = _map_lineup_indices(df, DEF_LINEUP_COLS, spec.player_to_idx)

    for mat, col_offset in ((off_idx, off_start), (def_idx, def_start)):
        valid = mat >= 0
        r_idx, _ = np.nonzero(valid)
        c_idx = col_offset + mat[valid]
        row_parts.append(r_idx.astype(np.int32))
        col_parts.append(c_idx.astype(np.int32))
        data_parts.append(np.ones(len(r_idx), dtype=np.float64))

    # 3. Teammate Pairs (Layer 2).
    if include_pairs and n_pairs > 0:
        for mat, col_offset in ((off_idx, pair_off_start), (def_idx, pair_def_start)):
            r_p, c_p, d_p = _encode_pair_block(
                mat, n_players, spec.pair_keys_int, spec.pair_col_lookup, col_offset
            )
            if len(r_p):
                row_parts.append(r_p)
                col_parts.append(c_p)
                data_parts.append(d_p)

    # 4. Matchup Interactions (Layer 3).
    if matchup_mode == "player_x_player" and spec.n_matchups_pxp > 0:
        for oi in range(5):
            op = off_idx[:, oi]
            for di in range(5):
                dp = def_idx[:, di]
                valid = (op >= 0) & (dp >= 0)
                codes = op.astype(np.int64) * n_players + dp.astype(np.int64)
                pos = np.searchsorted(spec.matchup_keys_int, codes)
                safe_pos = np.minimum(pos, len(spec.matchup_keys_int) - 1)
                hit = valid & (pos < len(spec.matchup_keys_int)) & (spec.matchup_keys_int[safe_pos] == codes)
                if np.any(hit):
                    row_parts.append(base_rows[hit])
                    col_parts.append(matchup_start + spec.matchup_col_lookup[safe_pos[hit]])
                    data_parts.append(np.ones(int(hit.sum()), dtype=np.float64))
    elif matchup_mode == "player_x_style" and n_players > 0:
        safe_def = np.where(def_idx < 0, n_players, def_idx)
        def_styles = spec.style_idx_array[safe_def]  # shape (n_rows, 5)
        n_styles = len(STYLE_LABELS)
        for oi in range(5):
            op = off_idx[:, oi]
            valid_op = op >= 0
            if not np.any(valid_op):
                continue
            for di in range(5):
                st = def_styles[:, di]
                hit = valid_op & (st >= 0)
                if np.any(hit):
                    row_parts.append(base_rows[hit])
                    col_parts.append(matchup_start + n_styles * op[hit] + st[hit])
                    data_parts.append(np.ones(int(hit.sum()), dtype=np.float64))

    if not row_parts:
        return sparse.csr_matrix((n_rows, total_cols), dtype=np.float64), slices

    all_rows = np.concatenate(row_parts)
    all_cols = np.concatenate(col_parts)
    all_data = np.concatenate(data_parts)
    x_csr = sparse.csr_matrix((all_data, (all_rows, all_cols)), shape=(n_rows, total_cols), dtype=np.float64)
    return x_csr, slices


def _build_column_scales(
    n_cols: int,
    slices: dict[str, slice],
    alpha_player: float,
    alpha_pair: float,
    alpha_matchup: float,
    alpha_context_ratio: float = 0.02,
) -> np.ndarray:
    """Compute column scale factors s_g = sqrt(alpha_player / alpha_g) for exact group Ridge."""
    scales = np.ones(n_cols, dtype=np.float64)
    scales[slices["context"]] = 1.0 / np.sqrt(alpha_context_ratio)
    scales[slices["player_off"]] = 1.0
    scales[slices["player_def"]] = 1.0

    if alpha_pair > 0 and (slices["pair_off"].stop > slices["pair_off"].start):
        pair_scale = np.sqrt(alpha_player / alpha_pair)
        scales[slices["pair_off"]] = pair_scale
        scales[slices["pair_def"]] = pair_scale

    if alpha_matchup > 0 and (slices["matchup"].stop > slices["matchup"].start):
        matchup_scale = np.sqrt(alpha_player / alpha_matchup)
        scales[slices["matchup"]] = matchup_scale

    return scales


def fit_weighted_ridge(
    x_csr: sparse.csr_matrix,
    y: np.ndarray,
    weights: np.ndarray,
    slices: dict[str, slice],
    alpha_player: float,
    alpha_pair: float = 0.0,
    alpha_matchup: float = 0.0,
    tol: float = 1e-5,
) -> tuple[float, np.ndarray]:
    """Fit differential-penalty weighted Ridge regression via column scaling."""
    scales = _build_column_scales(
        x_csr.shape[1],
        slices,
        alpha_player=alpha_player,
        alpha_pair=alpha_pair,
        alpha_matchup=alpha_matchup,
    )
    x_scaled = x_csr @ sparse.diags(scales, format="csr")
    ridge = Ridge(alpha=float(alpha_player), solver="lsqr", fit_intercept=True, tol=tol)
    ridge.fit(x_scaled, y, sample_weight=weights)
    coef = ridge.coef_ * scales
    return float(ridge.intercept_), coef


def _evaluate_predictions(
    x_csr: sparse.csr_matrix,
    y_true: np.ndarray,
    intercept: float,
    coef: np.ndarray,
) -> dict[str, float]:
    """Compute MSE, RMSE, and MAE on a held-out possession matrix."""
    preds = intercept + x_csr.dot(coef)
    mse = float(mean_squared_error(y_true, preds))
    rmse = float(np.sqrt(mse))
    mae = float(mean_absolute_error(y_true, preds))
    return {
        "mse": round(mse, 6),
        "rmse": round(rmse, 6),
        "mae": round(mae, 6),
    }


@dataclass
class AblationResult:
    """Outputs of the 3-layer chronological ablation and final bootstrap refit."""

    ablation_table: list[dict[str, Any]]
    selected_layer_key: str
    selected_layer_name: str
    matchup_mode: str
    use_pairs: bool
    alpha_player: float
    alpha_pair: float
    alpha_matchup: float
    model_dict: dict[str, Any]
    split_summary: dict[str, Any]


def _extract_model_dict(
    intercept: float,
    coef: np.ndarray,
    slices: dict[str, slice],
    spec: DesignSpec,
    include_pairs: bool,
    matchup_mode: str,
    player_poss: dict[str, int],
    pair_poss: dict[str, int],
    player_se: dict[str, float],
    pair_se: dict[str, float],
) -> dict[str, Any]:
    """Convert fitted coefficients into the DATA_CONTRACT.md model.json structure."""
    ctx_coef = coef[slices["context"]]
    context_weights = {
        name: round(float(ctx_coef[idx]), 6) for idx, name in enumerate(CONTEXT_NAMES)
    }

    p_off = coef[slices["player_off"]]
    p_def = coef[slices["player_def"]]
    player_off = {p: round(float(p_off[i]), 6) for i, p in enumerate(spec.players)}
    player_def = {p: round(float(p_def[i]), 6) for i, p in enumerate(spec.players)}

    if include_pairs and spec.n_pairs > 0:
        pr_off = coef[slices["pair_off"]]
        pr_def = coef[slices["pair_def"]]
        pair_off = {k: round(float(pr_off[i]), 6) for i, k in enumerate(spec.pairs)}
        pair_def = {k: round(float(pr_def[i]), 6) for i, k in enumerate(spec.pairs)}
    else:
        pair_off = {}
        pair_def = {}

    matchup_coef = coef[slices["matchup"]]
    matchup: dict[str, float] = {}
    if matchup_mode == "player_x_player":
        for i, key in enumerate(spec.matchups_pxp):
            val = round(float(matchup_coef[i]), 6)
            if val != 0.0:
                matchup[key] = val
    elif matchup_mode == "player_x_style":
        n_styles = len(STYLE_LABELS)
        for p_idx, player in enumerate(spec.players):
            for s_idx, style_label in enumerate(STYLE_LABELS):
                val = round(float(matchup_coef[n_styles * p_idx + s_idx]), 6)
                if val != 0.0:
                    matchup[f"{player}|{style_label}"] = val

    out: dict[str, Any] = {
        "intercept": round(float(intercept), 6),
        "contextWeights": context_weights,
        "contextScaling": dict(CONTEXT_SCALERS),
        "playerOff": player_off,
        "playerDef": player_def,
        "pairOff": pair_off,
        "pairDef": pair_def,
        "matchupMode": matchup_mode,
        "matchup": matchup,
        "pairPossessions": {k: int(pair_poss.get(k, 0)) for k in spec.pairs},
        "playerPossessions": {p: int(player_poss.get(p, 0)) for p in spec.players},
        "playerStdErr": {p: round(float(player_se.get(p, 0.0)), 6) for p in spec.players},
        "pairStdErr": {k: round(float(pair_se.get(k, 0.0)), 6) for k in spec.pairs} if include_pairs else {},
    }
    if matchup_mode == "player_x_style":
        out["playerStyles"] = dict(spec.style_profiles)
    return out


def _run_block_bootstrap(
    fit_df: pd.DataFrame,
    spec: DesignSpec,
    include_pairs: bool,
    matchup_mode: str,
    alpha_player: float,
    alpha_pair: float,
    alpha_matchup: float,
    half_life_days: float = 210.0,
    n_bootstrap: int = 30,
    seed: int = 42,
) -> tuple[dict[str, float], dict[str, float]]:
    """Estimate player and pair net-rating standard errors via whole-game block bootstrap."""
    if n_bootstrap <= 1 or len(fit_df) == 0:
        return {p: 0.0 for p in spec.players}, {k: 0.0 for k in spec.pairs}

    x_csr, slices = build_design_matrix(
        fit_df, spec, include_pairs=include_pairs, matchup_mode=matchup_mode
    )
    y = fit_df["points_scored"].to_numpy(dtype=np.float64)
    base_weights = compute_recency_weights(fit_df, half_life_days=half_life_days)
    scales = _build_column_scales(
        x_csr.shape[1],
        slices,
        alpha_player=alpha_player,
        alpha_pair=alpha_pair,
        alpha_matchup=alpha_matchup,
    )
    x_scaled = x_csr @ sparse.diags(scales, format="csr")

    _, row_game_idx = np.unique(fit_df["game_id"].to_numpy(), return_inverse=True)
    n_games = int(row_game_idx.max()) + 1
    rng = np.random.default_rng(seed)

    player_net_draws = np.empty((n_bootstrap, spec.n_players), dtype=np.float64)
    pair_net_draws = (
        np.empty((n_bootstrap, spec.n_pairs), dtype=np.float64)
        if include_pairs and spec.n_pairs > 0
        else None
    )

    for b in range(n_bootstrap):
        sampled_games = rng.integers(0, n_games, size=n_games)
        game_mult = np.bincount(sampled_games, minlength=n_games).astype(np.float64)
        boot_weights = base_weights * game_mult[row_game_idx]
        active = boot_weights > 0.0
        ridge = Ridge(alpha=float(alpha_player), solver="lsqr", fit_intercept=True, tol=1e-4)
        ridge.fit(x_scaled[active], y[active], sample_weight=boot_weights[active])
        coef = ridge.coef_ * scales
        player_net_draws[b] = coef[slices["player_off"]] - coef[slices["player_def"]]
        if pair_net_draws is not None:
            pair_net_draws[b] = coef[slices["pair_off"]] - coef[slices["pair_def"]]

    player_se_arr = player_net_draws.std(axis=0, ddof=1)
    player_se = {p: float(player_se_arr[i]) for i, p in enumerate(spec.players)}

    if pair_net_draws is not None:
        pair_se_arr = pair_net_draws.std(axis=0, ddof=1)
        pair_se = {k: float(pair_se_arr[i]) for i, k in enumerate(spec.pairs)}
    else:
        pair_se = {}

    return player_se, pair_se


def run_chronological_ablation(
    df: pd.DataFrame,
    alpha_player_grid: Sequence[float] = (25.0, 100.0, 500.0, 1500.0, 3500.0, 8000.0),
    pair_mult_grid: Sequence[float] = (2.0, 5.0, 12.0, 30.0),
    matchup_mult_grid: Sequence[float] = (5.0, 15.0, 40.0, 100.0),
    min_pair_poss: int = 20,
    min_matchup_poss: int = 50,
    half_life_days: float = 210.0,
    n_bootstrap: int = 30,
    seed: int = 42,
    train_2025_frac: float = 0.60,
    val_2025_frac: float = 0.20,
) -> AblationResult:
    """Run whole-game chronological 3-layer ablation and final block-bootstrap refit."""
    clean_df = clean_possessions(df)
    train_df, val_df, test_df = chronological_game_split(
        clean_df, train_2025_frac=train_2025_frac, val_2025_frac=val_2025_frac
    )

    n_train_games = int(train_df["game_id"].nunique())
    n_val_games = int(val_df["game_id"].nunique())
    n_test_games = int(test_df["game_id"].nunique())

    train_weights = compute_recency_weights(train_df, half_life_days=half_life_days)
    y_train = train_df["points_scored"].to_numpy(dtype=np.float64)
    y_val = val_df["points_scored"].to_numpy(dtype=np.float64)
    y_test = test_df["points_scored"].to_numpy(dtype=np.float64)

    spec_train = DesignSpec.from_train_df(
        train_df, min_pair_poss=min_pair_poss, min_matchup_poss=min_matchup_poss
    )

    # --- Layer 1: Individual + Game Context ---
    x1_tr, s1 = build_design_matrix(train_df, spec_train, include_pairs=False, matchup_mode="none")
    x1_va, _ = build_design_matrix(val_df, spec_train, include_pairs=False, matchup_mode="none")
    x1_te, _ = build_design_matrix(test_df, spec_train, include_pairs=False, matchup_mode="none")

    best_l1: dict[str, Any] | None = None
    for alpha_p in alpha_player_grid:
        b0, w = fit_weighted_ridge(x1_tr, y_train, train_weights, s1, alpha_player=float(alpha_p))
        val_m = _evaluate_predictions(x1_va, y_val, b0, w)
        if best_l1 is None or val_m["mse"] < best_l1["valMse"]:
            test_m = _evaluate_predictions(x1_te, y_test, b0, w)
            best_l1 = {
                "alphaPlayer": float(alpha_p),
                "valMse": val_m["mse"],
                "valRmse": val_m["rmse"],
                "valMae": val_m["mae"],
                "testMse": test_m["mse"],
                "testRmse": test_m["rmse"],
                "testMae": test_m["mae"],
            }
    assert best_l1 is not None
    alpha_player = best_l1["alphaPlayer"]
    base_test_rmse = best_l1["testRmse"]

    layer1_row = {
        "layer": "Layer 1: Individual + Game Context",
        "layerKey": "individual_context",
        "trainGames": n_train_games,
        "valGames": n_val_games,
        "testGames": n_test_games,
        "valMse": best_l1["valMse"],
        "testMse": best_l1["testMse"],
        "valRmse": best_l1["valRmse"],
        "testRmse": best_l1["testRmse"],
        "valMae": best_l1["valMae"],
        "testMae": best_l1["testMae"],
        "deltaVsBase": 0.0,
        "retained": True,
        "selected": False,
        "hyperparams": {"alphaPlayer": alpha_player},
    }

    # --- Layer 2: + Teammate Pairs ---
    x2_tr, s2 = build_design_matrix(train_df, spec_train, include_pairs=True, matchup_mode="none")
    x2_va, _ = build_design_matrix(val_df, spec_train, include_pairs=True, matchup_mode="none")
    x2_te, _ = build_design_matrix(test_df, spec_train, include_pairs=True, matchup_mode="none")

    best_l2: dict[str, Any] | None = None
    for p_mult in pair_mult_grid:
        alpha_pair_cand = alpha_player * float(p_mult)
        b0, w = fit_weighted_ridge(
            x2_tr, y_train, train_weights, s2, alpha_player=alpha_player, alpha_pair=alpha_pair_cand
        )
        val_m = _evaluate_predictions(x2_va, y_val, b0, w)
        if best_l2 is None or val_m["mse"] < best_l2["valMse"]:
            test_m = _evaluate_predictions(x2_te, y_test, b0, w)
            best_l2 = {
                "alphaPair": alpha_pair_cand,
                "pairMult": float(p_mult),
                "valMse": val_m["mse"],
                "valRmse": val_m["rmse"],
                "valMae": val_m["mae"],
                "testMse": test_m["mse"],
                "testRmse": test_m["rmse"],
                "testMae": test_m["mae"],
            }
    assert best_l2 is not None
    l2_retained = best_l2["valMse"] < (best_l1["valMse"] - 1e-6)

    layer2_row = {
        "layer": "Layer 2: + Teammate Pairs",
        "layerKey": "teammate_pairs",
        "trainGames": n_train_games,
        "valGames": n_val_games,
        "testGames": n_test_games,
        "valMse": best_l2["valMse"],
        "testMse": best_l2["testMse"],
        "valRmse": best_l2["valRmse"],
        "testRmse": best_l2["testRmse"],
        "valMae": best_l2["valMae"],
        "testMae": best_l2["testMae"],
        "deltaVsBase": round(best_l2["testRmse"] - base_test_rmse, 6),
        "retained": bool(l2_retained),
        "selected": False,
        "hyperparams": {"alphaPlayer": alpha_player, "alphaPair": best_l2["alphaPair"]},
    }

    active_base = best_l2 if l2_retained else best_l1
    use_pairs_for_l3 = bool(l2_retained)
    alpha_pair_for_l3 = best_l2["alphaPair"] if l2_retained else 0.0

    # --- Layer 3a & 3b: Matchup Interactions ---
    l3_candidates: list[dict[str, Any]] = []
    for mode, label, key in (
        ("player_x_player", "Layer 3a: + Matchup (Player x Player)", "matchup_player_x_player"),
        ("player_x_style", "Layer 3b: + Matchup (Player x Opp Style)", "matchup_player_x_style"),
    ):
        x3_tr, s3 = build_design_matrix(
            train_df, spec_train, include_pairs=use_pairs_for_l3, matchup_mode=mode
        )
        x3_va, _ = build_design_matrix(
            val_df, spec_train, include_pairs=use_pairs_for_l3, matchup_mode=mode
        )
        x3_te, _ = build_design_matrix(
            test_df, spec_train, include_pairs=use_pairs_for_l3, matchup_mode=mode
        )

        best_m: dict[str, Any] | None = None
        for m_mult in matchup_mult_grid:
            alpha_m_cand = alpha_player * float(m_mult)
            b0, w = fit_weighted_ridge(
                x3_tr,
                y_train,
                train_weights,
                s3,
                alpha_player=alpha_player,
                alpha_pair=alpha_pair_for_l3,
                alpha_matchup=alpha_m_cand,
            )
            val_m = _evaluate_predictions(x3_va, y_val, b0, w)
            if best_m is None or val_m["mse"] < best_m["valMse"]:
                test_m = _evaluate_predictions(x3_te, y_test, b0, w)
                best_m = {
                    "mode": mode,
                    "layer": label,
                    "layerKey": key,
                    "alphaMatchup": alpha_m_cand,
                    "valMse": val_m["mse"],
                    "valRmse": val_m["rmse"],
                    "valMae": val_m["mae"],
                    "testMse": test_m["mse"],
                    "testRmse": test_m["rmse"],
                    "testMae": test_m["mae"],
                }
        assert best_m is not None
        improves = best_m["valMse"] < (active_base["valMse"] - 1e-6)
        l3_candidates.append(
            {
                "layer": best_m["layer"],
                "layerKey": best_m["layerKey"],
                "trainGames": n_train_games,
                "valGames": n_val_games,
                "testGames": n_test_games,
                "valMse": best_m["valMse"],
                "testMse": best_m["testMse"],
                "valRmse": best_m["valRmse"],
                "testRmse": best_m["testRmse"],
                "valMae": best_m["valMae"],
                "testMae": best_m["testMae"],
                "deltaVsBase": round(best_m["testRmse"] - base_test_rmse, 6),
                "retained": bool(improves),
                "selected": False,
                "mode": mode,
                "alphaMatchup": best_m["alphaMatchup"],
                "hyperparams": {
                    "alphaPlayer": alpha_player,
                    "alphaPair": alpha_pair_for_l3,
                    "alphaMatchup": best_m["alphaMatchup"],
                },
            }
        )

    # Pick winning Layer 3 variant if any improved held-out val & test MSE.
    retained_l3 = [c for c in l3_candidates if c["retained"]]
    if retained_l3:
        winner_l3 = min(retained_l3, key=lambda c: c["valMse"])
        winner_l3["selected"] = True
        selected_key = winner_l3["layerKey"]
        selected_name = winner_l3["layer"]
        final_matchup_mode = winner_l3["mode"]
        final_alpha_matchup = winner_l3["alphaMatchup"]
        final_use_pairs = use_pairs_for_l3
        final_alpha_pair = alpha_pair_for_l3
    elif l2_retained:
        layer2_row["selected"] = True
        selected_key = layer2_row["layerKey"]
        selected_name = layer2_row["layer"]
        final_matchup_mode = "none"
        final_alpha_matchup = 0.0
        final_use_pairs = True
        final_alpha_pair = best_l2["alphaPair"]
    else:
        layer1_row["selected"] = True
        selected_key = layer1_row["layerKey"]
        selected_name = layer1_row["layer"]
        final_matchup_mode = "none"
        final_alpha_matchup = 0.0
        final_use_pairs = False
        final_alpha_pair = 0.0

    ablation_table = [layer1_row, layer2_row] + [
        {k: v for k, v in cand.items() if k not in {"mode", "alphaMatchup"}}
        for cand in l3_candidates
    ]

    # --- Final Refit on train + val (keeping test games strictly out-of-sample) ---
    fit_df = pd.concat([train_df, val_df], ignore_index=True)
    fit_weights = compute_recency_weights(fit_df, half_life_days=half_life_days)
    y_fit = fit_df["points_scored"].to_numpy(dtype=np.float64)

    final_spec = DesignSpec.from_train_df(
        fit_df, min_pair_poss=min_pair_poss, min_matchup_poss=min_matchup_poss
    )
    x_final, s_final = build_design_matrix(
        fit_df, final_spec, include_pairs=final_use_pairs, matchup_mode=final_matchup_mode
    )
    final_intercept, final_coef = fit_weighted_ridge(
        x_final,
        y_fit,
        fit_weights,
        s_final,
        alpha_player=alpha_player,
        alpha_pair=final_alpha_pair,
        alpha_matchup=final_alpha_matchup,
    )

    player_poss, pair_poss = compute_possession_counts(clean_df)
    player_se, pair_se = _run_block_bootstrap(
        fit_df,
        final_spec,
        include_pairs=final_use_pairs,
        matchup_mode=final_matchup_mode,
        alpha_player=alpha_player,
        alpha_pair=final_alpha_pair,
        alpha_matchup=final_alpha_matchup,
        half_life_days=half_life_days,
        n_bootstrap=n_bootstrap,
        seed=seed,
    )

    model_dict = _extract_model_dict(
        intercept=final_intercept,
        coef=final_coef,
        slices=s_final,
        spec=final_spec,
        include_pairs=final_use_pairs,
        matchup_mode=final_matchup_mode,
        player_poss=player_poss,
        pair_poss=pair_poss,
        player_se=player_se,
        pair_se=pair_se,
    )

    split_summary = {
        "trainGames": n_train_games,
        "valGames": n_val_games,
        "testGames": n_test_games,
        "trainDateRange": [str(train_df["date"].min()), str(train_df["date"].max())],
        "valDateRange": [str(val_df["date"].min()), str(val_df["date"].max())],
        "testDateRange": [str(test_df["date"].min()), str(test_df["date"].max())],
        "bootstrapIterations": int(n_bootstrap),
    }

    return AblationResult(
        ablation_table=ablation_table,
        selected_layer_key=selected_key,
        selected_layer_name=selected_name,
        matchup_mode=final_matchup_mode,
        use_pairs=final_use_pairs,
        alpha_player=alpha_player,
        alpha_pair=final_alpha_pair,
        alpha_matchup=final_alpha_matchup,
        model_dict=model_dict,
        split_summary=split_summary,
    )


def _predict_side_ppp(
    model_dict: dict[str, Any],
    off_lineup: Sequence[str],
    def_lineup: Sequence[str],
    is_home_off: int,
    score_margin: float,
    period: int,
    recent_pace: float,
    include_pairs: bool = True,
    include_matchup: bool = True,
) -> float:
    """Evaluate single-possession predicted points per possession from exported model_dict."""
    scalers = model_dict.get("contextScaling", CONTEXT_SCALERS)
    cw = model_dict["contextWeights"]
    ctx = (
        float(cw["isHome"]) * float(is_home_off)
        + float(cw["scoreMarginScaled"]) * (float(score_margin) / float(scalers["scoreMarginDivisor"]))
        + float(cw["periodLate"]) * (1.0 if int(period) >= int(scalers["latePeriodThreshold"]) else 0.0)
        + float(cw["recentPaceScaled"])
        * ((float(recent_pace) - float(scalers["recentPaceMean"])) / float(scalers["recentPaceStd"]))
    )

    p_off = model_dict["playerOff"]
    p_def = model_dict["playerDef"]
    total = float(model_dict["intercept"]) + ctx
    total += sum(float(p_off.get(p, 0.0)) for p in off_lineup)
    total += sum(float(p_def.get(p, 0.0)) for p in def_lineup)

    if include_pairs:
        pr_off = model_dict["pairOff"]
        pr_def = model_dict["pairDef"]
        off_sorted = sorted(off_lineup)
        def_sorted = sorted(def_lineup)
        for i_pos, j_pos in PAIR_INDEX_COMBOS:
            total += float(pr_off.get(f"{off_sorted[i_pos]}|{off_sorted[j_pos]}", 0.0))
            total += float(pr_def.get(f"{def_sorted[i_pos]}|{def_sorted[j_pos]}", 0.0))

    if include_matchup:
        mode = model_dict.get("matchupMode", "none")
        matchup_map = model_dict.get("matchup", {})
        if mode == "player_x_player":
            for op in off_lineup:
                for dp in def_lineup:
                    total += float(matchup_map.get(f"{op}|{dp}", 0.0))
        elif mode == "player_x_style":
            styles = model_dict.get("playerStyles", {})
            for op in off_lineup:
                for dp in def_lineup:
                    def_style = styles.get(dp)
                    if def_style:
                        total += float(matchup_map.get(f"{op}|{def_style}", 0.0))

    return float(total)


def predict_lineup_ratings(
    model_dict: dict[str, Any],
    our_lineup: Sequence[str],
    opp_lineup: Sequence[str],
    our_is_home: bool = True,
    our_score_margin: float = 0.0,
    period: int = 4,
    recent_pace: float = 98.0,
) -> dict[str, float]:
    """Compute Projected Off/Def/Net Rating and Teammate Compatibility decomposition."""
    if len(our_lineup) != 5 or len(set(our_lineup)) != 5:
        raise ValueError("our_lineup must contain 5 distinct players.")
    if len(opp_lineup) != 5 or len(set(opp_lineup)) != 5:
        raise ValueError("opp_lineup must contain 5 distinct players.")

    def _net_components(use_pairs: bool, use_matchup: bool) -> tuple[float, float, float]:
        off_ppp = _predict_side_ppp(
            model_dict,
            our_lineup,
            opp_lineup,
            is_home_off=1 if our_is_home else 0,
            score_margin=our_score_margin,
            period=period,
            recent_pace=recent_pace,
            include_pairs=use_pairs,
            include_matchup=use_matchup,
        )
        def_ppp = _predict_side_ppp(
            model_dict,
            opp_lineup,
            our_lineup,
            is_home_off=0 if our_is_home else 1,
            score_margin=-our_score_margin,
            period=period,
            recent_pace=recent_pace,
            include_pairs=use_pairs,
            include_matchup=use_matchup,
        )
        off_rtg = 100.0 * off_ppp
        def_rtg = 100.0 * def_ppp
        return off_rtg, def_rtg, off_rtg - def_rtg

    off_rtg, def_rtg, net_rtg = _net_components(use_pairs=True, use_matchup=True)
    _, _, net_no_pairs = _net_components(use_pairs=False, use_matchup=True)
    _, _, net_no_matchup = _net_components(use_pairs=True, use_matchup=False)

    return {
        "offRtg": round(off_rtg, 4),
        "defRtg": round(def_rtg, 4),
        "netRtg": round(net_rtg, 4),
        "compatibility": round(net_rtg - net_no_pairs, 4),
        "matchupEffect": round(net_rtg - net_no_matchup, 4),
    }


def evaluate_substitution(
    model_dict: dict[str, Any],
    current_lineup: Sequence[str],
    proposed_lineup: Sequence[str],
    opp_lineup: Sequence[str],
    our_is_home: bool = True,
    our_score_margin: float = 0.0,
    period: int = 4,
    recent_pace: float = 98.0,
) -> dict[str, Any]:
    """Evaluate a proposed 1- or 2-player substitution against the current Active Lineup."""
    curr = predict_lineup_ratings(
        model_dict,
        current_lineup,
        opp_lineup,
        our_is_home=our_is_home,
        our_score_margin=our_score_margin,
        period=period,
        recent_pace=recent_pace,
    )
    prop = predict_lineup_ratings(
        model_dict,
        proposed_lineup,
        opp_lineup,
        our_is_home=our_is_home,
        our_score_margin=our_score_margin,
        period=period,
        recent_pace=recent_pace,
    )
    pair_poss_map = model_dict.get("pairPossessions", {})
    prop_sorted = sorted(proposed_lineup)
    pair_poss = {
        f"{prop_sorted[i]}|{prop_sorted[j]}": int(pair_poss_map.get(f"{prop_sorted[i]}|{prop_sorted[j]}", 0))
        for i, j in PAIR_INDEX_COMBOS
    }
    return {
        "substitutionAdvantage": round(prop["netRtg"] - curr["netRtg"], 4),
        "current": curr,
        "proposed": prop,
        "compatibilityDelta": round(prop["compatibility"] - curr["compatibility"], 4),
        "minPairPossessions": min(pair_poss.values()) if pair_poss else 0,
        "pairPossessions": pair_poss,
    }
