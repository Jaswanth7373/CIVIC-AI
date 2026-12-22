"""Build CivicAI's photographs from selection.json (run with the backend venv's Python: Pillow with AVIF).

    python build_images.py [--cache DIR]

For every entry of selection.json:
- `photos`: fetch the original (Wikimedia Commons, at most 1920px wide) or read the local file, crop to the
  fixed ratio (16:9, 4:3 or 1:1) around the focus point, apply the house colour grade, and write AVIF + WebP at
  each width to public/images/<id>-<width>.<ext>, plus a tiny blurred placeholder (inlined as a data URI).
- `samples`: the complaint photos the demo sends to the AI (public/samples/*.jpg): 640x480 JPEG, graded the same.

Then it writes
- src/data/photos.generated.js   what the <Photo> component reads (sizes, srcset, placeholder, alt, credit);
- public/images/credits.json     every photo's source, author, licence, attribution text and access date;
- docs/IMAGE_CREDITS.md          the same, for people.

Only real photographs with a reusable licence recorded in selection.json are built: nothing is generated,
upscaled or retouched beyond crop, resize and one global colour grade (no content changes).
"""
import argparse
import base64
import io
import json
import pathlib
import time
import urllib.error
import urllib.parse
import urllib.request

from PIL import Image, ImageDraw, ImageEnhance, ImageFont, ImageOps

HERE = pathlib.Path(__file__).resolve().parent
FRONTEND = HERE.parent.parent
REPO = FRONTEND.parent
REAL_IMAGES = REPO / "backend" / "sample_data" / "real_images"
UA = "CivicAI-image-pipeline/1.0 (open-source civic issue reporting project)"
RATIOS = {"16:9": 16 / 9, "4:3": 4 / 3, "1:1": 1.0, "3:4": 3 / 4}


def grade(im):
    """The house grade: a touch warmer, slightly softer saturation, gentle contrast, lifted blacks."""
    im = ImageEnhance.Color(im).enhance(0.9)
    im = ImageEnhance.Contrast(im).enhance(1.04)
    r, g, b = im.split()
    r = r.point(lambda v: min(255, int(v * 1.025 + 2)))
    b = b.point(lambda v: int(v * 0.965))
    im = Image.merge("RGB", (r, g, b))
    return im.point(lambda v: int(10 + v * (245 / 255)))


def crop_to(im, ratio, focus):
    w, h = im.size
    target = RATIOS[ratio]
    if w / h > target:
        cw, ch = round(h * target), h
    else:
        cw, ch = w, round(w / target)
    fx, fy = focus
    left = min(max(0, round(fx * w - cw / 2)), w - cw)
    top = min(max(0, round(fy * h - ch / 2)), h - ch)
    return im.crop((left, top, left + cw, top + ch))


def commons_url(original_url, width, max_width=1920):
    """Commons serves only its standard thumbnail widths (https://w.wiki/GHai); 1920 is the widest we output."""
    original_url = original_url.split("?", 1)[0]
    if width <= max_width:
        return original_url
    name = urllib.parse.urlparse(original_url).path.rsplit("/", 1)[-1]
    return original_url.replace("/wikipedia/commons/", "/wikipedia/commons/thumb/") + f"/{max_width}px-{name}"


def load_source(source, cache):
    if source["type"] == "local":
        return Image.open(REAL_IMAGES / source["file"])
    url = commons_url(source["original_url"], source["width"])
    key = cache / (source["title"].replace("/", "_")[:120])
    if not key.exists():
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        for attempt in range(5):
            try:
                with urllib.request.urlopen(req, timeout=120) as res:
                    key.write_bytes(res.read())
                break
            except urllib.error.HTTPError as exc:
                if exc.code != 429 or attempt == 4:
                    raise
                time.sleep(int(exc.headers.get("Retry-After") or 10))
        time.sleep(1.5)
    return Image.open(key)


def neutral_placeholder(entry):
    """A plainly labelled stand-in (no photo, no imitation of one) for an image we could not source and verify."""
    im = Image.new("RGB", (640, 480), (231, 226, 216))
    draw = ImageDraw.Draw(im)
    draw.rectangle((12, 12, 627, 467), outline=(159, 153, 143), width=2)
    big, small = ImageFont.load_default(size=30), ImageFont.load_default(size=18)
    draw.text((320, 200), "PLACEHOLDER", fill=(60, 56, 50), font=big, anchor="mm")
    draw.text((320, 245), entry["subject"], fill=(60, 56, 50), font=small, anchor="mm")
    draw.text((320, 280), "Real photo needed - see docs/IMAGE_CREDITS.md", fill=(110, 104, 96), font=small, anchor="mm")
    return im


def placeholder(im):
    tiny = im.copy()
    tiny.thumbnail((24, 24))
    buf = io.BytesIO()
    tiny.save(buf, "JPEG", quality=50)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


def attribution(credit):
    lic = credit["license"]
    if lic.upper().startswith("CC0") or "public domain" in lic.lower():
        return f'"{credit["title"]}" by {credit["author"]}, {lic}, via {credit["via"]}'
    return f'"{credit["title"]}" by {credit["author"]}, {lic} ({credit["license_url"]}), via {credit["via"]}'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", default=str(REPO / ".image-cache"))
    args = parser.parse_args()
    cache = pathlib.Path(args.cache)
    cache.mkdir(parents=True, exist_ok=True)
    selection = json.loads((HERE / "selection.json").read_text(encoding="utf-8"))
    out_dir = FRONTEND / "public" / "images"
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("*.avif"):
        old.unlink()
    for old in out_dir.glob("*.webp"):
        old.unlink()

    photos, credits = {}, []
    for entry in selection["photos"]:
        src = entry["source"]
        im = ImageOps.exif_transpose(load_source(src, cache)).convert("RGB")
        im = grade(crop_to(im, entry["ratio"], entry.get("focus", (0.5, 0.5))))
        widths = [w for w in entry["widths"] if w <= im.width] or [im.width]
        files = {"avif": [], "webp": []}
        for w in widths:
            frame = im.resize((w, round(w / RATIOS[entry["ratio"]])), Image.LANCZOS)
            for ext, opts in (("avif", {"quality": 52}), ("webp", {"quality": 74, "method": 6})):
                name = f"{entry['id']}-{w}.{ext}"
                frame.save(out_dir / name, ext.upper(), **opts)
                files[ext].append({"src": f"/images/{name}", "w": w, "bytes": (out_dir / name).stat().st_size})
        top = widths[-1]
        photos[entry["id"]] = {
            "alt": entry["alt"],
            "ratio": entry["ratio"],
            "width": top,
            "height": round(top / RATIOS[entry["ratio"]]),
            "avif": ", ".join(f"{f['src']} {f['w']}w" for f in files["avif"]),
            "webp": ", ".join(f"{f['src']} {f['w']}w" for f in files["webp"]),
            "fallback": files["webp"][-1]["src"],
            "placeholder": placeholder(im),
            "credit": src["credit_line"] if "credit_line" in src else None,
        }
        credit = {k: src[k] for k in ("title", "author", "license", "license_url", "source_url", "accessed")}
        credit.update(id=entry["id"], use=entry["use"], place=entry.get("place", ""), via=src["via"],
                      files=[f["src"] for f in files["avif"] + files["webp"]])
        credit["attribution"] = attribution(credit)
        photos[entry["id"]]["credit"] = credit["attribution"]
        credits.append(credit)
        sizes = ", ".join(f"{f['w']}:{f['bytes'] // 1024}KB" for f in files["avif"])
        print(f"{entry['id']:<22} {entry['ratio']:>4}  avif {sizes}")

    sample_dir = FRONTEND / "public" / "samples"
    for entry in selection["samples"]:
        src = entry["source"]
        im = ImageOps.exif_transpose(load_source(src, cache)).convert("RGB")
        im = grade(crop_to(im, "4:3", entry.get("focus", (0.5, 0.5)))).resize((640, 480), Image.LANCZOS)
        im.save(sample_dir / entry["file"], "JPEG", quality=86, optimize=True)
        credit = {k: src[k] for k in ("title", "author", "license", "license_url", "source_url", "accessed")}
        credit.update(id=f"sample:{entry['file']}", use=entry["use"], place=entry.get("place", ""), via=src["via"],
                      files=[f"/samples/{entry['file']}"])
        credit["attribution"] = attribution(credit)
        credits.append(credit)
        print(f"sample {entry['file']:<22} {(sample_dir / entry['file']).stat().st_size // 1024}KB")

    for entry in selection.get("placeholders", []):
        neutral_placeholder(entry).save(sample_dir / entry["file"], "JPEG", quality=86, optimize=True)
        print(f"placeholder {entry['file']}")

    (out_dir / "credits.json").write_text(json.dumps(credits, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    js = ("// Generated by frontend/scripts/images/build_images.py from selection.json - do not edit by hand.\n"
          "// Real, licensed photographs only; credits in public/images/credits.json and docs/IMAGE_CREDITS.md.\n"
          f"export const PHOTOS = Object.freeze({json.dumps(photos, indent=2, ensure_ascii=False)})\n\n"
          f"export const PHOTO_CREDITS = Object.freeze({json.dumps([{k: c[k] for k in ('id', 'use', 'title', 'author', 'license', 'license_url', 'source_url', 'via', 'place')} for c in credits], indent=2, ensure_ascii=False)})\n")
    data_dir = FRONTEND / "src" / "data"
    data_dir.mkdir(exist_ok=True)
    (data_dir / "photos.generated.js").write_text(js, encoding="utf-8")

    lines = ["# Image credits", "",
             "Every photograph in CivicAI is a real photograph used under the licence named below. Nothing is",
             "AI-generated. The only changes are cropping, resizing and one global colour grade, applied the same way",
             "to every photo by `frontend/scripts/images/build_images.py`. That script also writes",
             "`frontend/public/images/credits.json`. The app's About page shows the same list.", "",
             "Licences that require it (CC BY, CC BY-SA) are credited with author, licence and source. Adapted",
             "CC BY-SA photos (cropped and graded) remain under CC BY-SA.", "",
             "| Photo | Used for | Author | Licence | Source | Accessed |", "|---|---|---|---|---|---|"]
    for c in credits:
        lines.append(f"| {c['title']}{(' (' + c['place'] + ')') if c['place'] else ''} | {c['use']} | {c['author']} | "
                     f"[{c['license']}]({c['license_url']}) | [{c['via']}]({c['source_url']}) | {c['accessed']} |")
    if selection.get("placeholders"):
        lines += ["", "## Shopping list (placeholders in use)", "",
                  "No real, verifiably licensed Indian photo was found for these, so the app shows a plainly labelled",
                  "neutral placeholder. To replace one: find a photo with a reusable licence (CC0, CC BY, CC BY-SA, or",
                  "your own with consent), add it to `frontend/scripts/images/selection.json` under `samples` with its",
                  "credit, remove the placeholder entry and re-run the build script.", ""]
        for e in selection["placeholders"]:
            lines += [f"### `frontend/public/samples/{e['file']}`", "",
                      f"- Subject: {e['subject']}", f"- Size: {e['size']}", f"- Used by: {e['use']}",
                      f"- Requirements: {e['notes']}", "- Search queries:"]
            lines += [f"  - `{q}`" for q in e["queries"]]
            lines.append("")
    lines += [""] + ['## Video', '', '| Video | Used for | Author | Licence | Source | Changes | Accessed |', '|---|---|---|---|---|---|---|', '| Motijhil Road - Lalbagh - Murshidabad 2017-03-28 5846.webm (Murshidabad, West Bengal) | Landing manifesto background (`frontend/public/video/street-loop.*`) | Biswarup Ganguly | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0) | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Motijhil_Road_-_Lalbagh_-_Murshidabad_2017-03-28_5846.webm) | Seconds 4-17 only, slowed to 0.83x, scaled to 1280x720, colour graded, end cross-faded into the start, sound removed | 2026-12-22 |', '']
    lines += ["## 3D assets", "",
              "The 3D street scenes are modelled procedurally in code (`frontend/src/components/three`). They use no",
              "downloaded models or textures, so there is nothing to credit.", ""]
    (REPO / "docs" / "IMAGE_CREDITS.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"{len(photos)} photos, {len(selection['samples'])} samples, "
          f"{len(selection.get('placeholders', []))} placeholders, {len(credits)} credits")


if __name__ == "__main__":
    main()
