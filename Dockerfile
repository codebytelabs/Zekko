# syntax=docker/dockerfile:1.7
# SPDX-License-Identifier: MIT OR Apache-2.0
#
# Multi-stage production Dockerfile for Zekko PQ Custody & Migration Kit.
# Targets:
#   - scanner    : Minimal non-root CLI image running `zekko-scan`
#   - playground : Hardened non-root Nginx serving the pure-Rust FIPS 204 WASM playground on :8080

# ---------------------------------------------------------------------------
# Shared Rust workspace base (MSRV >= 1.87, Cargo.lock v4)
# ---------------------------------------------------------------------------
FROM rust:1.100.1-bookworm AS rust-base

WORKDIR /build

# Copy workspace manifests & crate sources
COPY Cargo.toml Cargo.lock ./
COPY crates/ ./crates/

# ---------------------------------------------------------------------------
# Stage 1a: Build release `zekko-scan` binary
# ---------------------------------------------------------------------------
FROM rust-base AS scanner-builder

RUN cargo build --release --locked -p zekko-scan \
    && strip /build/target/release/zekko-scan

# ---------------------------------------------------------------------------
# Target 1: `scanner` — minimal non-root runtime image for `zekko-scan`
# ---------------------------------------------------------------------------
FROM debian:bookworm-slim AS scanner

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home --shell /usr/sbin/nologin zekko \
    && mkdir -p /workspace \
    && chown zekko:zekko /workspace

COPY --from=scanner-builder --chmod=0555 /build/target/release/zekko-scan /usr/local/bin/zekko-scan

USER zekko
WORKDIR /workspace

ENTRYPOINT ["zekko-scan"]
CMD ["--help"]

# ---------------------------------------------------------------------------
# Stage 2a: Compile `zekko-wasm` from source to wasm32-unknown-unknown
# ---------------------------------------------------------------------------
FROM rust-base AS wasm-builder

ARG WASM_BINDGEN_VERSION=0.2.130

RUN rustup target add wasm32-unknown-unknown \
    && cargo install --locked wasm-bindgen-cli --version "${WASM_BINDGEN_VERSION}" \
    && cargo build --release --locked --target wasm32-unknown-unknown -p zekko-wasm \
    && mkdir -p /out/wasm /out/wasm-node \
    && wasm-bindgen --target bundler --out-dir /out/wasm /build/target/wasm32-unknown-unknown/release/zekko_wasm.wasm \
    && wasm-bindgen --target nodejs --out-dir /out/wasm-node /build/target/wasm32-unknown-unknown/release/zekko_wasm.wasm \
    && printf '{"type":"commonjs"}\n' > /out/wasm-node/package.json

# ---------------------------------------------------------------------------
# Stage 2b: Build `@zekko/pq-sdk` and `@zekko/pq-playground` static bundle
# ---------------------------------------------------------------------------
FROM node:22-alpine AS playground-builder

WORKDIR /build

# 1. Build @zekko/pq-sdk
COPY packages/pq-sdk/package.json packages/pq-sdk/package-lock.json packages/pq-sdk/tsconfig.json ./packages/pq-sdk/
COPY packages/pq-sdk/src/ ./packages/pq-sdk/src/
COPY --from=wasm-builder /out/wasm ./packages/pq-sdk/wasm
COPY --from=wasm-builder /out/wasm-node ./packages/pq-sdk/wasm-node

WORKDIR /build/packages/pq-sdk
RUN npm ci && npm run build

# 2. Build @zekko/pq-playground
WORKDIR /build
COPY apps/pq-playground/package.json apps/pq-playground/package-lock.json ./apps/pq-playground/

WORKDIR /build/apps/pq-playground
RUN npm ci

COPY apps/pq-playground/index.html apps/pq-playground/tsconfig.json apps/pq-playground/vite.config.ts ./
COPY apps/pq-playground/src/ ./src/
RUN npm run build

# ---------------------------------------------------------------------------
# Target 2: `playground` — hardened non-root Nginx serving WASM playground on :8080
# ---------------------------------------------------------------------------
FROM nginx:1.27-alpine AS playground

RUN rm -f /etc/nginx/conf.d/default.conf

COPY --chmod=0444 <<'EOF' /etc/nginx/nginx.conf
worker_processes auto;
pid /tmp/nginx.pid;
error_log /dev/stderr warn;

events {
    worker_connections 1024;
}

http {
    include       /etc/nginx/mime.types;
    default_type  application/octet-stream;

    server_tokens off;
    sendfile      on;
    tcp_nopush    on;
    keepalive_timeout 65;

    client_body_temp_path /tmp/client_temp;
    proxy_temp_path       /tmp/proxy_temp;
    fastcgi_temp_path     /tmp/fastcgi_temp;
    uwsgi_temp_path       /tmp/uwsgi_temp;
    scgi_temp_path        /tmp/scgi_temp;

    access_log /dev/stdout;

    gzip on;
    gzip_types text/plain text/css application/javascript application/json application/wasm image/svg+xml;

    include /etc/nginx/conf.d/*.conf;
}
EOF

COPY --chmod=0444 <<'EOF' /etc/nginx/security-headers.inc
add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "no-referrer" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Cross-Origin-Resource-Policy "same-origin" always;
EOF

COPY --chmod=0444 <<'EOF' /etc/nginx/conf.d/playground.conf
server {
    listen 8080;
    listen [::]:8080;
    server_name _;

    root /usr/share/nginx/html;
    index index.html;

    include /etc/nginx/security-headers.inc;

    location ~* \.wasm$ {
        types { application/wasm wasm; }
        default_type application/wasm;
        include /etc/nginx/security-headers.inc;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
    }

    location /assets/ {
        include /etc/nginx/security-headers.inc;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
EOF

COPY --from=playground-builder --chown=nginx:nginx /build/apps/pq-playground/dist/ /usr/share/nginx/html/

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1

USER nginx
CMD ["nginx", "-g", "daemon off;"]
