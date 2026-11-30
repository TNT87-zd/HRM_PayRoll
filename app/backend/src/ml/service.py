"""Runtime inference, explanations and cached artifact loader for the 3 ML models."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd
from sqlalchemy import select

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
from models import AttendanceRecord, Employee


class MLAnalyticsService:
    """Serve trained anomaly, attrition and staffing models with per-row explanations."""

    def __init__(self, data_dir: Path, models_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self.models_dir = Path(models_dir)
        self._bundles: Dict[str, Any] = {}
        self._metrics: Optional[Dict[str, Any]] = None

    def _load_bundle(self, key: str, filename: str) -> Optional[Dict[str, Any]]:
        if key in self._bundles:
            return self._bundles[key]
        path = self.models_dir / filename
        if not path.is_file():
            return None
        bundle = joblib.load(path)
        self._bundles[key] = bundle
        return bundle

    def overview(self) -> Dict[str, Any]:
        metrics_path = self.models_dir / "metrics.json"
        if self._metrics is None and metrics_path.is_file():
            self._metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
        ready = {
            "anomaly": (self.models_dir / "anomaly_bundle.joblib").is_file(),
            "attrition": (self.models_dir / "attrition_bundle.joblib").is_file(),
            "staffing": (self.models_dir / "staffing_bundle.joblib").is_file(),
        }
        return {
            "ready": all(ready.values()),
            "artifacts": ready,
            "report": self._metrics,
        }

    def score_anomaly(self, records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        bundle = self._load_bundle("anomaly", "anomaly_bundle.joblib")
        if bundle is None:
            raise FileNotFoundError("Chưa có model anomaly_bundle.joblib; chạy app/backend/scripts/train_ml_models.py")
        if not records:
            return []
        raw = pd.DataFrame(records)
        X, _ = align_feature_columns(raw, ANOMALY_CAT_COLS, ANOMALY_NUM_COLS, bundle["categories"])
        model = bundle["model"]
        threshold = float(bundle["threshold"])
        probs = model.predict_proba(X)[:, 1]
        contribs = np.asarray(model.predict(X, pred_contrib=True), dtype=float)[:, :-1]
        feat_names = bundle["feature_names"]

        results: List[Dict[str, Any]] = []
        for idx, prob in enumerate(probs):
            p = float(prob)
            top_idx = np.argsort(np.abs(contribs[idx]))[::-1][:3]
            drivers = [
                {"feature": feat_names[j], "contribution": round(float(contribs[idx, j]), 4)}
                for j in top_idx
            ]
            risk = "high" if p >= max(threshold, 0.85) else ("medium" if p >= 0.45 else "low")
            results.append({
                "anomaly_prob": round(p, 4),
                "is_flagged": bool(p >= threshold),
                "threshold": threshold,
                "risk_level": risk,
                "top_reasons": drivers,
            })
        return results

    def list_anomalies(
        self,
        limit: int = 50,
        split: str = "test",
        only_flagged: bool = False,
        db_factory: Any = None,
    ) -> Dict[str, Any]:
        df = load_feature_table(self.data_dir, "features_anomaly")
        sub = df[df["split"] == split].copy() if split and "split" in df.columns else df.copy()
        if sub.empty:
            sub = df.copy()
        sub = sub.tail(max(limit * 10, 500)).reset_index(drop=True)
        # Ensure known anomalies in the split are included when sampling for display
        if "is_anomaly" in df.columns and split in set(df.get("split", [])):
            split_df = df[df["split"] == split]
            pos = split_df[split_df["is_anomaly"] == 1]
            neg = split_df[split_df["is_anomaly"] == 0].tail(max(limit * 4, 200))
            sub = pd.concat([pos, neg], ignore_index=True)

        if db_factory is not None:
            live_rows = self._live_attendance_as_anomaly_rows(db_factory)
            if live_rows:
                sub = pd.concat([pd.DataFrame(live_rows), sub], ignore_index=True)

        scores = self.score_anomaly(sub.to_dict("records"))
        enriched = []
        for row, sc in zip(sub.to_dict("records"), scores):
            if only_flagged and not sc["is_flagged"]:
                continue
            ts_val = row.get("ts")
            enriched.append({
                "event_id": str(row.get("event_id", "")),
                "ts": ts_val.isoformat() if hasattr(ts_val, "isoformat") else str(ts_val or ""),
                "employee_id": str(row.get("employee_id", "")),
                "branch_id": str(row.get("branch_id", "")),
                "gps_distance_m": None if pd.isna(row.get("gps_distance_m")) else float(row["gps_distance_m"]),
                "face_similarity": None if pd.isna(row.get("face_similarity")) else float(row["face_similarity"]),
                "liveness_score": None if pd.isna(row.get("liveness_score")) else float(row["liveness_score"]),
                "actual_label": None if pd.isna(row.get("is_anomaly")) else int(row["is_anomaly"]),
                "actual_type": "" if pd.isna(row.get("anomaly_type")) else str(row.get("anomaly_type") or ""),
                "source": str(row.get("source", "dataset")),
                **sc,
            })
        enriched.sort(key=lambda item: item["anomaly_prob"], reverse=True)
        flagged_count = sum(1 for item in enriched if item["is_flagged"])
        return {
            "total_evaluated": len(enriched),
            "flagged_count": flagged_count,
            "rows": enriched[:limit],
        }

    def _live_attendance_as_anomaly_rows(self, db_factory: Any) -> List[Dict[str, Any]]:
        rows: List[Dict[str, Any]] = []
        with db_factory() as db:
            emps = {e.employee_id: e for e in db.scalars(select(Employee)).all()}
            recs = db.scalars(select(AttendanceRecord).order_by(AttendanceRecord.timestamp.desc()).limit(50)).all()
            for r in recs:
                emp = emps.get(r.employee_id)
                dt = pd.to_datetime(r.timestamp, unit="s", utc=True).tz_convert("Asia/Ho_Chi_Minh").tz_localize(None)
                rows.append({
                    "event_id": f"LIVE-{r.id}",
                    "ts": dt,
                    "employee_id": r.employee_id,
                    "branch_id": emp.branch_id if emp else "CN01",
                    "role": emp.role if emp else "phuc_vu",
                    "contract_type": emp.contract_type if emp else "FT",
                    "tenure_days": 180,
                    "hour": int(dt.hour),
                    "dow": int(dt.dayofweek),
                    "is_weekend": int(dt.dayofweek >= 5),
                    "is_holiday": 0,
                    "event_is_checkout": int(r.scan_type == "OUT"),
                    "method_qr": 0,
                    "is_manual": 0,
                    "has_face_score": 1,
                    "face_similarity": float(r.similarity),
                    "liveness_score": 0.92,
                    "gps_distance_m": 5.0,
                    "scheduled_present": 1,
                    "minutes_from_plan": 0.0,
                    "secs_since_prev_emp_event": 28800.0,
                    "secs_since_prev_device_event": 600.0,
                    "events_same_day_so_far": 1,
                    "minute_dev_vs_own_30": 0.0,
                    "minute_z_vs_own_30": 0.0,
                    "sim_dev_vs_own_30": 0.0,
                    "is_anomaly": np.nan,
                    "anomaly_type": "",
                    "source": "sqlite_live",
                })
        return rows

    def score_attrition(self, records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        bundle = self._load_bundle("attrition", "attrition_bundle.joblib")
        if bundle is None:
            raise FileNotFoundError("Chưa có model attrition_bundle.joblib; chạy app/backend/scripts/train_ml_models.py")
        if not records:
            return []
        raw = pd.DataFrame(records)
        feature_cols = bundle["feature_cols"]
        frame = pd.DataFrame(index=raw.index)
        for col in feature_cols:
            if col in ATTRITION_CAT_COLS:
                frame[col] = raw[col].astype(str) if col in raw.columns else "CN01"
            else:
                frame[col] = pd.to_numeric(raw[col], errors="coerce") if col in raw.columns else np.nan

        pipe = bundle["pipeline"]
        probs = pipe.predict_proba(frame)[:, 1]
        pre = pipe.named_steps["pre"]
        clf = pipe.named_steps["clf"]
        transformed = pre.transform(frame)
        if hasattr(transformed, "toarray"):
            transformed = transformed.toarray()
        names = bundle["transformed_feature_names"]
        threshold = float(bundle["threshold"])

        results: List[Dict[str, Any]] = []
        for idx, prob in enumerate(probs):
            p = float(prob)
            if hasattr(clf, "coef_"):
                contribs = np.asarray(transformed[idx], dtype=float) * np.asarray(clf.coef_[0], dtype=float)
                top_idx = np.argsort(np.abs(contribs))[::-1][:5]
                drivers = [
                    {"feature": names[j], "contribution": round(float(contribs[j]), 4)}
                    for j in top_idx
                ]
            else:
                imp = np.asarray(clf.feature_importances_, dtype=float)
                top_idx = np.argsort(imp)[::-1][:5]
                drivers = [
                    {"feature": names[j], "contribution": round(float(imp[j]), 4)}
                    for j in top_idx
                ]
            tier = "high" if p >= max(threshold, 0.60) else ("medium" if p >= 0.45 else "low")
            results.append({
                "attrition_prob": round(p, 4),
                "risk_tier": tier,
                "is_high_risk": bool(p >= threshold),
                "threshold": threshold,
                "top_drivers": drivers,
            })
        return results

    def list_attrition(self, limit: int = 50, split: str = "test") -> Dict[str, Any]:
        df = load_feature_table(self.data_dir, "features_attrition")
        sub = df[df["split"] == split].copy() if split and "split" in df.columns else df.copy()
        if sub.empty:
            sub = df.copy()
        sub = sub.sort_values("snapshot_date").groupby("employee_id", as_index=False).tail(1).reset_index(drop=True)
        scores = self.score_attrition(sub.to_dict("records"))
        rows = []
        for row, sc in zip(sub.to_dict("records"), scores):
            snap = row.get("snapshot_date")
            rows.append({
                "employee_id": str(row.get("employee_id", "")),
                "snapshot_date": snap.strftime("%Y-%m-%d") if hasattr(snap, "strftime") else str(snap or ""),
                "branch_id": str(row.get("branch_id", "")),
                "role": str(row.get("role", "")),
                "contract_type": str(row.get("contract_type", "")),
                "tenure_days": int(row.get("tenure_days", 0)),
                "late_rate_90d": float(row.get("late_rate_90d", 0.0)),
                "absent_90d": int(row.get("absent_90d", 0)),
                "actual_left_next_60d": None if pd.isna(row.get("left_next_60d")) else int(row["left_next_60d"]),
                **sc,
            })
        rows.sort(key=lambda item: item["attrition_prob"], reverse=True)
        return {
            "total_employees": len(rows),
            "high_risk_count": sum(1 for item in rows if item["is_high_risk"]),
            "rows": rows[:limit],
        }

    def forecast_staffing(self, requests: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        bundle = self._load_bundle("staffing", "staffing_bundle.joblib")
        if bundle is None:
            raise FileNotFoundError("Chưa có model staffing_bundle.joblib; chạy app/backend/scripts/train_ml_models.py")
        if not requests:
            return []
        defaults = bundle.get("branch_hour_default_orders", {})
        filled: List[Dict[str, Any]] = []
        for item in requests:
            row = dict(item)
            branch = str(row.get("branch_id", "CN01"))
            hour = int(row.get("hour", 12))
            if row.get("orders_lag_7d") is None or (isinstance(row.get("orders_lag_7d"), float) and np.isnan(row["orders_lag_7d"])):
                row["orders_lag_7d"] = float(defaults.get((branch, hour), 14.0))
            filled.append(row)
        raw = prepare_staffing_frame(pd.DataFrame(filled))
        X, _ = align_feature_columns(raw, STAFFING_CAT_COLS, STAFFING_NUM_COLS, bundle["categories"])
        preds = np.clip(bundle["model"].predict(X), 1.0, None)

        out: List[Dict[str, Any]] = []
        for row, pred in zip(filled, preds):
            rec_staff = max(2, int(round(float(pred))))
            scheduled = row.get("scheduled_staff")
            sched_val = None if scheduled is None or pd.isna(scheduled) else float(scheduled)
            gap = round(rec_staff - sched_val, 2) if sched_val is not None else None
            out.append({
                "branch_id": str(row.get("branch_id", "CN01")),
                "hour": int(row.get("hour", 12)),
                "predicted_staff": round(float(pred), 2),
                "recommended_staff": rec_staff,
                "scheduled_staff": sched_val,
                "staff_gap": gap,
                "status": (
                    "understaffed" if gap is not None and gap > 0.5
                    else ("overstaffed" if gap is not None and gap < -0.5 else "balanced")
                ) if gap is not None else "forecast",
            })
        return out

    def list_staffing(self, branch_id: str = "CN01", split: str = "test", limit: int = 32) -> Dict[str, Any]:
        raw_df = load_feature_table(self.data_dir, "features_staffing_hourly")
        df = prepare_staffing_frame(raw_df)
        sub = df[(df["branch_id"] == branch_id)]
        if split and "split" in sub.columns:
            sub_split = sub[sub["split"] == split]
            if not sub_split.empty:
                sub = sub_split
        sub = sub.sort_values(["date", "hour"]).tail(limit).reset_index(drop=True)
        preds = self.forecast_staffing(sub.to_dict("records"))
        rows = []
        for row, pred in zip(sub.to_dict("records"), preds):
            dt = row.get("date")
            rows.append({
                "date": dt.strftime("%Y-%m-%d") if hasattr(dt, "strftime") else str(dt or ""),
                "is_rain": int(row.get("is_rain", 0)),
                "is_holiday": int(row.get("is_holiday", 0)),
                "actual_required_staff_est": int(row["required_staff_est"]) if "required_staff_est" in row and not pd.isna(row["required_staff_est"]) else None,
                **pred,
            })
        return {
            "branch_id": branch_id,
            "total_slots": len(rows),
            "understaffed_slots": sum(1 for item in rows if item["status"] == "understaffed"),
            "rows": rows,
        }
