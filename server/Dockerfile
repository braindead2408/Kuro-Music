# ==============================================================================
# Stage 1: Builder — compile wheels & install Python dependencies into /opt/venv
# ==============================================================================
FROM python:3.12-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libffi-dev \
    libjpeg62-turbo-dev \
    zlib1g-dev \
    libwebp-dev \
    && rm -rf /var/lib/apt/lists/*

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

WORKDIR /build
COPY requirements.txt .
RUN pip install --upgrade pip && pip install -r requirements.txt

# ==============================================================================
# Stage 2: Runtime — slim image with ffmpeg, yt-dlp (in venv), and app code
# ==============================================================================
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    PORT=2000 \
    MUSIC_DIR=/music \
    CONFIG_DIR=/config \
    DOWNLOADS_DIR=/downloads

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    libwebp7 \
    libjpeg62-turbo \
    && rm -rf /var/lib/apt/lists/*

# Copy pre-built virtual environment (includes fastapi, yt-dlp, ytmusicapi, etc.)
COPY --from=builder /opt/venv /opt/venv

# Create non-root user and persistent mount points
RUN groupadd --gid 1000 kuro \
    && useradd --uid 1000 --gid 1000 --create-home --shell /bin/bash kuro \
    && mkdir -p /app /music /music/downloads /config /config/covers /downloads \
    && chown -R kuro:kuro /app /music /config /downloads

WORKDIR /app
COPY --chown=kuro:kuro app ./app
COPY --chown=kuro:kuro pyproject.toml .

USER kuro

VOLUME ["/music", "/config", "/downloads"]
EXPOSE 2000

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-2000} --proxy-headers --forwarded-allow-ips='*'"]
