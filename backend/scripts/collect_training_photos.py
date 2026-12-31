"""Collect openly licensed candidate photos for retraining the photo classifier (ai/vision/adapter.py).

    python scripts/collect_training_photos.py search --source openverse     # candidate lists (no pictures yet)
    python scripts/collect_training_photos.py search --source commons
    python scripts/collect_training_photos.py search --source huggingface   # a sample of 7 licensed datasets
    python scripts/collect_training_photos.py search --source fine          # undamaged roads, covers, poles, trees ...
    python scripts/collect_training_photos.py download                      # pictures of all candidates
    python scripts/collect_training_photos.py restore                       # pictures of the curated list only

Search results are only *candidates*: a search for "open manhole" mostly returns closed covers. Every photo has to be
looked at and labelled before it is used. The curated result (label, author, licence, link of every
photo) is ``sample_data/training_photos.json``; ``restore`` rebuilds the training folder from it. The pictures
themselves stay in ``ml_models/datasets/civic_photos`` (not in git).

Only licences that allow reuse and changes are collected: CC0, public domain, CC BY, CC BY-SA, MIT. Requests carry a generic
client name and no personal data, and both APIs are called slowly, within their anonymous limits.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import io
import json
import re
import random
import sys
import time
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from PIL import Image, ImageOps

BACKEND = Path(__file__).resolve().parents[1]
DATA_DIR = BACKEND / "ml_models" / "datasets" / "civic_photos"
CURATED = BACKEND / "sample_data" / "training_photos.json"
MAX_SIDE = 768          # the classifier analyses at most 640 px
MIN_SIDE = 240
HEADERS = {"User-Agent": "photo-dataset-builder/1.0"}

#: What to look for, per *hoped-for* category (the label is decided by looking at the photo).
OPENVERSE_QUERIES = {
    "pothole": ["pothole", "potholes road", "pothole water street", "pothole india"],
    "garbage": ["garbage pile street", "trash dump roadside", "garbage india street", "litter street rubbish",
                "overflowing trash bin", "illegal dumping", "garbage canal", "fly tipping"],
    "drainage": ["waterlogged street", "flooded street", "street flooding rain", "flooded road india",
                 "open drain sewage", "blocked drain", "monsoon flooded street"],
    "streetlight": ["broken street light", "broken street lamp", "fallen power pole", "downed power lines",
                    "leaning utility pole", "broken utility pole", "damaged lamp post", "electric pole wires india"],
    "water_leak": ["water main break", "burst water pipe", "leaking pipe", "water leak street", "broken water pipe",
                   "burst water main", "leaking water pipe tap", "pipe leaking water"],
    "open_manhole": ["open manhole", "missing manhole cover", "manhole without cover", "uncovered manhole",
                     "manhole open street work", "broken manhole cover", "open sewer hole road"],
    "road_crack": ["cracked asphalt", "cracked road", "road cracks", "cracked pavement asphalt", "earthquake road crack",
                   "alligator cracking"],
    "fallen_tree": ["fallen tree road", "fallen tree street", "tree down storm street", "uprooted tree",
                    "fallen branch road", "tree fell car"],
    "other": ["street india", "city street", "graffiti wall", "broken bench", "stray dogs street", "cow street india",
              "closed manhole cover", "street light day", "parked cars street", "road highway empty", "park trees path",
              "broken sidewalk"],
}
COMMONS_CATEGORIES = {
    "pothole": ["Potholes", "Potholes in India"],
    "drainage": ["Waterlogging", "Open drains in India", "Floods in Hyderabad, India", "2015 South Indian floods",
                 "Floods in Mumbai", "Flooded roads", "Flooded streets"],
    "streetlight": ["Downed power lines", "Damaged street lights", "Broken street lights", "Fallen utility poles",
                    "Damaged utility poles", "Utility pole accidents"],
    "water_leak": ["Water leakage", "Pipe bursts", "Water main breaks", "Water pipeline leaks",
                   "Damaged water supply in Baracoa", "Water leak at Camberwell Place on 8 Oct 2022",
                   "103rd Street water main break", "14th Street water main break", "23rd Street water main break",
                   "81st Street water main break"],
    "open_manhole": ["Open manholes", "Manholes", "Uncovered manholes"],
    "road_crack": ["Roads damaged by the 2010 Canterbury earthquake", "Roads damaged by the 2011 Canterbury earthquake",
                   "Cracks in roads", "Asphalt cracks", "Crocodile cracking"],
    "fallen_tree": ["Fallen trees", "Uprooted trees", "NYCT Crews Clear Fallen Tree"],
    "garbage": ["Waste in India", "Litter in India", "Garbage dumps in India", "Illegal dumping"],
}
COMMONS_SEARCHES = {
    "pothole": ["pothole road India", "potholes street"],
    "garbage": ["garbage street India", "garbage dump roadside", "garbage canal drain India", "garbage heap India",
                "garbage Delhi", "garbage Bangalore", "trash pile street", "overflowing dustbin", "plastic waste dump",
                "roadside litter"],
    "drainage": ["waterlogging street", "waterlogged road India", "open drain street India", "flooded road city",
                 "flooded street Mumbai", "flood Chennai street", "flood Kolkata street", "flood Hyderabad street",
                 "flood Kerala road", "sewage overflow street", "open sewer street", "clogged drain"],
    "streetlight": ["broken street light", "fallen electric pole", "damaged electric pole", "leaning electric pole"],
    "water_leak": ["water pipe leak street", "burst water main street", "leaking pipe", "pipeline leakage water"],
    "open_manhole": ["open manhole", "manhole missing cover", "manhole without cover"],
    "road_crack": ["cracked asphalt road", "road crack", "damaged road surface cracks"],
    "fallen_tree": ["fallen tree road", "tree fallen street storm"],
    "other": ["street scene Hyderabad India", "street scene Delhi road", "manhole cover street", "street lamp India",
              "market street India", "residential street India", "auto rickshaw street", "park bench", "bus stop India",
              "canal India city"],
}

#: Things in good order, one group per category it is easily mistaken for ("a clean road is not a cracked road").
FINE_SEARCHES = {
    "road_crack": ["empty asphalt road trees India", "national highway India road", "state highway Tamil Nadu road",
                   "ghat road India", "road through forest asphalt", "country road markings asphalt", "winding road trees",
                   "new asphalt road", "road tree shadows", "road Kerala", "road Karnataka highway", "concrete road village India"],
    "pothole": ["wet road rain asphalt", "city road traffic India", "road Hyderabad", "speed bump road", "road lane markings close"],
    "garbage": ["clean street India", "clean footpath pavement", "litter bin street", "recycling bins street", "autumn leaves road",
                "vegetable market street India", "sand heap construction roadside"],
    "drainage": ["wet street after rain reflection", "canal water city", "river bank road", "storm drain grate street",
                 "covered drain footpath", "lake road India"],
    "streetlight": ["street light pole day", "street lamp night road", "electricity pole India street", "power lines pole road",
                    "electrical transformer pole India", "LED street light"],
    "water_leak": ["water pipes building", "water tap public India", "fire hydrant street", "fountain city square", "water tank India",
                   "pipeline water supply pipes"],
    "open_manhole": ["manhole cover closed", "manhole cover street asphalt", "sewer cover pavement", "utility cover road"],
    "fallen_tree": ["avenue trees road", "banyan tree roadside India", "tree lined street", "street tree pavement", "tree trunk park",
                    "pruned street tree"],
}


_done_queries: set[str] = set()     # queries whose results are already in the candidate file


def _get(url, params, wait=4.0, tries=6):
    for _ in range(tries):
        try:
            r = requests.get(url, params=params, headers=HEADERS, timeout=30)
            if r.ok:
                return r.json()
            pause = float(r.headers.get("retry-after") or wait)
            if pause > 120:                    # daily limit reached: stop instead of hammering the API
                print(f"  limit reached, retry after {pause:.0f} s", flush=True)
                return {}
        except (requests.RequestException, ValueError):
            pause = wait
        time.sleep(pause)
    return {}


def search_openverse():
    for hoped, queries in OPENVERSE_QUERIES.items():
        for query in queries:
            for page in (1, 2):
                data = _get("https://api.openverse.org/v1/images/",
                            {"q": query, "license": "by,by-sa,cc0,pdm", "category": "photograph", "page_size": 20,
                             "page": page})
                for r in data.get("results", []):
                    yield {"hoped": hoped, "query": query, "url": r["url"], "title": r.get("title") or "",
                           "author": r.get("creator") or "", "source": r.get("source") or "",
                           "license": f"{r['license']} {r.get('license_version') or ''}".strip(),
                           "page": r.get("foreign_landing_url") or ""}
                time.sleep(3.2)                # anonymous limit: 20 requests a minute
                if page >= data.get("page_count", 0):
                    break


def _commons_rows(params, hoped, query):
    if query in _done_queries:
        return
    data = _get("https://commons.wikimedia.org/w/api.php",
                {"action": "query", "format": "json", "prop": "imageinfo", "iiprop": "url|extmetadata|mime",
                 "iiextmetadatafilter": "LicenseShortName|Artist", "iiurlwidth": 960, **params})
    for p in data.get("query", {}).get("pages", {}).values():
        info = (p.get("imageinfo") or [{}])[0]
        meta = info.get("extmetadata", {})
        licence = meta.get("LicenseShortName", {}).get("value", "")
        if info.get("mime") != "image/jpeg" or not re.match(r"(?i)cc[ -](by|0)|public domain|cc0|pd", licence) \
                or re.search(r"(?i)\b(nc|nd)\b", licence):
            continue
        author = html.unescape(re.sub(r"<[^>]+>", "", meta.get("Artist", {}).get("value", ""))).strip()
        yield {"hoped": hoped, "query": query, "url": info.get("thumburl") or info["url"], "title": p["title"][5:],
               "author": " ".join(author.split())[:80], "source": "wikimedia", "license": licence,
               "page": info.get("descriptionurl", "")}
    time.sleep(1.0)


def search_commons():
    for hoped, categories in COMMONS_CATEGORIES.items():
        for c in categories:
            yield from _commons_rows({"generator": "categorymembers", "gcmtitle": f"Category:{c}", "gcmtype": "file",
                                      "gcmlimit": 50}, hoped, f"Category:{c}")
    for hoped, queries in COMMONS_SEARCHES.items():
        for q in queries:
            yield from _commons_rows({"generator": "search", "gsrsearch": f"{q} filetype:bitmap", "gsrnamespace": 6,
                                      "gsrlimit": 40}, hoped, q)


def search_fine():
    """Candidates for "other": the ordinary, undamaged counterpart of every category."""
    rng = random.Random(1)
    repo, folder = "dronefreak/RDD2022", "data/images/valid/shard_000"      # road photos labelled "no damage"
    text = requests.get(f"{HF}{repo}/resolve/main/{folder}/metadata.jsonl", headers=HEADERS, timeout=60).text
    clean = defaultdict(list)
    for item in map(json.loads, text.splitlines()):
        if not item["objects"]["category"]:
            clean[item["country"]].append(item["file_name"])
    for country in sorted(clean):
        for name in rng.sample(sorted(clean[country]), min(35, len(clean[country]))):
            yield _hf_row("other", repo, f"{folder}/{name}", "cc-by-sa-4.0", f"{country} no damage", "road_crack")
    for repo, like, licence, n, wanted in (
            ("tuklu/potholes_garbage", "pothole", "mit", 60, lambda p: p.rsplit("/", 1)[-1].startswith("normal_")),
            ("Arpitraj01/Pothole_classification", "pothole", "mit", 40, lambda p: "/none/" in p),
            ("hotosm/streetlevel-poles", "streetlight", "cc-by-sa-4.0", 50, lambda p: True)):
        paths = sorted(p for p in _hf_files(repo) if wanted(p))
        for path in rng.sample(paths, min(n, len(paths))):
            yield _hf_row("other", repo, path, licence, "no damage", like)
    if "liup93/manhole: closed" not in _done_queries:       # closed covers in good order, other photos than above
        archive, originals = _remote_zip(MANHOLE_ZIP), {}
        names = sorted(n for n in archive.namelist() if "/valid/labels/" in n and n.endswith(".txt"))
        rng.shuffle(names)
        for name in names[:900]:
            kinds = {line.split()[0] for line in archive.read(name).decode().splitlines() if line.strip()}
            if kinds == {"2"}:
                originals.setdefault(name.rsplit("/", 1)[-1].split(".rf.")[0], name)
            if len(originals) >= 80:
                break
        for label in originals.values():
            member = label.replace("/labels/", "/images/")[:-4] + ".jpg"
            yield {"hoped": "other", "query": "liup93/manhole: closed", "url": f"{MANHOLE_ZIP}!{member}",
                   "title": member.rsplit("/", 1)[-1], "author": "shengteng (Roboflow)", "source": "huggingface",
                   "license": "cc-by-4.0", "page": HF + "liup93/manhole", "like": "open_manhole"}
    for group, queries in FINE_SEARCHES.items():
        for q in queries:
            for row in _commons_rows({"generator": "search", "gsrsearch": f"{q} filetype:bitmap", "gsrnamespace": 6,
                                      "gsrlimit": 25}, "other", q):
                yield {**row, "like": group}
            if q not in _done_queries:
                time.sleep(6)           # Commons slows down quick series of searches
    for group, queries in FINE_SEARCHES.items():
        for q in queries:
            if f"openverse: {q}" in _done_queries:
                continue
            data = _get("https://api.openverse.org/v1/images/",
                        {"q": q, "license": "by,by-sa,cc0,pdm", "category": "photograph", "page_size": 14}, tries=2)
            for r in data.get("results", []):
                yield {"hoped": "other", "query": f"openverse: {q}", "url": r["url"], "title": r.get("title") or "",
                       "author": r.get("creator") or "", "source": r.get("source") or "",
                       "license": f"{r['license']} {r.get('license_version') or ''}".strip(),
                       "page": r.get("foreign_landing_url") or "", "like": group}
            time.sleep(3.2)


def _hf_files(repo):
    return [f["rfilename"] for f in _get(f"https://huggingface.co/api/datasets/{repo}", {}).get("siblings", [])
            if f["rfilename"].lower().endswith((".jpg", ".jpeg", ".png"))]


def _hf_row(hoped, repo, path, licence, note, like):
    return {"hoped": hoped, "query": f"{repo}: {note}", "url": f"{HF}{repo}/resolve/main/{path}",
            "title": path.rsplit("/", 1)[-1], "author": repo.split("/")[0], "source": "huggingface",
            "license": licence, "page": HF + repo, "like": like}


HF = "https://huggingface.co/datasets/"
MANHOLE_ZIP = HF + "liup93/manhole/resolve/main/manholev2.0_cp.yolov8.zip"


class RemoteFile(io.RawIOBase):
    """Read-only, seekable view of a file on a web server (HTTP range requests): opens a 3.5 GB zip without
    downloading it."""

    def __init__(self, url):
        first = requests.get(url, headers={**HEADERS, "Range": "bytes=0-0"}, timeout=60)
        self.url, self.pos = first.url, 0
        self.size = int(first.headers["Content-Range"].split("/")[1])

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        self.pos = {0: 0, 1: self.pos, 2: self.size}[whence] + offset
        return self.pos

    def readinto(self, buffer):
        if self.pos >= self.size:
            return 0
        end = min(self.size, self.pos + len(buffer)) - 1
        r = requests.get(self.url, headers={**HEADERS, "Range": f"bytes={self.pos}-{end}"}, timeout=60)
        r.raise_for_status()
        buffer[:len(r.content)] = r.content
        self.pos += len(r.content)
        return len(r.content)


def _remote_zip(url, block=1 << 18):
    return zipfile.ZipFile(io.BufferedReader(RemoteFile(url), block))


def search_huggingface():
    rng = random.Random(0)

    def files(repo):
        return [f["rfilename"] for f in _get(f"https://huggingface.co/api/datasets/{repo}", {}).get("siblings", [])
                if f["rfilename"].lower().endswith((".jpg", ".jpeg", ".png"))]

    def row(hoped, repo, path, licence, note):
        return {"hoped": hoped, "query": f"{repo}: {note}", "url": f"{HF}{repo}/resolve/main/{path}",
                "title": path.rsplit("/", 1)[-1], "author": repo.split("/")[0], "source": "huggingface",
                "license": licence, "page": HF + repo}

    def sample(items, n):
        items = sorted(items)
        return rng.sample(items, min(n, len(items)))

    names = files("tuklu/potholes_garbage")
    for hoped, prefix, n in (("pothole", "pothole_", 90), ("other", "normal_", 50)):
        for path in sample([f for f in names if f.rsplit("/", 1)[-1].startswith(prefix)], n):
            yield row(hoped, "tuklu/potholes_garbage", path, "mit", prefix.strip("_"))
    names = files("Arpitraj01/Pothole_classification")
    for hoped, folder, n in (("pothole", "severe", 25), ("pothole", "medium", 25), ("other", "none", 30)):
        for path in sample([f for f in names if f"/{folder}/" in f], n):
            yield row(hoped, "Arpitraj01/Pothole_classification", path, "mit", folder)
    for path in sample([f for f in files("Shynuaa/Street-garbage") if f.startswith("coco/")], 120):
        yield row("garbage", "Shynuaa/Street-garbage", path, "mit", "street garbage")
    for path in sample([f for f in files("larmkaixian/malaysia-trash-annotation") if f.startswith("test/")], 30):
        yield row("garbage", "larmkaixian/malaysia-trash-annotation", path, "cc-by-4.0", "litter")

    repo, folder = "dronefreak/RDD2022", "data/images/valid/shard_000"      # road photos taken from vehicles
    text = requests.get(f"{HF}{repo}/resolve/main/{folder}/metadata.jsonl", headers=HEADERS, timeout=60).text
    groups = defaultdict(list)
    for item in map(json.loads, text.splitlines()):
        kinds, boxes = set(item["objects"]["category"]), item["objects"]["bbox"]
        area = sum(b[2] * b[3] for b in boxes)
        if not kinds:
            groups["other", item["country"]].append(item["file_name"])
        elif area > 40000 and kinds == {"pothole"}:                       # clearly visible damage only
            groups["pothole", item["country"]].append(item["file_name"])
        elif area > 60000 and "pothole" not in kinds:
            groups["road_crack", item["country"]].append(item["file_name"])
    for (hoped, country), n in {("pothole", "India"): 40, ("road_crack", "India"): 60, ("road_crack", "Japan"): 30,
                                ("road_crack", "Czech"): 20, ("road_crack", "China"): 20, ("other", "India"): 40,
                                ("other", "Japan"): 15}.items():
        for name in sample(groups[hoped, country], n):
            yield row(hoped, repo, f"{folder}/{name}", "cc-by-sa-4.0", f"{country} {hoped}")

    archive = _remote_zip(MANHOLE_ZIP)      # YOLO labels: 0 broken, 1 circle, 2 good, 3 cover lost, 4 uncovered
    originals = defaultdict(list)           # the set contains augmented copies: keep one photo per original
    for name in archive.namelist():
        if "/test/labels/" in name and name.endswith(".txt"):
            kinds = {line.split()[0] for line in archive.read(name).decode().splitlines() if line.strip()}
            key = "missing" if kinds and kinds <= {"3", "4"} else "intact" if kinds == {"2"} else \
                "broken" if kinds == {"0"} else None
            if key:
                originals[key, name.rsplit("/", 1)[-1].split(".rf.")[0]].append(name)
    for key, n, hoped in (("missing", 130, "open_manhole"), ("broken", 25, "open_manhole"), ("intact", 40, "other")):
        for _, original in sample([k for k in originals if k[0] == key], n):
            label = originals[key, original][0]
            member = label.replace("/labels/", "/images/")[:-4] + ".jpg"
            yield {"hoped": hoped, "query": f"liup93/manhole: {key}", "url": f"{MANHOLE_ZIP}!{member}",
                   "title": member.rsplit("/", 1)[-1], "author": "shengteng (Roboflow)", "source": "huggingface",
                   "license": "cc-by-4.0", "page": HF + "liup93/manhole"}

    # Second round after the first review: cracks were invisible in the Indian dashcam photos, clear in the Chinese
    # ones taken from close by; and "other" needed ordinary streets with intact poles.
    for name in sample([n for n in groups["road_crack", "China"] if "Drone" not in n], 80):
        yield row("road_crack", repo, f"{folder}/{name}", "cc-by-sa-4.0", "China close-up cracks")
    for path in sample(files("hotosm/streetlevel-poles"), 40):
        yield row("other", "hotosm/streetlevel-poles", path, "cc-by-sa-4.0", "intact poles")


def photo_id(url: str) -> str:
    return hashlib.sha1(url.encode()).hexdigest()[:12]


_paused_hosts: set[str] = set()     # hosts that asked for a long pause: left alone until the next run


def fetch(row, folder: Path, archive=None) -> bool:
    target = folder / f"{row['id']}.jpg"
    if target.is_file():
        return True
    host = row["url"].split("/")[2]
    for attempt in range(3):
        if host in _paused_hosts:
            return False
        try:
            if archive is not None:
                content = archive.read(row["url"].split("!", 1)[1])
            else:
                r = requests.get(row["url"], headers=HEADERS, timeout=30)
                if r.status_code == 429:
                    pause = float(r.headers.get("retry-after") or 5)
                    if pause > 120:
                        _paused_hosts.add(host)
                        print(f"  {host} asks to wait {pause:.0f} s: skipped in this run", flush=True)
                        return False
                    time.sleep(pause + attempt)
                    continue
                if not r.ok:
                    return False
                content = r.content
            image = ImageOps.exif_transpose(Image.open(io.BytesIO(content))).convert("RGB")
            if min(image.size) < MIN_SIDE:
                return False
            image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
            image.save(target, "JPEG", quality=88)       # no metadata is written
            return True
        except (requests.RequestException, OSError):
            time.sleep(1 + attempt)
    return False


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=("search", "download", "restore"))
    parser.add_argument("--source", choices=("openverse", "commons", "huggingface", "fine"),
                        help="search: where (default openverse); download: only the candidates of this source")
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--only", default="", help="download: only these hoped-for categories, in this order (a,b)")
    args = parser.parse_args(argv)
    if args.step == "search":
        args.source = args.source or "openverse"
    photos = DATA_DIR / "photos"
    photos.mkdir(parents=True, exist_ok=True)

    if args.step == "search":
        out = DATA_DIR / f"candidates_{args.source}.jsonl"
        old = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()] \
            if args.source in ("commons", "fine") and out.is_file() else []       # Commons: continue, only new queries
        seen, n = {row["id"] for row in old}, len(old)
        _done_queries.update(row["query"] for row in old)
        with out.open("a" if old else "w", encoding="utf-8") as fh:
            for row in {"openverse": search_openverse, "commons": search_commons,
                        "huggingface": search_huggingface, "fine": search_fine}[args.source]():
                row["id"] = photo_id(row["url"])
                if row["id"] not in seen:
                    seen.add(row["id"])
                    fh.write(json.dumps(row, ensure_ascii=False) + "\n")
                    fh.flush()
                    n += 1
        print(f"{n} candidates written to {out}")
        return 0

    if args.step == "download":
        rows = {}
        for path in sorted(DATA_DIR.glob(f"candidates_{args.source or '*'}.jsonl")):
            for line in path.read_text(encoding="utf-8").splitlines():
                row = json.loads(line)
                rows.setdefault(row["id"], row)
        rows = list(rows.values())
        if args.only:
            wanted = args.only.split(",")
            rows = sorted((r for r in rows if r["hoped"] in wanted), key=lambda r: wanted.index(r["hoped"]))
    else:
        rows = json.loads(CURATED.read_text(encoding="utf-8"))["photos"]
    # Wikimedia limits anonymous downloads strictly (one at a time); the other hosts allow a few in parallel.
    groups = {"wikimedia": [], "zip": [], "web": []}
    for row in rows:
        groups["zip" if ".zip!" in row["url"] else "wikimedia" if row["source"] == "wikimedia" else "web"].append(row)

    def from_zip():
        if all((photos / f"{r['id']}.jpg").is_file() for r in groups["zip"]):
            return len(groups["zip"])
        archive = _remote_zip(MANHOLE_ZIP)
        return sum(fetch(r, photos, archive) for r in groups["zip"])

    with ThreadPoolExecutor(args.workers) as pool, ThreadPoolExecutor(2) as slow:
        zipped = slow.submit(from_zip)
        wiki = slow.submit(lambda: sum(fetch(r, photos) for r in groups["wikimedia"]))
        ok = sum(pool.map(lambda r: fetch(r, photos), groups["web"])) + zipped.result() + wiki.result()
    print(f"{ok} of {len(rows)} photos in {photos}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
