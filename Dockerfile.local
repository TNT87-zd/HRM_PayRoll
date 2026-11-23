FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HRM_DATA_DIR=/app/data \
    HRM_STORAGE_DIR=/app/data/private

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    sqlite3 \
  && rm -rf /var/lib/apt/lists/*

COPY app/backend/requirements.txt /app/app/backend/requirements.txt
RUN python -m pip install --upgrade pip \
  && python -m pip install -r /app/app/backend/requirements.txt

COPY app /app/app
COPY data /app/data
COPY models /app/models

RUN mkdir -p /app/data/private/backups /app/models/liveness /app/models/mediapipe /app/models/insightface \
  && useradd --create-home --shell /bin/bash appuser \
  && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/api/health || exit 1

CMD ["python", "-m", "uvicorn", "main:app", "--app-dir", "app/backend/src", "--host", "0.0.0.0", "--port", "8000"]
