#!/usr/bin/env bash
# End-to-end Vaultfall + OnlineResume build, local-LLM GitHub refresh, prerender, and VPS deploy script.
#
# Usage:
#   ./scripts/deploy-vaultfall.sh                 # Full build, LLM refresh (if server up), prerender, deploy to scottjguyton.dev
#   ./scripts/deploy-vaultfall.sh --build-only    # Build & prerender dist/ without rsync
#   ./scripts/deploy-vaultfall.sh --dry-run       # Preview rsync changes without modifying VPS
#   ./scripts/deploy-vaultfall.sh --skip-llm      # Skip local LLM GitHub summary refresh
#   LLM_BASE=http://localhost:11434 ./scripts/deploy-vaultfall.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DUNGEON_DIR="${DUNGEON_DIR:-$ROOT/../dungeon_crawler}"
DEPLOY_HOST="${DEPLOY_HOST:-}"
DEPLOY_HOST_YGG="${DEPLOY_HOST_YGG:-scottjguyton-ygg}"
DEPLOY_HOST_FALLBACK="${DEPLOY_HOST_FALLBACK:-root@198.44.29.84}"
DEPLOY_DIR="${DEPLOY_DIR:-/var/www/online-resume}"
DEPLOY_RELOAD="${DEPLOY_RELOAD:-}"
LLM_BASE="${LLM_BASE:-}"
LLM_MODEL="${LLM_MODEL:-}"
BUILD_ONLY=0
DRY_RUN=0
SKIP_LLM=0

for arg in "$@"; do
    case "$arg" in
        --build-only) BUILD_ONLY=1 ;;
        --dry-run) DRY_RUN=1 ;;
        --skip-llm) SKIP_LLM=1 ;;
        *) echo "Unknown option: $arg" >&2; exit 2 ;;
    esac
done

echo "==> [1/6] Building & testing Limbo Vaultfall ($DUNGEON_DIR)"
if [ -d "$DUNGEON_DIR" ]; then
    (cd "$DUNGEON_DIR" && make && make check)
    cp "$DUNGEON_DIR/build/root/dis/vault/vaultfall.dis" "$ROOT/OnlineResume/wwwroot/dis/vault/vaultfall.dis"
    cp "$DUNGEON_DIR/build/root/dis/lib/vault/"*.dis "$ROOT/OnlineResume/wwwroot/dis/lib/vault/"
    cp "$DUNGEON_DIR/data/"*.tab "$ROOT/OnlineResume/wwwroot/data/vaultfall/"
else
    echo "    (Skipping Limbo rebuild — $DUNGEON_DIR not present, using committed .dis/.tab assets)"
fi

echo "==> [2/6] Syntax-checking WebGPU / NeDO / BGM / VFX / LLM JavaScript"
for f in \
    "$ROOT/OnlineResume/wwwroot/webgpu/webgpu3d.js" \
    "$ROOT/OnlineResume/wwwroot/webgpu/spell-vfx.js" \
    "$ROOT/OnlineResume/wwwroot/webgpu/battle-overlay.js" \
    "$ROOT/OnlineResume/wwwroot/webgpu/nedo-cloth.js" \
    "$ROOT/OnlineResume/wwwroot/webgpu/nes-bgm.js" \
    "$ROOT/OnlineResume/wwwroot/js/vault-npc-llm.js" \
    "$ROOT/OnlineResume/wwwroot/js/vault-npc-worker.js"; do
    node --check "$f"
done

echo "==> [3/6] Refreshing GitHub snapshot & local-LLM summaries (if local LLM is reachable)"
if [ "$SKIP_LLM" = "0" ]; then
    DETECTED_LLM="$LLM_BASE"
    if [ -z "$DETECTED_LLM" ]; then
        for candidate in "http://localhost:8080" "http://localhost:11434"; do
            if curl -sf --max-time 3 "${candidate}/v1/models" >/dev/null 2>&1; then
                DETECTED_LLM="$candidate"
                break
            fi
        done
    elif ! curl -sf --max-time 3 "${DETECTED_LLM}/v1/models" >/dev/null 2>&1; then
        DETECTED_LLM=""
    fi

    if [ -n "$DETECTED_LLM" ]; then
        echo "    Found local LLM at $DETECTED_LLM — refreshing GitHub data & summaries..."
        LLM_ARGS=("--GitHub:LlmBase=$DETECTED_LLM")
        if [ -n "$LLM_MODEL" ]; then
            LLM_ARGS+=("--GitHub:Model=$LLM_MODEL")
        fi
        dotnet run --project "$ROOT/OnlineResume/OnlineResume.csproj" -c Release -- --refresh-github "${LLM_ARGS[@]}" || echo "    Warning: --refresh-github failed; keeping existing github.tab"
        dotnet run --project "$ROOT/OnlineResume/OnlineResume.csproj" -c Release -- --refresh-github-summary "${LLM_ARGS[@]}" || echo "    Warning: --refresh-github-summary failed; keeping existing github-summary.json"
    else
        echo "    (No local LLM listening on :8080 or :11434 — skipping summary refresh and using committed data)"
    fi
else
    echo "    (--skip-llm set — skipping local LLM summary refresh)"
fi

echo "==> [4/6] Publishing Release"
dotnet publish "$ROOT/OnlineResume/OnlineResume.csproj" -c Release --nologo

echo "==> [5/6] Prerendering static site -> $ROOT/dist"
dotnet "$ROOT/OnlineResume/bin/Release/net10.0/publish/OnlineResume.dll" --prerender "$ROOT/dist"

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

echo "==> [6/6] Syncing $ROOT/dist/ -> $DEPLOY_HOST:$DEPLOY_DIR/"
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
