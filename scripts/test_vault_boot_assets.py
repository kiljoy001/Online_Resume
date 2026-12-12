#!/usr/bin/env python3
"""Boot-asset integrity test for the Vaultfall page.

The vault page boots Blazor WebAssembly from a fingerprinted
resource-collection file named in its persisted component state.
The boot loader fetches the fingerprinted _framework assets and
checks each sha256 integrity value; scripts and game data are
fetched by plain name. This test checks the same set, so a black
screen caused by missing or stale boot assets fails here first.

Usage:
    test_vault_boot_assets.py [--live BASE_URL] [DIST_DIR]

Default: check the local DIST_DIR (Online_Resume/dist).
With --live: fetch the page and assets from BASE_URL instead.
Exit 0 when every boot asset is present and intact, else 1.
"""

import base64
import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGE = "vault/index.html"
STATE_RE = re.compile(r"Blazor-WebAssembly-Component-State:([A-Za-z0-9+/=]+)-->")


def collection_name(page_html: str) -> str:
    match = STATE_RE.search(page_html)
    if not match:
        raise SystemExit("FAIL: no persisted component state in vault page")
    state = json.loads(base64.b64decode(match.group(1)))
    for value in state.values():
        try:
            text = base64.b64decode(value).decode("utf-8")
        except Exception:
            continue
        found = re.search(r"_framework/resource-collection\.[A-Za-z0-9_-]+\.js", text)
        if found:
            return found.group(0)
    raise SystemExit("FAIL: no resource-collection reference in vault page")


def parse_collection(text: str):
    start = text.index("[")
    end = text.rindex("]") + 1
    assets = json.loads(text[start:end])
    wanted = []
    for asset in assets:
        props = {p["Name"]: p["Value"] for p in asset.get("Properties", [])}
        wanted.append((asset["Url"], props.get("integrity", ""),
                       props.get("label")))
    return wanted


def sha256_b64(data: bytes) -> str:
    return "sha256-" + base64.b64encode(hashlib.sha256(data).digest()).decode()


def main() -> int:
    args = sys.argv[1:]
    live = None
    if args[:1] == ["--live"]:
        live = args[1].rstrip("/")
        args = args[2:]
    dist = Path(args[0]) if args else ROOT / "dist"

    if live:
        page_html = fetch(f"{live}/vault/").decode("utf-8")
        name = collection_name(page_html)
        collection = fetch(f"{live}/{name}").decode("utf-8")
        get = lambda url: fetch(f"{live}/{url}")
    else:
        page_html = (dist / PAGE).read_text(encoding="utf-8")
        name = collection_name(page_html)
        collection = (dist / name).read_text(encoding="utf-8")
        get = lambda url: read_local(dist, url)

    failures = []
    checked = 0
    for url, integrity, label in parse_collection(collection):
        # The boot loader loads assemblies by their fingerprinted
        # name (the label is the plain name). Plain names and
        # fingerprinted static files are not boot requests: scripts
        # and game data are fetched by plain name instead.
        if label is None or not url.startswith("_framework/"):
            continue
        if not url.endswith((".wasm", ".wasm.br", ".wasm.gz")):
            continue
        try:
            data = get(url)
        except Exception as error:
            failures.append(f"missing {url}: {error}")
            continue
        checked += 1
        if integrity and sha256_b64(data) != integrity:
            failures.append(f"integrity mismatch {url}")

    for boot in ("_framework/blazor.web.js", "_framework/dotnet.js",
                 "dis/vault/vaultfall.dis", "data/vaultfall/enemies.tab"):
        try:
            get(boot)
            checked += 1
        except Exception as error:
            failures.append(f"missing {boot}: {error}")

    print(f"collection: {name}")
    print(f"checked: {checked} assets")
    if failures:
        for failure in failures[:40]:
            print("FAIL", failure)
        print(f"result: FAIL ({len(failures)} failures)")
        return 1
    print("result: PASS")
    return 0


def read_local(dist: Path, url: str) -> bytes:
    path = dist / url
    if not path.is_file():
        raise FileNotFoundError(url)
    return path.read_bytes()


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=30) as response:
        if response.status != 200:
            raise RuntimeError(f"HTTP {response.status}")
        return response.read()


if __name__ == "__main__":
    raise SystemExit(main())
