"""Find candidate photos on Wikimedia Commons with a machine-readable, reusable licence.

    python fetch_commons.py OUT_DIR "slot|query" ["slot|query" ...] [--min-width 1200] [--limit 12]

For each query it asks the Commons API for File: pages, keeps only bitmaps whose `LicenseShortName` is CC0,
public domain, CC BY or CC BY-SA (any version), whose width is at least --min-width and which are not
flagged as restricted (`Restrictions` such as personality or trademark rights), and downloads a 1600px
preview to OUT_DIR/<slot>/. Next to each preview it writes the credit record (title, author, licence,
licence URL, source page, original size, date accessed) as JSON. Nothing is used in the app from here:
build_images.py takes the chosen files and their records.

The client identifies itself with a generic User-Agent, as the Wikimedia API policy asks.
"""
import argparse
import datetime as dt
import html
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://commons.wikimedia.org/w/api.php"
UA = "CivicAI-image-pipeline/1.0 (open-source civic issue reporting project)"
ALLOWED = re.compile(r"^(cc0|public domain|pd\b|pdm|cc[ -]by(-sa)?[ -]\d(\.\d)?( [a-z]+)?|cc[ -]by(-sa)?)", re.I)


PAUSE = 1.5  # seconds between requests: Commons answers 429 to fast clients


def get(url, binary=False, tries=5):
    for attempt in range(tries):
        time.sleep(PAUSE)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as res:
                data = res.read()
            return data if binary else json.loads(data)
        except urllib.error.HTTPError as error:
            if attempt == tries - 1:
                raise
            wait = int(error.headers.get("Retry-After") or 0) if error.code == 429 else 0
            time.sleep(max(wait, 5 * (attempt + 1)))
        except Exception:  # noqa: BLE001 - network hiccups: retry, then give up on this item
            if attempt == tries - 1:
                raise
            time.sleep(3 * (attempt + 1))


def strip_tags(text):
    return html.unescape(re.sub(r"<[^>]+>", "", text or "")).strip()


def search(query, limit, width):
    params = {
        "action": "query", "format": "json", "generator": "search", "gsrnamespace": 6,
        "gsrsearch": f"{query} filetype:bitmap", "gsrlimit": limit * 3,
        "prop": "imageinfo", "iiprop": "url|size|extmetadata|mime", "iiurlwidth": width,
    }
    for attempt in range(6):
        data = get(f"{API}?{urllib.parse.urlencode(params)}")
        if "error" not in data:
            break
        # e.g. cirrussearch-too-busy-error: the search cluster sheds load; wait and ask again.
        time.sleep(10 * (attempt + 1))
    else:
        raise RuntimeError(data["error"].get("code"))
    pages = sorted(data.get("query", {}).get("pages", {}).values(), key=lambda p: p.get("index", 0))
    return pages


def record_for(page):
    info = (page.get("imageinfo") or [{}])[0]
    meta = info.get("extmetadata", {})
    value = lambda key: strip_tags(meta.get(key, {}).get("value", ""))  # noqa: E731
    return {
        "title": page["title"].removeprefix("File:"),
        "source_url": info.get("descriptionurl"),
        "original_url": info.get("url"),
        "preview_url": info.get("thumburl"),
        "width": info.get("width"),
        "height": info.get("height"),
        "mime": info.get("mime"),
        "author": value("Artist") or value("Credit"),
        "credit": value("Credit"),
        "license": value("LicenseShortName"),
        "license_url": value("LicenseUrl"),
        "attribution_required": value("AttributionRequired"),
        "restrictions": value("Restrictions"),
        "description": value("ImageDescription")[:400],
        "date_taken": value("DateTimeOriginal") or value("DateTime"),
        "accessed": dt.date.today().isoformat(),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("out")
    parser.add_argument("queries", nargs="+")
    parser.add_argument("--min-width", type=int, default=1200)
    parser.add_argument("--limit", type=int, default=12)
    args = parser.parse_args()
    out = pathlib.Path(args.out)
    for item in args.queries:
        slot, query = item.split("|", 1)
        folder = out / slot
        if folder.exists() and any(folder.glob("*.json")):
            print(f"{slot}: already fetched")
            continue
        folder.mkdir(parents=True, exist_ok=True)
        kept = 0
        try:
            pages = search(query, args.limit, 1600)
        except Exception as error:  # noqa: BLE001
            print(f"{slot}: search failed ({error})")
            continue
        for page in pages:
            if kept >= args.limit:
                break
            rec = record_for(page)
            if rec["mime"] not in ("image/jpeg", "image/png", "image/webp"):
                continue
            if not ALLOWED.match(rec["license"] or ""):
                continue
            if rec["restrictions"]:
                continue
            if (rec["width"] or 0) < args.min_width or not rec["preview_url"]:
                continue
            name = f"{slot}_{kept + 1:02d}"
            try:
                (folder / f"{name}.jpg").write_bytes(get(rec["preview_url"], binary=True))
            except Exception as error:  # noqa: BLE001
                print("  skip", rec["title"], error, file=sys.stderr)
                continue
            (folder / f"{name}.json").write_text(json.dumps(rec, indent=1, ensure_ascii=False), encoding="utf-8")
            kept += 1
        print(f"{slot}: {kept} candidates for {query!r}")


if __name__ == "__main__":
    main()
