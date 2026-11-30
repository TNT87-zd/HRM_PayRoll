"""Shared dataset loading and leakage-free feature preparation for the 3 ML models."""
from __future__ import annotations

import math
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd

ANOMALY_CAT_COLS: Tuple[str, ...] = ("branch_id", "role", "contract_type")
ANOMALY_NUM_COLS: Tuple[str, ...] = (
    "tenure_days",
    "hour",
    "dow",
    "is_weekend",
    "is_holiday",
    "event_is_checkout",
    "method_qr",
    "is_manual",
    "has_face_score",
    "face_similarity",
    "liveness_score",
    "gps_distance_m",
    "scheduled_present",
    "minutes_from_plan",
    "secs_since_prev_emp_event",
    "secs_since_prev_device_event",
    "events_same_day_so_far",
    "minute_dev_vs_own_30",
    "minute_z_vs_own_30",
    "sim_dev_vs_own_30",
)

ATTRITION_CAT_COLS: Tuple[str, ...] = ("branch_id", "role", "contract_type")
ATTRITION_NUM_COLS: Tuple[str, ...] = (
    "is_student",
    "tenure_days",
    "wage_ratio",
    "sched_90d",
    "present_90d",
    "late_rate_90d",
    "late_rate_30d",
    "avg_late_minutes_90d",
    "absent_90d",
    "leave_days_90d",
    "ot_hours_90d",
    "avg_weekly_hours_90d",
    "manual_fix_90d",
    "branch_turnover_90d",
    "month_of_year",
)

STAFFING_CAT_COLS: Tuple[str, ...] = ("branch_id",)
STAFFING_NUM_COLS: Tuple[str, ...] = (
    "hour",
    "dow",
    "month",
    "is_holiday",
    "is_rain",
    "is_weekend",
    "hour_sin",
    "hour_cos",
    "orders_lag_7d",
    "orders_lag_1d",
    "orders_lag_14d",
    "orders_roll7d_same_hour_mean",
    "orders_roll4w_same_dow_mean",
)


def load_feature_table(data_dir: Path, name: str) -> pd.DataFrame:
    """Load `<data_dir>/features/<name>.parquet` with CSV fallback."""
    features_dir = Path(data_dir) / "features"
    parquet_path = features_dir / f"{name}.parquet"
    csv_path = features_dir / f"{name}.csv"
    if parquet_path.is_file():
        return pd.read_parquet(parquet_path)
    if csv_path.is_file():
        return pd.read_csv(csv_path)
    raise FileNotFoundError(f"Không tìm thấy dữ liệu đặc trưng {name} trong {features_dir}")


def prepare_staffing_frame(df: pd.DataFrame) -> pd.DataFrame:
    """Build strictly pre-shift/historical lag features without target leakage.

    Never uses contemporaneous `orders`, `revenue_vnd`, `present_staff`, or
    `orders_per_present_staff` as predictors.
    """
    out = df.copy()
    if {"branch_id", "date", "hour"}.issubset(out.columns) and "orders" in out.columns:
        out["date"] = pd.to_datetime(out["date"])
        out = out.sort_values(["branch_id", "date", "hour"]).reset_index(drop=True)
        by_bh = out.groupby(["branch_id", "hour"], sort=False)["orders"]
        if "orders_lag_1d" not in out.columns:
            out["orders_lag_1d"] = by_bh.shift(1)
        if "orders_lag_14d" not in out.columns:
            out["orders_lag_14d"] = by_bh.shift(14)
        if "orders_roll7d_same_hour_mean" not in out.columns:
            out["orders_roll7d_same_hour_mean"] = by_bh.transform(
                lambda s: s.shift(1).rolling(7, min_periods=1).mean()
            )
        if "orders_roll4w_same_dow_mean" not in out.columns:
            out["orders_roll4w_same_dow_mean"] = out.groupby(
                ["branch_id", "dow", "hour"], sort=False
            )["orders"].transform(lambda s: s.shift(1).rolling(4, min_periods=1).mean())

    for col in ("orders_lag_1d", "orders_lag_14d", "orders_roll7d_same_hour_mean", "orders_roll4w_same_dow_mean"):
        if col not in out.columns:
            out[col] = out["orders_lag_7d"] if "orders_lag_7d" in out.columns else np.nan

    hour_val = pd.to_numeric(out["hour"], errors="coerce").fillna(12.0)
    dow_val = pd.to_numeric(out["dow"], errors="coerce").fillna(0.0)
    out["is_weekend"] = (dow_val >= 5).astype(int)
    out["hour_sin"] = np.sin(2.0 * math.pi * hour_val / 24.0)
    out["hour_cos"] = np.cos(2.0 * math.pi * hour_val / 24.0)
    return out


def align_feature_columns(
    df: pd.DataFrame,
    cat_cols: Sequence[str],
    num_cols: Sequence[str],
    categories: Optional[Dict[str, List[str]]] = None,
) -> Tuple[pd.DataFrame, Dict[str, List[str]]]:
    """Return a copy containing exact feature columns with consistent category levels."""
    frame = pd.DataFrame(index=df.index)
    learned_categories: Dict[str, List[str]] = {}
    for col in cat_cols:
        series = df[col].astype(str) if col in df.columns else pd.Series("unknown", index=df.index)
        if categories and col in categories:
            levels = list(categories[col])
        else:
            levels = sorted(series.dropna().unique().tolist())
        learned_categories[col] = levels
        frame[col] = pd.Categorical(series, categories=levels)

    for col in num_cols:
        if col in df.columns:
            frame[col] = pd.to_numeric(df[col], errors="coerce").astype(float)
        else:
            frame[col] = np.nan

    return frame, learned_categories
