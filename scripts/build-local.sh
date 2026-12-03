#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

if [ ! -d web/node_modules ]; then
    echo "build: web/node_modules is missing; run (cd web && npm ci)" >&2
    exit 1
fi

(cd web && npm run check:ts && npm run build:ts && npm run check:wada && npm run build:wada && npm run test:ts)

dotnet build OnlineResume.sln -c Release -warnaserror '-p:WarningsNotAsErrors=CA2000%3BCS8602'
dotnet publish OnlineResume.Client/OnlineResume.Client.csproj -c Release
dotnet test --solution OnlineResume.sln -c Release
dotnet publish OnlineResume/OnlineResume.csproj -c Release
dotnet OnlineResume/bin/Release/net10.0/publish/OnlineResume.dll --prerender dist
bash scripts/audit-dist.sh

printf '\nLocal build passed. Static site is in %s/dist\n' "$root"
