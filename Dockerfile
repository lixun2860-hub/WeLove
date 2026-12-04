FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-media.txt ./
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/python -m pip install --no-cache-dir -r requirements-media.txt

# Source allowlist: no real photos, Live clips, credentials, backups or runtime data.
COPY package.json index.html login.html login.css styles.css favicon.svg ./
COPY js/ ./js/
COPY server/ ./server/
COPY assets/*.css assets/*.txt ./assets/
COPY scripts/cloud-start.mjs scripts/convert-media.py scripts/photo_metadata.py scripts/restore-archive.mjs scripts/restore-archive.py ./scripts/

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=10000 \
    PRIVATE_DIR=/var/data/private \
    PYTHON_PATH=/opt/venv/bin/python \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    PATH=/opt/venv/bin:$PATH

EXPOSE 10000
CMD ["node", "scripts/cloud-start.mjs"]
