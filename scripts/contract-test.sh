#!/usr/bin/env bash
# Tests our sync and send code against a real Open WebUI server in Docker.
# Usage: scripts/contract-test.sh [version]   e.g. scripts/contract-test.sh v0.6.30
set -euo pipefail
cd "$(dirname "$0")/.."

version="${1:-v0.14.3}"
port="${OWUI_PORT:-18080}"
stub_port="${STUB_PORT:-18081}"
name="owui-contract-$port"

STUB_PORT="$stub_port" node contract/stub-model.js &
stub=$!
cleanup() {
  kill "$stub" 2>/dev/null && wait "$stub" 2>/dev/null || true
  docker rm -f "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker run -d --name "$name" -p "127.0.0.1:$port:8080" \
  --add-host host.docker.internal:host-gateway \
  -e OPENAI_API_BASE_URL="http://host.docker.internal:$stub_port/v1" \
  -e OPENAI_API_KEY=stub -e ENABLE_OLLAMA_API=false -e OFFLINE_MODE=true \
  -e WEBUI_SECRET_KEY=contract-test -e ENABLE_BROWSER_SESSION_BINDING=false \
  "ghcr.io/open-webui/open-webui:$version-slim" >/dev/null

for _ in $(seq 120); do
  curl -sf "http://127.0.0.1:$port/health" >/dev/null && ready=1 && break
  sleep 1
done
if [ -z "${ready:-}" ]; then
  docker logs --tail 50 "$name"
  echo "Open WebUI $version did not start" >&2
  exit 1
fi

export OWUI_URL="http://127.0.0.1:$port"
# puppeteer-core is ESM only, which Jest can't load, so the page checks use Node's test runner.
page_checks() {
  npx esbuild contract/page.contract.ts --bundle --platform=node --format=esm \
    --packages=external --outfile="contract/.build/page.$port.mjs" --log-level=warning
  node --test --test-timeout=60000 "contract/.build/page.$port.mjs"
}
if ! { npx jest -c jest.config.contract.js && page_checks; }; then
  docker logs --tail 60 "$name"
  exit 1
fi
