#!/usr/bin/env python3
"""
Copy every NOAA/NWS map used in the daily briefing into this repo's
mirror/ folder, so the email loads them from GitHub Pages instead of NOAA.

Safety rules:
- A download only replaces the saved copy if it is a real, non-trivial image
  (correct PNG/GIF signature and above a minimum size). NOAA sometimes answers
  with an HTML error page and status 200; that is rejected.
- If a download fails, the copy already on the website is kept, so the email
  never shows a blank box. It's listed in mirror/status.json and the run is
  flagged so GitHub emails you.
"""
import json
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

USER_AGENT = "BWO Daily Weather Briefing (john.bwoweather@gmail.com)"
MIN_BYTES = 3000
RETRIES = 3
# Output folder: first argument (the workflow passes docs/mirror).
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("docs/mirror")
# Where the currently published copies live, used as the fallback.
LIVE = "https://johnbwoweather-lgtm.github.io/dailyhazardmap/mirror/"

# all_haz.png: ag-wx.com started putting a "verifying your request" page in front of
# its images (Dec 15, 2026), so the official NWS national hazards map is tried first.
# Each entry is a URL, or (saved name, [URLs tried in order]).
IMAGES = [
    ("all_haz.png", ["https://forecast.weather.gov/wwamap/png/US.png", "https://ag-wx.com/NWS/all_haz.png"]),
    "https://www.wpc.ncep.noaa.gov/NationalForecastChart/staticmaps/noaad1.png",
    "https://www.wpc.ncep.noaa.gov/NationalForecastChart/staticmaps/noaad2.png",
    "https://www.wpc.ncep.noaa.gov/NationalForecastChart/staticmaps/noaad3.png",
    "https://www.wpc.ncep.noaa.gov/qpf/d13_fill.gif",
    "https://www.wpc.ncep.noaa.gov/qpf/p168i.gif",
    "https://www.spc.noaa.gov/partners/outlooks/national/swody1.png",
    "https://www.spc.noaa.gov/partners/outlooks/national/swody2.png",
    "https://www.spc.noaa.gov/partners/outlooks/national/swody3.png",
    "https://www.spc.noaa.gov/products/outlook/day48prob.gif",
    "https://www.wpc.ncep.noaa.gov/qpf/94ewbg.gif",
    "https://www.wpc.ncep.noaa.gov/qpf/98ewbg.gif",
    "https://www.wpc.ncep.noaa.gov/qpf/99ewbg.gif",
    "https://www.weather.gov/images/owp/FHO/National/National_FHO.png",
    "https://www.weather.gov/images/erh/gis/CONUS_Snow.png",
    "https://www.weather.gov/images/erh/gis/CONUS_Ice.png",
    "https://www.cpc.ncep.noaa.gov/products/predictions/610day/610temp.new.gif",
    "https://www.cpc.ncep.noaa.gov/products/predictions/610day/610prcp.new.gif",
    "https://www.cpc.ncep.noaa.gov/products/predictions/814day/814temp.new.gif",
    "https://www.cpc.ncep.noaa.gov/products/predictions/814day/814prcp.new.gif",
    "https://www.spc.noaa.gov/products/fire_wx/day1otlk_fire.gif",
    "https://www.spc.noaa.gov/products/fire_wx/day2otlk_fire.gif",
]


def looks_like_image(data: bytes, name: str) -> bool:
    if len(data) < MIN_BYTES:
        return False
    if name.endswith(".png"):
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if name.endswith(".gif"):
        return data[:6] in (b"GIF87a", b"GIF89a")
    return False


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    status = {"run_utc": datetime.now(timezone.utc).isoformat(), "images": {}}
    failed = []

    for entry in IMAGES:
        name, urls = entry if isinstance(entry, tuple) else (entry.rsplit("/", 1)[1], [entry])
        dest = OUT / name
        ok, err, url = False, "", urls[0]
        for url in urls:
            for attempt in range(1, RETRIES + 1):
                try:
                    data = fetch(url)
                    if looks_like_image(data, name):
                        tmp = dest.with_suffix(dest.suffix + ".tmp")
                        tmp.write_bytes(data)
                        tmp.replace(dest)
                        ok = True
                        break
                    err = f"{url}: not a valid image ({len(data)} bytes)"
                except Exception as e:  # network error, 404, timeout...
                    err = f"{url}: {e}"
                time.sleep(10 * attempt)
            if ok:
                break

        fallback = False
        if not ok:
            # Fall back to the copy that is already on the website.
            try:
                data = fetch(LIVE + name)
                if looks_like_image(data, name):
                    dest.write_bytes(data)
                    fallback = True
            except Exception:
                pass

        if ok:
            status["images"][name] = {"ok": True, "source": url}
            print(f"OK    {name}")
        else:
            kept = fallback
            status["images"][name] = {
                "ok": False, "source": url, "error": err,
                "kept_previous_copy": kept,
            }
            failed.append(name)
            print(f"FAIL  {name}: {err} (kept previous copy: {kept})")

    (OUT / "status.json").write_text(json.dumps(status, indent=2))

    if failed:
        print(f"\n{len(failed)} image(s) could not be refreshed: {', '.join(failed)}")
        return 1
    print("\nAll images refreshed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
