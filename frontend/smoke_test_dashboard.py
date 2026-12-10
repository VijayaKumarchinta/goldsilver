#!/usr/bin/env python3
"""Live smoke test for the deployed Bullion Desk dashboard.

The check deliberately tests the deployed page, not a committed bundle:

1. index.html returns 200 and references hashed JS/CSS assets.
2. Every referenced asset, plus the dynamically imported ECharts chunk, is
   served with the right Content-Type.
3. Headless Chrome hydrates the page and renders a rupee price with a
   live/delayed/closed status. This catches stale-chunk and API-base failures
   where the HTML is fine but the application never mounts or never gets data.

Set LIVE_URL to check another deployment. Exit 0 passes; exit 1 prints every
failure found.

Usage:
    python frontend/smoke_test_dashboard.py
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

LIVE_URL = os.environ.get("LIVE_URL", "https://goldbot-dashboard-dep.pages.dev").rstrip("/")
ASSET_RE = re.compile(r'(?:src|href)="(/assets/[^"]+\.(?:js|css))"')
CHART_RE = re.compile(r"(echartsSetup-[A-Za-z0-9_-]+\.js)")
PRICE_RE = re.compile(r"₹\s?[\d,]+(?:\.\d+)?")
STATUS_RE = re.compile(r'class="status-pill (live|delayed|closed)"')
UNAVAILABLE_RE = re.compile(r'class="status-pill unavailable"')
CHROME_TIMEOUT_S = 90


def fetch(path: str, timeout: int = 30) -> tuple[int, bytes, dict[str, str]]:
    """Return (status, body, headers) for a GET on the live site."""
    request = urllib.request.Request(
        LIVE_URL + path,
        headers={"User-Agent": "bullion-desk-smoke/1.0"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.read(), dict(response.headers)
    except urllib.error.HTTPError as error:
        return error.code, b"", dict(error.headers)
    except Exception as error:  # connection, DNS, TLS, timeout
        return -1, b"", {"X-Error": str(error)}


def fetch_retry(path: str, attempts: int = 3) -> tuple[int, bytes, dict[str, str]]:
    """Retry a request briefly so a just-finished deployment can propagate."""
    result: tuple[int, bytes, dict[str, str]] = (-1, b"", {})
    for attempt in range(attempts):
        result = fetch(path)
        if result[0] == 200:
            return result
        if attempt < attempts - 1:
            time.sleep(2)
    return result


def header(headers: dict[str, str], name: str) -> str:
    for key, value in headers.items():
        if key.lower() == name.lower():
            return value
    return ""


def find_chrome() -> str | None:
    """Find Chrome/Chromium on Windows, macOS or a Linux CI runner."""
    configured = os.environ.get("CHROME_PATH")
    if configured and os.path.exists(configured):
        return configured

    for name in (
        "google-chrome",
        "google-chrome-stable",
        "chromium",
        "chromium-browser",
        "chrome",
    ):
        found = shutil.which(name)
        if found:
            return found

    if os.name == "nt":
        roots = [
            os.environ.get("PROGRAMFILES"),
            os.environ.get("PROGRAMFILES(X86)"),
            os.environ.get("LOCALAPPDATA"),
        ]
        for root in roots:
            if not root:
                continue
            candidate = os.path.join(root, "Google", "Chrome", "Application", "chrome.exe")
            if os.path.exists(candidate):
                return candidate
    return None


def hydrate() -> str:
    """Return the DOM after the page's JavaScript has run."""
    chrome = find_chrome()
    if not chrome:
        raise RuntimeError("Chrome/Chromium not found; set CHROME_PATH to run the hydration check.")

    with tempfile.TemporaryDirectory(prefix="bullion-smoke-") as profile:
        command = [
            chrome,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--hide-scrollbars",
            f"--user-data-dir={profile}",
            "--virtual-time-budget=15000",
            "--dump-dom",
            LIVE_URL + "/",
        ]
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=CHROME_TIMEOUT_S,
        )
        if result.returncode != 0:
            details = (result.stderr or result.stdout or "").strip()[-800:]
            raise RuntimeError(f"Chrome exited {result.returncode}: {details}")
        return result.stdout


def check() -> tuple[list[str], list[str]]:
    errors: list[str] = []

    status, body, _ = fetch_retry("/")
    if status != 200:
        return [f"index.html: HTTP {status} (expected 200)"], []
    if len(body) < 1000:
        return [f"index.html: only {len(body)} bytes (expected a full build output)"], []

    html = body.decode("utf-8", "replace")
    assets = sorted(set(ASSET_RE.findall(html)))
    if not assets:
        errors.append("index.html: no hashed /assets/*.js or *.css references found")

    main_js = next((path for path in assets if path.endswith(".js")), None)
    if main_js:
        status, main_body, _ = fetch(main_js)
        if status != 200:
            errors.append(f"{main_js}: HTTP {status} (expected 200)")
        else:
            chart = CHART_RE.search(main_body.decode("utf-8", "replace"))
            if chart:
                chunk = "/assets/" + chart.group(1)
                if chunk not in assets:
                    assets.append(chunk)
            else:
                errors.append(f"{main_js}: no echartsSetup dynamic chunk found")
    else:
        errors.append("index.html: no main JavaScript chunk found")

    for path in assets:
        status, _, headers = fetch(path)
        content_type = header(headers, "Content-Type")
        if status != 200:
            errors.append(f"{path}: HTTP {status} (expected 200)")
            continue
        if path.endswith(".js") and "javascript" not in content_type:
            errors.append(f"{path}: Content-Type {content_type!r} (expected application/javascript)")
        elif path.endswith(".css") and "css" not in content_type:
            errors.append(f"{path}: Content-Type {content_type!r} (expected text/css)")

    if errors:
        return errors, assets

    try:
        dom = hydrate()
    except Exception as error:
        errors.append(f"hydration: {error}")
        return errors, assets

    if "<title>Bullion Desk India</title>" not in dom:
        errors.append("hydration: expected page title missing")
    if not PRICE_RE.search(dom):
        errors.append("hydration: no rupee price rendered")
    if UNAVAILABLE_RE.search(dom):
        errors.append("hydration: feed rendered as unavailable")
    if not STATUS_RE.search(dom):
        errors.append("hydration: no live/delayed/closed status rendered")

    return errors, assets


def main() -> int:
    last_errors: list[str] = []
    for attempt in range(3):
        errors, assets = check()
        if not errors:
            print("PASS:")
            print(f"  {LIVE_URL} serves {len(assets)} JavaScript/CSS asset(s)")
            print("  headless Chrome renders a price and a live/delayed/closed status")
            for path in assets:
                print(f"  {path}: 200")
            return 0
        last_errors = errors
        if attempt < 2:
            time.sleep(5)

    print("FAIL:")
    for error in last_errors:
        print(f"  - {error}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
