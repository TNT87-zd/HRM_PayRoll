"""Train and evaluate the 3 HRM ML models into models/ml/.

Usage:
  .venv/bin/python app/backend/scripts/train_ml_models.py
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from config import Settings
from ml.train_models import train_all_models


def main() -> None:
    settings = Settings()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=settings.data_dir)
    parser.add_argument("--out-dir", type=Path, default=settings.ml_models_dir)
    args = parser.parse_args()
    report = train_all_models(args.data_dir, args.out_dir)
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
