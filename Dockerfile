FROM node:22-bookworm-slim AS web-build
WORKDIR /web
COPY app/web/package.json app/web/package-lock.json ./
RUN npm ci
COPY app/web ./
RUN npm run build

FROM python:3.12-slim-bookworm

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY app/backend/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt

COPY app/backend/src ./app/backend/src
COPY app/backend/scripts/setup_face_assets.py app/backend/scripts/bootstrap_shared_manager.py ./app/backend/scripts/
COPY app/frontend ./app/frontend
COPY --from=web-build /web/dist ./app/web/dist
COPY data/clean/branches.csv data/clean/devices.csv data/clean/shifts.csv ./data/clean/

RUN python app/backend/scripts/setup_face_assets.py \
    && useradd --create-home --uid 10001 hrm \
    && mkdir -p /app/data/private /app/data/reports /app/models/insightface/models/buffalo_l /app/models/liveness /app/models/ml \
    && chown -R hrm:hrm /app/data /app/models

USER hrm
CMD ["python", "-m", "uvicorn", "main:app", "--app-dir", "app/backend/src", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips=*"]
