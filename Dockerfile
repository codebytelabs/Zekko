FROM rust:1.87-slim-bookworm AS builder

RUN apt-get update && apt-get install -y \
    pkg-config \
    libssl-dev \
    cmake \
    clang \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build

COPY Cargo.toml Cargo.lock ./
COPY crates/ ./crates/

RUN cargo build --release --workspace --features "persistent" \
    --bin zekko-node \
    --bin zekko-cli

FROM debian:bookworm-slim

# Runtime deps only: ca-certificates for outbound TLS (Grafana/Prometheus
# clients are separate), curl for the in-container healthcheck. jq is a
# build-time convenience — it stays out of the runtime image to shrink the
# attack surface on a container that holds the ledger.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /data /app

COPY --from=builder /build/target/release/zekko-node /app/
COPY --from=builder /build/target/release/zekko-cli /app/

ENV PATH="/app:${PATH}"

EXPOSE 26657

VOLUME ["/data"]

ENTRYPOINT ["zekko-node"]
CMD ["run", "--validators", "3", "--block-time-ms", "3000", "--rpc", "0.0.0.0:26657", "--data-dir", "/data", "--epoch-length", "100"]
