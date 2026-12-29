#!/usr/bin/env bash
# End-to-end Vaultfall + OnlineResume build, prerender, and VPS deploy script.
#
# Usage:
#   ./scripts/deploy-vaultfall.sh                 # Full build, prerender, deploy to scottjguyton.dev
#   ./scripts/deploy-vaultfall.sh --build-only    # Build & prerender dist/ without rsync
#   ./scripts/deploy-vaultfall.sh --dry-run       # Preview rsync changes without modifying VPS
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DUNGEON_DIR="${DUNGEON_DIR:-$ROOT/../dungeon_crawler}"
DEPLOY_HOST="${DEPLOY_HOST:-}"
DEPLOY_HOST_YGG="${DEPLOY_HOST_YGG:-scottjguyton-ygg}"
DEPLOY_HOST_FALLBACK="${DEPLOY_HOST_FALLBACK:-root@198.44.29.84}"
DEPLOY_DIR="${DEPLOY_DIR:-/var/www/online-resume}"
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

echo "==> [1/6] Building & testing Limbo Vaultfall ($DUNGEON_DIR)"
if [ -d "$DUNGEON_DIR" ]; then
    (cd "$DUNGEON_DIR" && make && make check)
    cp "$DUNGEON_DIR/build/root/dis/vault/vaultfall.dis" "$ROOT/OnlineResume/wwwroot/dis/vault/vaultfall.dis"
    cp "$DUNGEON_DIR/build/root/dis/lib/vault/"*.dis "$ROOT/OnlineResume/wwwroot/dis/lib/vault/"
    # /vault/c runs the same source compiled for the 32-bit C machine.
    (cd "$DUNGEON_DIR" && make dis32)
    cp "$DUNGEON_DIR/build/dis32/vaultfall.dis" "$ROOT/OnlineResume/wwwroot/dis/vault32/vaultfall.dis"
    cp "$DUNGEON_DIR/build/dis32/lib/"*.dis "$ROOT/OnlineResume/wwwroot/dis/vault32/lib/"
    cp "$DUNGEON_DIR/data/"*.tab "$DUNGEON_DIR/data/"*.bin "$ROOT/OnlineResume/wwwroot/data/vaultfall/"
else
    echo "    (Skipping Limbo rebuild — $DUNGEON_DIR not present, using committed .dis/.tab assets)"
fi

echo "==> [2/6] Syntax-checking WebGPU / NeDO / BGM / VFX / LLM JavaScript"
for f in "$ROOT/OnlineResume/wwwroot/webgpu/"*.js "$ROOT/OnlineResume/wwwroot/js/vault-"*.js; do
    node --check "$f"
done

echo "==> [3/5] Publishing Release"
dotnet publish "$ROOT/OnlineResume/OnlineResume.csproj" -c Release --nologo

echo "==> [4/5] Prerendering static site -> $ROOT/dist"
dotnet "$ROOT/OnlineResume/bin/Release/net10.0/publish/OnlineResume.dll" --prerender "$ROOT/dist"

# The server sends FILE.gz for FILE to a browser that takes gzip
# (gzip_static), but the publish compresses only the web's own kinds.
echo "==> Compressing the game's modules, tables and models"
find "$ROOT/dist/dis" "$ROOT/dist/data" "$ROOT/dist/webgpu" -type f \
    \( -name '*.dis' -o -name '*.tab' -o -name '*.bin' \) -print0 |
    xargs -0 -r -P 4 -n 16 gzip -9 -n -k -f

if [ "$BUILD_ONLY" = "1" ]; then
    echo "==> Build-only complete. Static site is in $ROOT/dist"
    exit 0
fi

if [ -z "$DEPLOY_HOST" ]; then
    if ssh -o BatchMode=yes -o ConnectTimeout=4 "$DEPLOY_HOST_YGG" true >/dev/null 2>&1; then
        DEPLOY_HOST="$DEPLOY_HOST_YGG"
    else
        DEPLOY_HOST="$DEPLOY_HOST_FALLBACK"
    fi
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
