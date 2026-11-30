"""Train, evaluate and serialize the 3 tabular ML models (anomaly, attrition, staffing)."""
from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any, Dict, List, Tuple

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import IsolationForest, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    precision_score,
    recall_score,
    roc_auc_score,
    root_mean_squared_error,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from ml.datasets import (
    ANOMALY_CAT_COLS,
    ANOMALY_NUM_COLS,
    ATTRITION_CAT_COLS,
    ATTRITION_NUM_COLS,
    STAFFING_CAT_COLS,
    STAFFING_NUM_COLS,
    align_feature_columns,
    load_feature_table,
    prepare_staffing_frame,
)


def _classification_metrics(y_true: np.ndarray, probs: np.ndarray, threshold: float) -> Dict[str, Any]:
    preds = (probs >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, preds, labels=[0, 1]).ravel()
    return {
        "threshold": round(float(threshold), 4),
        "f1": round(float(f1_score(y_true, preds, zero_division=0)), 4),
        "f1_macro": round(float(f1_score(y_true, preds, average="macro", zero_division=0)), 4),
        "precision": round(float(precision_score(y_true, preds, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, preds, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, probs)), 4) if len(np.unique(y_true)) > 1 else None,
        "pr_auc": round(float(average_precision_score(y_true, probs)), 4) if len(np.unique(y_true)) > 1 else None,
        "tp": int(tp),
        "fp": int(fp),
        "tn": int(tn),
        "fn": int(fn),
        "positive_rate": round(float(np.mean(y_true)), 4),
        "n_samples": int(len(y_true)),
    }


def _tune_f1_threshold(y_true: np.ndarray, probs: np.ndarray, min_th: float = 0.05, max_th: float = 0.95) -> float:
    best_th, best_f1 = 0.5, -1.0
    steps = max(2, int(round((max_th - min_th) * 100)) + 1)
    for th in np.linspace(min_th, max_th, steps):
        score = f1_score(y_true, (probs >= th).astype(int), zero_division=0)
        if score > best_f1:
            best_f1, best_th = score, float(th)
    return round(best_th, 4)


def _build_sklearn_preprocessor(cat_cols: Tuple[str, ...], num_cols: Tuple[str, ...]) -> ColumnTransformer:
    return ColumnTransformer(
        transformers=[
            ("cat", OneHotEncoder(handle_unknown="ignore"), list(cat_cols)),
            (
                "num",
                Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler())]),
                list(num_cols),
            ),
        ]
    )


def _top_lgbm_importances(model: Any, feature_names: List[str], top_k: int = 8) -> List[Dict[str, Any]]:
    raw = np.asarray(model.feature_importances_, dtype=float)
    total = float(raw.sum()) or 1.0
    pairs = sorted(zip(feature_names, raw / total), key=lambda item: item[1], reverse=True)
    return [{"feature": name, "importance": round(float(val), 4)} for name, val in pairs[:top_k]]


def train_anomaly_model(data_dir: Path, out_dir: Path) -> Dict[str, Any]:
    """Model 1: Attendance fraud & anomaly detection (LightGBM vs IsolationForest)."""
    df = load_feature_table(data_dir, "features_anomaly")
    tr = df[df["split"] == "train"].reset_index(drop=True)
    va = df[df["split"] == "val"].reset_index(drop=True)
    te = df[df["split"] == "test"].reset_index(drop=True)

    X_tr, cats = align_feature_columns(tr, ANOMALY_CAT_COLS, ANOMALY_NUM_COLS)
    X_va, _ = align_feature_columns(va, ANOMALY_CAT_COLS, ANOMALY_NUM_COLS, cats)
    X_te, _ = align_feature_columns(te, ANOMALY_CAT_COLS, ANOMALY_NUM_COLS, cats)
    y_tr, y_va, y_te = tr["is_anomaly"].to_numpy(), va["is_anomaly"].to_numpy(), te["is_anomaly"].to_numpy()

    # Unsupervised baseline: IsolationForest trained on normal events in train
    iso_pipe = Pipeline([
        ("pre", _build_sklearn_preprocessor(ANOMALY_CAT_COLS, ANOMALY_NUM_COLS)),
        (
            "iso",
            IsolationForest(
                n_estimators=200,
                contamination=float(np.clip(y_tr.mean(), 0.005, 0.1)),
                random_state=42,
                n_jobs=-1,
            ),
        ),
    ])
    normal_mask = y_tr == 0
    iso_pipe.fit(tr.loc[normal_mask, list(ANOMALY_CAT_COLS) + list(ANOMALY_NUM_COLS)])
    iso_te_raw = -iso_pipe.decision_function(te[list(ANOMALY_CAT_COLS) + list(ANOMALY_NUM_COLS)])
    iso_va_raw = -iso_pipe.decision_function(va[list(ANOMALY_CAT_COLS) + list(ANOMALY_NUM_COLS)])
    iso_th = float(np.quantile(iso_va_raw, 1.0 - float(y_va.mean())))
    iso_te_metrics = _classification_metrics(y_te, 1.0 / (1.0 + np.exp(-iso_te_raw)), 1.0 / (1.0 + np.exp(-iso_th)))

    # Supervised primary model: LightGBMClassifier
    clf = lgb.LGBMClassifier(
        n_estimators=300,
        learning_rate=0.05,
        num_leaves=31,
        class_weight="balanced",
        random_state=42,
        verbose=-1,
    )
    clf.fit(X_tr, y_tr)
    p_va = clf.predict_proba(X_va)[:, 1]
    p_te = clf.predict_proba(X_te)[:, 1]
    best_th = _tune_f1_threshold(y_va, p_va)
    val_metrics = _classification_metrics(y_va, p_va, best_th)
    test_metrics = _classification_metrics(y_te, p_te, best_th)

    preds_te = (p_te >= best_th).astype(int)
    per_type: Dict[str, Dict[str, Any]] = {}
    for atype, sub in te[te["is_anomaly"] == 1].groupby("anomaly_type"):
        idx = sub.index.to_numpy()
        per_type[str(atype)] = {
            "count": int(len(idx)),
            "detected": int(preds_te[idx].sum()),
            "recall": round(float(preds_te[idx].mean()), 4),
        }

    bundle = {
        "model_name": "LightGBMClassifier",
        "model": clf,
        "threshold": best_th,
        "categories": cats,
        "cat_cols": list(ANOMALY_CAT_COLS),
        "num_cols": list(ANOMALY_NUM_COLS),
        "feature_names": list(X_tr.columns),
    }
    joblib.dump(bundle, out_dir / "anomaly_bundle.joblib")

    return {
        "task": "attendance_anomaly_detection",
        "dataset": "features_anomaly.parquet",
        "splits": {"train": len(tr), "val": len(va), "test": len(te)},
        "primary_model": "LightGBMClassifier",
        "baseline_model": "IsolationForest",
        "val_metrics": val_metrics,
        "test_metrics": test_metrics,
        "baseline_test_metrics": iso_te_metrics,
        "test_recall_by_type": per_type,
        "top_features": _top_lgbm_importances(clf, list(X_tr.columns)),
    }


def train_attrition_model(data_dir: Path, out_dir: Path) -> Dict[str, Any]:
    """Model 2: 60-day employee attrition risk (honest GroupKFold + temporal evaluation)."""
    df = load_feature_table(data_dir, "features_attrition")
    feature_cols = list(ATTRITION_CAT_COLS) + list(ATTRITION_NUM_COLS)
    tr = df[df["split"] == "train"].reset_index(drop=True)
    va = df[df["split"] == "val"].reset_index(drop=True)
    te = df[df["split"] == "test"].reset_index(drop=True)

    candidates = {
        "LogisticRegression": lambda: Pipeline([
            ("pre", _build_sklearn_preprocessor(ATTRITION_CAT_COLS, ATTRITION_NUM_COLS)),
            ("clf", LogisticRegression(C=0.05, class_weight="balanced", max_iter=1000, random_state=42)),
        ]),
        "RandomForestClassifier": lambda: Pipeline([
            ("pre", _build_sklearn_preprocessor(ATTRITION_CAT_COLS, ATTRITION_NUM_COLS)),
            (
                "clf",
                RandomForestClassifier(
                    n_estimators=250,
                    max_depth=3,
                    min_samples_leaf=15,
                    class_weight="balanced",
                    random_state=42,
                    n_jobs=-1,
                ),
            ),
        ]),
        "LightGBMClassifier": lambda: "lgbm",
    }

    sgkf = StratifiedGroupKFold(n_splits=5)
    cv_summary: Dict[str, Dict[str, Any]] = {}
    best_name = "LogisticRegression"
    best_cv_auc = -1.0

    for name, factory in candidates.items():
        aucs, aps = [], []
        for tr_idx, te_idx in sgkf.split(df[feature_cols], df["left_next_60d"], df["employee_id"]):
            fold_tr, fold_te = df.iloc[tr_idx], df.iloc[te_idx]
            if name == "LightGBMClassifier":
                X_ftr, f_cats = align_feature_columns(fold_tr, ATTRITION_CAT_COLS, ATTRITION_NUM_COLS)
                X_fte, _ = align_feature_columns(fold_te, ATTRITION_CAT_COLS, ATTRITION_NUM_COLS, f_cats)
                m = lgb.LGBMClassifier(
                    n_estimators=80, learning_rate=0.03, max_depth=2, num_leaves=4,
                    min_child_samples=30, reg_lambda=5.0, class_weight="balanced",
                    random_state=42, verbose=-1,
                )
                m.fit(X_ftr, fold_tr["left_next_60d"])
                probs = m.predict_proba(X_fte)[:, 1]
            else:
                m = factory()
                m.fit(fold_tr[feature_cols], fold_tr["left_next_60d"])
                probs = m.predict_proba(fold_te[feature_cols])[:, 1]
            aucs.append(float(roc_auc_score(fold_te["left_next_60d"], probs)))
            aps.append(float(average_precision_score(fold_te["left_next_60d"], probs)))
        mean_auc = float(np.mean(aucs))
        cv_summary[name] = {
            "group_cv_roc_auc_mean": round(mean_auc, 4),
            "group_cv_roc_auc_std": round(float(np.std(aucs)), 4),
            "group_cv_pr_auc_mean": round(float(np.mean(aps)), 4),
        }
        if mean_auc > best_cv_auc:
            best_cv_auc, best_name = mean_auc, name

    # Fit winning pipeline on train split for strict temporal benchmark, and also fit on
    # train+val+embargo? Wait: keep strict train -> val -> test evaluation honest!
    winner_pipe = candidates[best_name]()
    winner_pipe.fit(tr[feature_cols], tr["left_next_60d"])
    p_va = winner_pipe.predict_proba(va[feature_cols])[:, 1]
    p_te = winner_pipe.predict_proba(te[feature_cols])[:, 1]
    best_th = _tune_f1_threshold(va["left_next_60d"].to_numpy(), p_va, min_th=0.35, max_th=0.80)

    # Extract readable feature importances
    pre = winner_pipe.named_steps["pre"]
    ohe_names = list(pre.named_transformers_["cat"].get_feature_names_out(list(ATTRITION_CAT_COLS)))
    all_names = ohe_names + list(ATTRITION_NUM_COLS)
    clf_step = winner_pipe.named_steps["clf"]
    if hasattr(clf_step, "coef_"):
        weights = np.abs(clf_step.coef_[0])
    else:
        weights = np.asarray(clf_step.feature_importances_, dtype=float)
    weights_norm = weights / (float(weights.sum()) or 1.0)
    top_features = [
        {"feature": f, "importance": round(float(w), 4)}
        for f, w in sorted(zip(all_names, weights_norm), key=lambda x: x[1], reverse=True)[:10]
    ]

    bundle = {
        "model_name": best_name,
        "pipeline": winner_pipe,
        "threshold": best_th,
        "cat_cols": list(ATTRITION_CAT_COLS),
        "num_cols": list(ATTRITION_NUM_COLS),
        "feature_cols": feature_cols,
        "transformed_feature_names": all_names,
    }
    joblib.dump(bundle, out_dir / "attrition_bundle.joblib")

    return {
        "task": "employee_attrition_prediction",
        "dataset": "features_attrition.parquet",
        "splits": {
            "train": len(tr),
            "val": len(va),
            "embargo": int((df["split"] == "embargo").sum()),
            "test": len(te),
            "test_positive_employees": int(te.loc[te["left_next_60d"] == 1, "employee_id"].nunique()),
        },
        "primary_model": best_name,
        "group_cv_5fold_comparison": cv_summary,
        "val_metrics": _classification_metrics(va["left_next_60d"].to_numpy(), p_va, best_th),
        "test_metrics_temporal": _classification_metrics(te["left_next_60d"].to_numpy(), p_te, best_th),
        "top_features": top_features,
        "limitation_note": (
            "Split temporal test (2026-05..2026-07) chỉ còn 8 nhân viên dương tính sau khi "
            "nhân viên rủi ro cao đã nghỉ ở giai đoạn train; nên đánh giá đồng thời bằng "
            "5-fold StratifiedGroupKFold theo employee_id."
        ),
    }


def _regression_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> Dict[str, Any]:
    denom = float(np.sum(np.abs(y_true))) or 1.0
    wape = float(np.sum(np.abs(y_true - y_pred)) / denom)
    rounded = np.clip(np.rint(y_pred), 1, None)
    return {
        "mae": round(float(mean_absolute_error(y_true, y_pred)), 4),
        "rmse": round(float(root_mean_squared_error(y_true, y_pred)), 4),
        "wape": round(wape, 4),
        "exact_rounded_acc": round(float(np.mean(rounded == y_true)), 4),
        "within_1_staff_acc": round(float(np.mean(np.abs(rounded - y_true) <= 1)), 4),
        "n_samples": int(len(y_true)),
    }


def train_staffing_model(data_dir: Path, out_dir: Path) -> Dict[str, Any]:
    """Model 3: Leakage-free hourly staffing demand forecasting."""
    raw_df = load_feature_table(data_dir, "features_staffing_hourly")
    df = prepare_staffing_frame(raw_df)
    tr = df[df["split"] == "train"].reset_index(drop=True)
    va = df[df["split"] == "val"].reset_index(drop=True)
    te = df[df["split"] == "test"].reset_index(drop=True)

    X_tr, cats = align_feature_columns(tr, STAFFING_CAT_COLS, STAFFING_NUM_COLS)
    X_va, _ = align_feature_columns(va, STAFFING_CAT_COLS, STAFFING_NUM_COLS, cats)
    X_te, _ = align_feature_columns(te, STAFFING_CAT_COLS, STAFFING_NUM_COLS, cats)
    y_tr = tr["required_staff_est"].to_numpy(dtype=float)
    y_va = va["required_staff_est"].to_numpy(dtype=float)
    y_te = te["required_staff_est"].to_numpy(dtype=float)

    # Leakage-free baseline: historical branch+hour median from train
    bh_median = tr.groupby(["branch_id", "hour"])["required_staff_est"].median().to_dict()
    global_median = float(np.median(y_tr))
    baseline_pred = np.array(
        [bh_median.get((r.branch_id, r.hour), global_median) for r in te.itertuples()],
        dtype=float,
    )

    reg = lgb.LGBMRegressor(
        n_estimators=400,
        learning_rate=0.05,
        num_leaves=31,
        subsample_for_bin=50000,
        random_state=42,
        verbose=-1,
    )
    reg.fit(X_tr, y_tr)
    pred_va = np.clip(reg.predict(X_va), 1.0, None)
    pred_te = np.clip(reg.predict(X_te), 1.0, None)

    bundle = {
        "model_name": "LightGBMRegressor",
        "model": reg,
        "categories": cats,
        "cat_cols": list(STAFFING_CAT_COLS),
        "num_cols": list(STAFFING_NUM_COLS),
        "feature_names": list(X_tr.columns),
        "branch_hour_default_orders": (
            df.groupby(["branch_id", "hour"])["orders_lag_7d"].median().dropna().to_dict()
        ),
    }
    joblib.dump(bundle, out_dir / "staffing_bundle.joblib")

    return {
        "task": "hourly_staffing_demand_forecasting",
        "dataset": "features_staffing_hourly.parquet",
        "splits": {"train": len(tr), "val": len(va), "test": len(te)},
        "primary_model": "LightGBMRegressor",
        "baseline_model": "TrainBranchHourMedian",
        "excluded_leakage_columns": ["orders", "revenue_vnd", "present_staff", "orders_per_present_staff"],
        "val_metrics": _regression_metrics(y_va, pred_va),
        "test_metrics": _regression_metrics(y_te, pred_te),
        "baseline_test_metrics": _regression_metrics(y_te, baseline_pred),
        "top_features": _top_lgbm_importances(reg, list(X_tr.columns)),
    }


def train_all_models(data_dir: Path, out_dir: Path) -> Dict[str, Any]:
    """Train all 3 models and write artifacts + consolidated metrics.json."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "data_dir": str(Path(data_dir)),
        "models": {
            "anomaly": train_anomaly_model(Path(data_dir), out_dir),
            "attrition": train_attrition_model(Path(data_dir), out_dir),
            "staffing": train_staffing_model(Path(data_dir), out_dir),
        },
    }
    (out_dir / "metrics.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return report
