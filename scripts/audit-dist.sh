#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

if [ ! -d dist ]; then
    echo "audit: dist/ is missing; run the prerender first" >&2
    exit 1
fi

required=(
    index.html
    404.html
    robots.txt
    site.css
    css/wada-themes.css
    data/wada-themes.json
    js/theme.js
    api/resume.json
    projects/index.html
    github/index.html
    9p/index.html
)

for path in "${required[@]}"; do
    if [ ! -f "dist/$path" ]; then
        echo "audit: missing dist/$path" >&2
        exit 1
    fi
done

while IFS= read -r file; do
    if grep -q 'mailto:' "$file"; then
        echo "audit: possible email found in $file" >&2
        exit 1
    fi

    if grep -qE '(^|[^0-9])(\([0-9]{3}\)[ .-]?[0-9]{3}[.-][0-9]{4}|[0-9]{3}[.-][0-9]{3}[.-][0-9]{4}|[0-9]{3}[-.][0-9]{4})([^0-9]|$)' "$file"; then
        echo "audit: possible phone number found in $file" >&2
        exit 1
    fi

    if grep -qE '[0-9]{1,6}[[:space:]]+[A-Za-z0-9.'"'"'-]+([[:space:]]+[A-Za-z0-9.'"'"'-]+){0,3}[[:space:]]+(Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl)\b' "$file"; then
        echo "audit: possible street address found in $file" >&2
        exit 1
    fi
done < <(find dist -type f \( -name '*.html' -o -name '*.json' -o -name '*.tab' -o -name '*.txt' -o -name '*.xml' \) | sort)

while IFS= read -r file; do
    if ! grep -q '<html lang="en"' "$file"; then
        echo "audit: $file is missing lang=en" >&2
        exit 1
    fi

    if ! grep -q '<title>' "$file"; then
        echo "audit: $file is missing a title" >&2
        exit 1
    fi

    if [ "$(grep -o '<h1' "$file" | wc -l | tr -d ' ')" -ne 1 ]; then
        echo "audit: $file must have exactly one h1" >&2
        exit 1
    fi

    if ! grep -q 'href="#main"' "$file"; then
        echo "audit: $file is missing the skip link" >&2
        exit 1
    fi

    if ! grep -q 'id="main"' "$file"; then
        echo "audit: $file is missing main#main" >&2
        exit 1
    fi

    if ! grep -q 'name="viewport"' "$file"; then
        echo "audit: $file is missing the viewport meta tag" >&2
        exit 1
    fi

    if ! grep -q 'aria-label="Primary"' "$file"; then
        echo "audit: $file is missing the primary nav label" >&2
        exit 1
    fi

    if [ "$(basename "$(dirname "$file")")/$(basename "$file")" != "9p/index.html" ] && grep -q 'blazor.web.js' "$file"; then
        echo "audit: interactive Blazor script found in $file" >&2
        exit 1
    fi
done < <(find dist -name '*.html' -type f | sort)

printf 'audit: dist/ passed contact and accessibility checks\n'
