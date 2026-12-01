#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

dotnet build OnlineResume.sln -c Release -warnaserror
dotnet test --solution OnlineResume.sln -c Release
dotnet run --project OnlineResume -c Release -- --prerender dist
bash scripts/audit-dist.sh

printf '\nLocal build passed. Static site is in %s/dist\n' "$root"
