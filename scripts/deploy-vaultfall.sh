#!/usr/bin/env bash
# End-to-end Vaultfall + OnlineResume build, test, prerender, and VPS deploy script.
#
# Usage:
#   DEPLOY_HOST=rentonsoftworks-lan DEPLOY_DIR=/var/www/scottjguyton.dev ./scripts/deploy-vaultfall.sh
#   ./scripts/deploy-vaultfall.sh --build-only     # Build, test, and prerender dist/ without rsync
#   ./scripts/deploy-vaultfall.sh --dry-run        # Preview rsync changes without modifying VPS
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DUNGEON_DIR="${DUNGEON_DIR:-$ROOT/../dungeon_crawler}"
DEPLOY_HOST="${DEPLOY_HOST:-rentonsoftworks-lan}"
DEPLOY_DIR="${DEPLOY_DIR:-}"
DEPLOY_RELOAD="${DEPLOY_RELOAD:-}"
BUILD_ONLY=0
DRY_RUN=0

for arg in "$@"; do
    case "$arg" in
        --build-only) BUILD_ONLY=1 ;;
        --dry-run) DRY_RUN=1 ;;
        *) echo "Unknown option: $arg" >&2; exit 2 ;;
    esac
done

echo "==> [1/5] Building & testing Limbo Vaultfall ($DUNGEON_DIR)"
if [ -d "$DUNGEON_DIR" ]; then
    (cd "$DUNGEON_DIR" && make && make check)
    cp "$DUNGEON_DIR/build/root/dis/vault/vaultfall.dis" "$ROOT/OnlineResume/wwwroot/dis/vault/vaultfall.dis"
    cp "$DUNGEON_DIR/build/root/dis/lib/vault/"*.dis "$ROOT/OnlineResume/wwwroot/dis/lib/vault/"
    cp "$DUNGEON_DIR/data/"*.tab "$ROOT/OnlineResume/wwwroot/data/vaultfall/"
else
    echo "    (Skipping Limbo rebuild — $DUNGEON_DIR not present, using committed .dis/.tab assets)"
fi

echo "==> [2/5] Syntax-checking WebGPU / NeDO / BGM / LLM JavaScript"
for f in \
    "$ROOT/OnlineResume/wwwroot/webgpu/webgpu3d.js" \
    "$ROOT/OnlineResume/wwwroot/webgpu/nedo-cloth.js" \
    "$ROOT/OnlineResume/wwwroot/webgpu/nes-bgm.js" \
    "$ROOT/OnlineResume/wwwroot/js/vault-npc-llm.js" \
    "$ROOT/OnlineResume/wwwroot/js/vault-npc-worker.js"; do
    node --check "$f"
done

echo "==> [3/5] Running OnlineResume.Tests"
dotnet run --project "$ROOT/OnlineResume.Tests/OnlineResume.Tests.csproj"

echo "==> [4/5] Publishing Release & prerendering static site -> $ROOT/dist"
dotnet publish "$ROOT/OnlineResume/OnlineResume.csproj" -c Release
dotnet "$ROOT/OnlineResume/bin/Release/net10.0/publish/OnlineResume.dll" --prerender "$ROOT/dist"

if [ "$BUILD_ONLY" = "1" ]; then
    echo "==> Build-only complete. Static site is in $ROOT/dist"
    exit 0
fi

if [ -z "$DEPLOY_DIR" ]; then
    echo "Set DEPLOY_DIR (e.g. DEPLOY_DIR=/var/www/scottjguyton.dev) to deploy to $DEPLOY_HOST." >&2
    echo "Static site is built and ready in: $ROOT/dist"
    exit 0
fi

echo "==> [5/5] Syncing $ROOT/dist/ -> $DEPLOY_HOST:$DEPLOY_DIR/"
RSYNC_FLAGS=(-avz --delete --checksum)
if [ "$DRY_RUN" = "1" ]; then
    RSYNC_FLAGS+=(--dry-run)
fi
rsync "${RSYNC_FLAGS[@]}" "$ROOT/dist/" "${DEPLOY_HOST}:${DEPLOY_DIR}/"

if [ -n "$DEPLOY_RELOAD" ] && [ "$DRY_RUN" = "0" ]; then
    echo "==> Reloading remote service on $DEPLOY_HOST"
    ssh "$DEPLOY_HOST" "$DEPLOY_RELOAD"
fi

echo "==> Deploy complete!"
