#!/usr/bin/env python3
"""
Save every NWS "Key Messages" graphic that is in effect right now:
  National Hurricane Center, Weather Prediction Center, National Water Center, Climate Prediction Center.
(The Storm Prediction Center has no Key Messages graphic.)

Writes docs/key/key-1.jpg ... key-6.jpg and docs/key/key.json (titles and end times; the page reads it).
The email always loads all six addresses, so a slot with nothing in effect gets an invisible 1-pixel-tall picture.
If one center can't be reached, its last graphic is kept until that graphic's own end time.
"""
import hashlib, io, json, re, sys, time, urllib.error, urllib.request
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from PIL import Image, ImageChops, ImageStat

SLOTS, WIDTH, GAP = 6, 1600, 48            # GAP = clear space under each picture, so empty slots leave no gap in the email
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("docs/key")
LIVE = "https://johnbwoweather-lgtm.github.io/dailyhazardmap/key/"
UA = {"User-Agent": "BWO Daily Weather Briefing (john.bwoweather@gmail.com)"}
NOW = datetime.now(timezone.utc)
WPC, NHC, CPC = "https://www.wpc.ncep.noaa.gov/key_messages/", "https://www.nhc.noaa.gov/", "https://www.cpc.ncep.noaa.gov"


def get(url, missing_ok=False):
    for k in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=45) as r:
                return r.read(), r.headers
        except urllib.error.HTTPError as e:
            if e.code == 404 and missing_ok:
                return None, None
            err = e
        except Exception as e:
            err = e
        time.sleep(4 * (k + 1))
    raise RuntimeError(f"{url}: {err}")


def modified(h):
    return parsedate_to_datetime(h["Last-Modified"]) if h and h.get("Last-Modified") else None


def stamp(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def item(center, title, link, data, ends):
    return {"center": center, "title": title, "link": link, "ends": ends.isoformat(), "data": data}


def nhc():
    """One per active storm. Hurricane Center graphics are replaced with every advisory, so a day-old one is finished."""
    out = []
    for s in json.loads(get(NHC + "CurrentStorms.json")[0]).get("activeStorms", []):
        sid, slot = str(s.get("id", "")).upper(), str(s.get("binNumber", "")).upper()
        if not (re.fullmatch(r"(AL|EP|CP)\d{6}", sid) and re.fullmatch(r"[A-Z]{2}\d", slot)):
            continue
        slot = slot[:2] + slot[2:].zfill(2)
        data, h = get(f"{NHC}storm_graphics/{slot}/{sid}_key_messages.png", missing_ok=True)
        m = modified(h)
        if data and m and NOW - m < timedelta(hours=18):
            out.append(item("nhc", f"Key Messages for {s.get('name') or sid}", NHC, data, m + timedelta(hours=18)))
    return out


def wpc():
    """Four slots; an unused one shows a 'no active key messages' picture. Each active one has its own end time."""
    empty = hashlib.md5(get(WPC + "LatestKeyMessage_nullcase.png")[0]).hexdigest()
    out = []
    for n in range(1, 5):
        data, h = get(f"{WPC}LatestKeyMessage_{n}.png", missing_ok=True)
        if not data or len(data) < 60000 or hashlib.md5(data).hexdigest() == empty:
            continue
        m, info = modified(h), {}
        raw, _ = get(f"{WPC}LatestKeyMessage_{n}.json", missing_ok=True)
        try:
            info = json.loads(raw) if raw else {}
            ends = stamp(info["Expiration"])
        except (ValueError, KeyError, TypeError):
            ends = (m or NOW - timedelta(days=9)) + timedelta(hours=36)
        if ends > NOW:
            out.append(item("wpc", info.get("headline") or "Weather Prediction Center Key Messages", f"{WPC}LatestKeyMessage_{n}.png", data, ends))
    return out


def nwc():
    """One fixed address with no end time, so only a picture issued in the last 30 hours counts."""
    data, h = get("https://www.weather.gov/images/owp/KM/KM.png", missing_ok=True)
    m = modified(h)
    if data and len(data) > 250000 and m and NOW - m < timedelta(hours=30):
        return [item("nwc", "National Water Center Key Messages", "https://www.weather.gov/owp/operations-km", data, m + timedelta(hours=30))]
    return []


def cpc():
    """Linked from the CPC home page while in effect; ignored if it has not been updated for 10 days."""
    home, out = get(CPC + "/")[0].decode("utf-8", "replace"), []
    for n, text in re.findall(r'href="/cpc_key_messages/CPC-Key-Message-(\d)\.html"[^>]*>([^<]*)', home):
        data, h = get(f"{CPC}/cpc_key_messages/CPC-Key-Message-{n}.png", missing_ok=True)
        m = modified(h)
        if data and m and NOW - m < timedelta(days=10):
            out.append(item("cpc", "Key Messages: " + (text.split(" - ", 1)[-1].strip() or "Climate Prediction Center"), f"{CPC}/cpc_key_messages/CPC-Key-Message-{n}.html", data, m + timedelta(days=10)))
    return out


def picture(data):
    im = Image.open(io.BytesIO(data)).convert("RGB")
    # The National Water Center sometimes posts one picture with the same message stacked twice: keep one.
    h = im.height // 2
    if im.width < im.height:
        a, b2 = (im.crop((0, y, im.width, y + h)).convert("L").resize((60, 40)) for y in (0, im.height - h))
        if sum(ImageStat.Stat(ImageChops.difference(a, b2)).mean) < 8:
            im = im.crop((0, 0, im.width, h))
    im = im.resize((WIDTH, round(im.height * WIDTH / im.width)), Image.LANCZOS)
    page = Image.new("RGB", (WIDTH, im.height + GAP), "white")
    page.paste(im, (0, 0))
    b = io.BytesIO()
    page.save(b, "JPEG", quality=90, subsampling=0, optimize=True)   # full color, so the map colors still match their keys
    return b.getvalue()


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    try:
        before = json.loads(get(LIVE + "key.json", missing_ok=True)[0] or b"{}").get("items", [])
    except Exception:
        before = []
    found, failed = [], []
    for name, f in (("nhc", nhc), ("wpc", wpc), ("nwc", nwc), ("cpc", cpc)):   # most urgent first
        try:
            for i in f():
                i["jpg"] = picture(i.pop("data"))
                found.append(i)
        except Exception as e:
            failed.append(name)
            print(f"::warning::Key Messages, {name}: {e}")
            for i in before:
                if i.get("center") == name and stamp(i["ends"]) > NOW:
                    try:
                        found.append({**i, "jpg": get(LIVE + i["file"])[0]})
                    except Exception:
                        pass
    found = found[:SLOTS]
    b = io.BytesIO()
    Image.new("RGB", (WIDTH, 1), "white").save(b, "JPEG", quality=90)
    for n in range(1, SLOTS + 1):
        (OUT / f"key-{n}.jpg").write_bytes(found[n - 1]["jpg"] if n <= len(found) else b.getvalue())
    items = [{"file": f"key-{n}.jpg", **{k: i[k] for k in ("center", "title", "link", "ends")}} for n, i in enumerate(found, 1)]
    (OUT / "key.json").write_text(json.dumps({"generated": NOW.isoformat(), "items": items, "failed": failed}, indent=2))
    print(f"Key Messages in effect: {len(items)}")
    for i in items:
        print(f"  {i['file']}  {i['center']}  {i['title']}  (until {i['ends']})")


if __name__ == "__main__":
    main()
