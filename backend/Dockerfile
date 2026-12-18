# CivicAI API image (ASGI: REST + WebSockets). Used by docker-compose.yml for the "api" and "worker" services.
#   docker build -t civicai-api backend
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# libgl / glib: OpenCV runtime libraries (opencv-python-headless still needs glib)
RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 libgomp1 curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt requirements-deploy.txt ./
RUN pip install -r requirements-deploy.txt

COPY . .
RUN useradd --create-home --uid 10001 civicai \
    && mkdir -p /app/media /app/staticfiles \
    && chown -R civicai /app/media /app/staticfiles
USER civicai

RUN SECRET_KEY=build-only python manage.py collectstatic --noinput

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8000/api/health/ || exit 1

# daphne serves HTTP and WebSockets from one port.
CMD ["daphne", "-b", "0.0.0.0", "-p", "8000", "--proxy-headers", "config.asgi:application"]
