FROM python:3.11-slim AS rust-builder

RUN apt-get update && \
    apt-get install -y --no-install-recommends curl build-essential pkg-config ca-certificates && \
    rm -rf /var/lib/apt/lists/* && \
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal && \
    pip install --no-cache-dir maturin

ENV PATH="/root/.cargo/bin:${PATH}"
WORKDIR /build/spectral-rs
COPY engines/spectral-rs /build/spectral-rs
RUN maturin build --release --out /wheels

FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates libgomp1 && \
    rm -rf /var/lib/apt/lists/*

# Preserve repository layout (/app/configs and /app/services/api) so config paths resolve identically.
WORKDIR /app/services/api

COPY configs /app/configs
COPY services/api/pyproject.toml /app/services/api/pyproject.toml

RUN mkdir -p /app/services/api/app && \
    touch /app/services/api/app/__init__.py && \
    pip install --no-cache-dir --upgrade pip setuptools wheel && \
    pip install --no-cache-dir --no-build-isolation . && \
    rm -rf /app/services/api/app

COPY services/api/app /app/services/api/app
RUN pip install --no-cache-dir --no-deps --no-build-isolation .

RUN apt-get update && \
    apt-get install -y --no-install-recommends libexpat1 && \
    rm -rf /var/lib/apt/lists/*

COPY --from=rust-builder /wheels /tmp/wheels
RUN pip install --no-cache-dir --no-deps /tmp/wheels/*.whl && rm -rf /tmp/wheels

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
