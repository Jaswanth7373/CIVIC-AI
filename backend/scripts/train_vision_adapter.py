"""Train the CLIP adapter (ai/vision/adapter.py) and the check of marked areas (ai/vision/region_check.py) from photos.

    python scripts/collect_training_photos.py restore       # once: fetch the curated training photos
    python scripts/train_vision_adapter.py --embed-only --shard 0/2      # optional: two of these side by side
    python scripts/train_vision_adapter.py                  # fit, report on unseen photos, save

Data
    core    ``sample_data/real_images`` (134 photos). The "dev" half (even positions per class, as in
            scripts/evaluate_vision.py) is for training, the "test" half is only for the report: the same 64 photos as
            for every earlier version, so versions can be compared.
    extra   ``sample_data/training_photos.json`` (labels and credits; the pictures are in ml_models/datasets, not in
            git). About a quarter of each category is held out as a second, larger test set. Photos of the same
            photographer, and photos that look like the same scene (dataset collections often have one street many
            times), are never on both sides. Rows with ``"like"`` show things in good order ("other"), named after the
            category they are mistaken for: a clean road is like ``road_crack``, a closed cover like ``open_manhole``.

Steps (all on this machine)
1. CLIP embeddings of every photo: the crops the region analyzer encodes at run time (full photo + 9 tiles) and its
   zero-shot distribution with the adapter switched off. Cached per photo, so an interrupted run continues.
2. Training photos only: regularisation C, blend weight alpha and the weight of the core photos (one of them counts as
   1-8 extra photos, because there are ten times fewer) by grouped 5-fold cross-validation (three times), then a class-balanced
   logistic regression on all training photos. The score is the mean of the macro recall on the core and on the extra
   photos, so neither collection and no small category is given up for the other.
3. Confidence temperature fitted on the out-of-fold predictions, saved in ml_models/vision/calibration.json.
4. The check of marked areas: the same kind of model on single crops. Damage photos teach it with the crops where the text
   comparison sees that damage, "other" photos with all of their crops. C, the mix with the text comparison and the photo
   gate are chosen by the same cross-validation: areas found on damage photos minus photos in good order that get a mark.
5. Report on both test sets, which steps 2-4 never saw: sample_data/vision_adapter_eval.json, next to the adapter that
   was installed before (``previous``).

Many open-manhole photos come from one collection with a strong HDR look. So that the look itself does not become a
sign of a manhole, that collection's intact covers are in "other", and some training photos of the remaining categories
are added a second time with a similar effect (``hdr_look``).

Requires the production ML packages (sentence-transformers, scikit-learn) and the CLIP model.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "scripts"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

import numpy as np  # noqa: E402

CORE_DIR = BACKEND / "sample_data" / "real_images"
EXTRA_LIST = BACKEND / "sample_data" / "training_photos.json"
EXTRA_DIR = BACKEND / "ml_models" / "datasets" / "civic_photos"
C_GRID = (0.3, 1.0, 3.0, 10.0)
REGION_C_GRID = (1.0, 3.0, 10.0)
MIX_GRID = (0.5, 0.6, 0.7, 0.8, 0.9)
PHOTO_GATE_GRID = (0.0, 0.2, 0.35, 0.5)
CORE_WEIGHTS = (1.0, 3.0, 5.0, 8.0)
ALPHA_GRID = tuple(round(a, 2) for a in np.linspace(0.0, 1.0, 11))
CV_REPEATS = 3            # a single 5-fold split picks a different winner from run to run
HOLD_OUT = 0.25
SAME_SCENE = 0.90         # CLIP similarity from which two photos count as the same scene
HDR_SHARE = 0.25          # share of the non-manhole training photos that get an HDR-look copy


def _hash(text: str) -> float:
    """Deterministic pseudo-random number 0-1 from a string (stable between runs and machines)."""
    return int(hashlib.sha1(text.encode("utf-8")).hexdigest()[:8], 16) / 0xFFFFFFFF


def load_samples() -> tuple[list[dict], list[dict]]:
    """Core photos (split ``train`` / ``core_test``) and extra photos (split set later by ``split_extra``)."""
    from evaluate_vision import split_samples

    manifest = json.loads((CORE_DIR / "manifest.json").read_text(encoding="utf-8"))["images"]
    core = [{"file": i["file"], "label": i["label"]} for i in manifest]
    dev = {s["file"] for s in split_samples(core, "dev")}
    core = [{"id": "core_" + Path(s["file"]).stem, "path": CORE_DIR / s["file"], "label": s["label"],
             "split": "train" if s["file"] in dev else "core_test", "group": "core_" + s["file"], "hdr": False}
            for s in core]
    if not EXTRA_LIST.is_file():
        return core, []
    # Photographers in the core test half: their other photos often show the same event, so they are not used at all.
    test_authors = {i["author"] for i in manifest if i.get("author") and i["file"] not in dev}
    extra = []
    for p in json.loads(EXTRA_LIST.read_text(encoding="utf-8"))["photos"]:
        path = EXTRA_DIR / "photos" / f"{p['id']}.jpg"
        if path.is_file() and (p["source"] == "huggingface" or p["author"] not in test_authors):
            # Dataset collections name one author for thousands of unrelated photos: only look-alikes are grouped there.
            group = p["id"] if p["source"] == "huggingface" or not p["author"] else p["author"]
            extra.append({"id": p["id"], "path": path, "label": p["label"], "group": group, "hdr": False,
                          "like": p.get("like")})
    return core, extra


def split_extra(core: list[dict], extra: list[dict], cache: Path) -> list[dict]:
    """Extra photos with ``group`` (photographer + same scene) and ``split``, plus the HDR-look training copies."""
    def full_photo(sample):
        with np.load(cache / f"{sample['id']}.npz") as data:
            return data["crops"][0] / np.linalg.norm(data["crops"][0])

    E = np.array([full_photo(s) for s in extra])
    T = np.array([full_photo(s) for s in core if s["split"] == "core_test"])
    keep = np.flatnonzero((E @ T.T).max(1) < SAME_SCENE)      # nothing that resembles a core test photo
    extra, E = [extra[k] for k in keep], E[keep]

    parent = {}

    def root(name):
        while parent.setdefault(name, name) != name:
            name = parent[name]
        return name

    for i, j in zip(*np.where(np.triu(E @ E.T, 1) >= SAME_SCENE)):
        parent[root(extra[i]["group"])] = root(extra[j]["group"])
    groups = defaultdict(list)
    for s in extra:
        s["group"] = root(s["group"])
        groups[s["group"]].append(s)
    # Hold out whole groups, category by category (the category most of the group's photos have).
    totals, held = Counter(s["label"] for s in extra), Counter()
    for name in sorted(groups, key=_hash):
        members = Counter(s["label"] for s in groups[name])
        fits = all(held[label] + n <= HOLD_OUT * totals[label] + 1 for label, n in members.items())
        if fits:
            held.update(members)
        for s in groups[name]:
            s["split"] = "extra_test" if fits else "train"
    copies = [{**s, "id": s["id"] + "_hdr", "hdr": True} for s in extra
              if s["split"] == "train" and s["label"] != "open_manhole" and _hash("hdr" + s["id"]) < HDR_SHARE]
    return extra + copies


def split_fine(core: list[dict], known: list[dict], fine: list[dict], cache: Path) -> list[dict]:
    """Splits the photos of things in good order, without moving any earlier photo to the other side.

    A photo that looks like an earlier one goes to that side; of the other groups (photographer + same scene) about a
    quarter per kind (``like``) is held out.
    """
    def full(sample):
        with np.load(cache / f"{sample['id']}.npz") as data:
            return data["crops"][0] / np.linalg.norm(data["crops"][0])

    known = [s for s in known if not s["hdr"]]
    F, K = np.array([full(s) for s in fine]), np.array([full(s) for s in known])
    tests = np.array([s["split"] != "train" for s in known])
    near = F @ K.T >= SAME_SCENE
    side = {"train": near[:, ~tests].any(1), "test": near[:, tests].any(1)}
    authors = {s["group"]: s["split"] for s in known}
    parent = {}

    def root(name):
        while parent.setdefault(name, name) != name:
            name = parent[name]
        return name

    for i, j in zip(*np.where(np.triu(F @ F.T, 1) >= SAME_SCENE)):
        parent[root(fine[i]["group"])] = root(fine[j]["group"])
    groups = defaultdict(list)
    for k, s in enumerate(fine):
        original = s["group"]
        s["group"] = root(original)
        s["_side"] = {name for name in side if side[name][k]}
        if original in authors:
            s["_side"].add("train" if authors[original] == "train" else "test")
        groups[s["group"]].append(s)
    totals, held, out = Counter(s["like"] for s in fine), Counter(), []
    for name in sorted(groups, key=_hash):
        members = groups[name]
        ties = set().union(*(s.pop("_side") for s in members))
        kinds = Counter(s["like"] for s in members)
        if len(ties) == 2:
            continue                                # resembles photos on both sides: not used
        if ties:
            test = ties == {"test"}
        else:
            test = all(held[kind] + n <= HOLD_OUT * totals[kind] + 1 for kind, n in kinds.items())
        if test:
            held.update(kinds)
        out += [{**s, "split": "extra_test" if test else "train"} for s in members]
    return out + [{**s, "id": s["id"] + "_hdr", "hdr": True} for s in out
                  if s["split"] == "train" and s["like"] != "open_manhole" and _hash("hdr" + s["id"]) < HDR_SHARE]


def hdr_look(img):
    """Exaggerated local contrast, like the HDR filter in one of the source collections."""
    import cv2

    lab = cv2.cvtColor(cv2.detailEnhance(img, sigma_s=12, sigma_r=0.3), cv2.COLOR_BGR2LAB)
    lab[:, :, 0] = cv2.createCLAHE(clipLimit=4.0, tileGridSize=(8, 8)).apply(lab[:, :, 0])
    return cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)


def embed(samples, cache: Path, shard: tuple[int, int] = (0, 1)) -> None:
    """Write ``cache/<id>.npz`` (crops, zero-shot distribution) for every sample that has none yet."""
    todo = [s for s in samples if not (cache / f"{s['id']}.npz").is_file()]
    todo = [s for k, s in enumerate(todo) if k % shard[1] == shard[0]]
    if not todo:
        return
    os.environ["VISION_ADAPTER"] = "off"   # zero-shot distribution only
    import django
    django.setup()
    from ai.vision import config as vcfg
    from ai.vision.model import load_clip_encoder
    from ai.vision.preprocessing import load_image, resize_for_model
    from ai.vision.regions import RegionAnalyzer

    cache.mkdir(parents=True, exist_ok=True)
    analyzer, tta = RegionAnalyzer(load_clip_encoder()), vcfg.tta_enabled()
    started = time.perf_counter()
    for n, s in enumerate(todo, 1):
        work = resize_for_model(load_image(s["path"]))
        if s["hdr"]:
            work = hdr_look(work)
        embedded = analyzer.embed_crops(work, tta=tta)
        zero_shot = analyzer.analyze(work, tta=tta, embedded=embedded)["label_probs"]
        partial = cache / f"{s['id']}.part.npz"
        np.savez(partial, crops=embedded[1], zs=np.array(list(zero_shot.values())), classes=list(zero_shot))
        partial.replace(cache / f"{s['id']}.npz")
        if n % 50 == 0 or n == len(todo):
            print(f"  embedded {n}/{len(todo)} ({time.perf_counter() - started:.0f} s)", flush=True)


def metrics(P, y, classes) -> dict:
    predicted = P.argmax(1)
    recall = {c: round(float((predicted[y == k] == k).mean()), 3) for k, c in enumerate(classes) if (y == k).any()}
    precision = {c: round(float((y[predicted == k] == k).mean()), 3) if (predicted == k).any() else None
                 for k, c in enumerate(classes) if (y == k).any()}
    return {"photos": len(y), "accuracy": round(float((predicted == y).mean()), 4),
            "macro_recall": round(float(np.mean(list(recall.values()))), 4), "recall": recall, "precision": precision,
            "support": {c: int((y == k).sum()) for k, c in enumerate(classes) if (y == k).any()}}


def _softmax(logits):
    p = np.exp(logits - logits.max(1, keepdims=True))
    return p / p.sum(1, keepdims=True)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--output", type=Path, default=BACKEND / "sample_data" / "vision_adapter_eval.json")
    parser.add_argument("--cache", type=Path, default=EXTRA_DIR / "embeddings")
    parser.add_argument("--embed-only", action="store_true", help="only compute the missing embeddings")
    parser.add_argument("--shard", default="0/1", help="i/n: compute only every n-th missing embedding")
    parser.add_argument("--no-save", action="store_true", help="measure only; do not write the adapter")
    args = parser.parse_args(argv)
    started = time.perf_counter()

    core, extra = load_samples()
    index, count = (int(v) for v in args.shard.split("/"))
    embed(core + extra, args.cache, (index, count))
    if not all((args.cache / f"{s['id']}.npz").is_file() for s in core + extra):
        print("The other shards are still working: run this again without --shard when they are done.")
        return 0
    fine = [s for s in extra if s["like"]]
    samples = core + (split_extra(core, [s for s in extra if not s["like"]], args.cache) if extra else [])
    if fine:
        samples += split_fine(core, samples, fine, args.cache)
    embed(samples, args.cache)      # the HDR-look copies of the training photos
    if args.embed_only:
        return 0

    from joblib import Parallel, delayed
    from sklearn.linear_model import LogisticRegression
    from sklearn.model_selection import StratifiedGroupKFold

    from ai import config as ai_config
    from ai.vision import adapter as adapter_mod
    from ai.vision import calibration as calib
    from ai.vision import region_check as check_mod
    from ai.vision.regions import REGION_MODEL_VERSION

    crops, zero_shot, classes = [], [], None
    for s in samples:
        with np.load(args.cache / f"{s['id']}.npz") as data:
            classes = classes or [str(c) for c in data["classes"]]
            crops.append(data["crops"])
            zero_shot.append(data["zs"])
    X = np.array([adapter_mod.features(c) for c in crops])
    Z = np.array(zero_shot, dtype=np.float64)
    y = np.array([classes.index(s["label"]) for s in samples])
    split = np.array([s["split"] for s in samples])
    hdr = np.array([s["hdr"] for s in samples])
    groups = np.array([s["group"] for s in samples])
    train = split == "train"
    Xt, yt, Zt, gt, real = X[train], y[train], Z[train], groups[train], ~hdr[train]
    is_core = np.array([s["id"].startswith("core_") for s in samples])[train]
    n = len(classes)

    def fit(c, rows, core_weight):
        return LogisticRegression(C=c, max_iter=5000, class_weight="balanced").fit(
            Xt[rows], yt[rows], sample_weight=np.where(is_core[rows], core_weight, 1.0))

    # -- model selection on the training photos only (scored on unmodified photos) ---------------------------------
    repeats = [list(StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=seed).split(Xt, yt, gt))
               for seed in range(CV_REPEATS)]

    def out_of_fold(setting):
        """Predictions for every training photo by models that did not see it, averaged over the repeats."""
        core_weight, c = setting
        oof = np.zeros((len(yt), n))
        for folds in repeats:
            for a, b in folds:
                oof[b] += _full_proba(fit(c, a, core_weight), Xt[b], n) / len(repeats)
        return oof

    settings = [(w, c) for w in CORE_WEIGHTS for c in C_GRID]
    predictions = Parallel(n_jobs=4)(delayed(out_of_fold)(setting) for setting in settings)
    parts = [m for m in (is_core, ~is_core & real) if m.any()]
    best = None
    for (core_weight, c), oof in zip(settings, predictions):
        for alpha in ALPHA_GRID:
            P = alpha * oof + (1 - alpha) * Zt
            score = float(np.mean([metrics(P[m], yt[m], classes)["macro_recall"] for m in parts]))
            if best is None or score > best["score"] + 1e-9:
                best = {"C": c, "alpha": alpha, "core_weight": core_weight, "score": score, "oof": oof}
    alpha = best["alpha"]
    blend = alpha * best["oof"] + (1 - alpha) * Zt
    best["cv"] = {"score": round(best["score"], 4), "all": metrics(blend[real], yt[real], classes),
                  "core": metrics(blend[is_core], yt[is_core], classes)}
    print(f"Selected by cross-validation: C={best['C']}, alpha={alpha}, core weight {best['core_weight']}: accuracy "
          f"{best['cv']['all']['accuracy']:.3f} on {int(real.sum())} training photos, "
          f"{best['cv']['core']['accuracy']:.3f} on the {int(is_core.sum())} core ones")
    clf = fit(best["C"], np.arange(len(yt)), best["core_weight"])
    coef, intercept = _full_coef(clf, n, X.shape[1])

    # -- calibration from out-of-fold predictions ----------------------------------------------------------------------
    blend = blend[real]
    pairs = [({c: float(p[k]) for k, c in enumerate(classes)}, classes[t]) for p, t in zip(blend, yt[real])]
    temperature = calib.fit_temperature(pairs)

    def ece(P, truth, t=None):
        rows = []
        for p, k in zip(P, truth):
            q = {c: float(p[i]) for i, c in enumerate(classes)}
            q = calib.apply_temperature(q, t) if t else q
            top = max(q, key=q.get)
            rows.append((q[top], top == classes[k]))
        return calib.expected_calibration_error(rows)

    # -- report on photos that were never used above -----------------------------------------------------------------------
    previous = None
    if adapter_mod.ADAPTER_FILE.is_file():
        try:
            previous = adapter_mod.Adapter(json.loads(adapter_mod.ADAPTER_FILE.read_text(encoding="utf-8")))
        except (ValueError, KeyError):
            pass
    learned = _softmax(X @ coef.T + intercept)
    tests = {}
    for name in ("core_test", "extra_test"):
        mask = split == name
        if not mask.any():
            continue
        P = alpha * learned[mask] + (1 - alpha) * Z[mask]
        tests[name] = {"new": {**metrics(P, y[mask], classes), "ece": ece(P, y[mask], temperature)},
                       "zero_shot": metrics(Z[mask], y[mask], classes)}
        if previous is not None and previous.meta.get("trained_on") != int(train.sum()):
            old = []
            for k in np.flatnonzero(mask):
                blended, _ = previous.blend(dict(zip(classes, Z[k])), crops[k])
                old.append([blended[c] for c in classes])
            tests[name]["previous"] = metrics(np.array(old), y[mask], classes)
        wrong = [{"photo": samples[k]["id"], "true": classes[y[k]], "predicted": classes[int(p.argmax())]}
                 for k, p in zip(np.flatnonzero(mask), P) if p.argmax() != y[k]]
        tests[name]["mistakes"] = wrong
    blend_all = alpha * learned + (1 - alpha) * Z
    region = train_region_check(crops, y, split, hdr, samples, classes, repeats[0], train, best["oof"] * alpha
                                + (1 - alpha) * Zt, blend_all, is_core)
    version = f"{REGION_MODEL_VERSION}+{adapter_mod.ADAPTER_VERSION}:{ai_config.CLIP_MODEL}"
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    report = {
        "generated_at": now, "model_version": version, "clip_model": ai_config.CLIP_MODEL,
        "training_photos": {"total": int(real.sum()), "hdr_look_copies": int((~real).sum()),
                            "per_class": {c: int(((yt == k) & real).sum()) for k, c in enumerate(classes)}},
        "selection": {"C": best["C"], "alpha": alpha, "core_weight": best["core_weight"], "cross_validation": best["cv"]},
        "calibration": {"temperature": temperature, "ece_before": ece(blend, yt[real]),
                        "ece_after": ece(blend, yt[real], temperature)},
        "test": tests, "marked_areas": region["report"], "wall_time_s": round(time.perf_counter() - started, 1),
        "note": "test photos were never used for fitting, model selection or calibration",
    }
    for name, t in tests.items():
        for who in ("zero_shot", "previous", "new"):
            if who in t:
                print(f"{name:<11}{who:<10} accuracy {t[who]['accuracy']:.3f}  macro recall {t[who]['macro_recall']:.3f}"
                      f"  {t[who]['recall']}")
    for name, t in region["report"]["test"].items():
        for who in ("text_only", "checked"):
            print(f"marked areas, {name:<11}{who:<10} photos in good order with a mark {t[who]['false_marks']:.3f}  "
                  f"problems found {t[who]['found']:.3f}  {t[who]['false_marks_by_kind']}")
    args.output.write_text(json.dumps(report, indent=2), encoding="utf-8", newline="\n")
    print(f"Report written to {args.output}")
    if args.no_save:
        return 0
    adapter_mod.save(adapter_mod.ADAPTER_FILE, classes=classes, coef=coef, intercept=intercept, alpha=alpha,
                     meta={"trained_on": int(train.sum()), "C": best["C"], "core_weight": best["core_weight"],
                           "fitted_at": now,
                           "images": "real_images (dev half) + training_photos.json (training part)",
                           "test_accuracy": {k: t["new"]["accuracy"] for k, t in tests.items()}})
    check_mod.save(check_mod.CHECK_FILE, **region["model"], meta={
        "trained_on": int(train.sum()), "C": region["report"]["selection"]["C"], "fitted_at": now,
        "test_false_marks": {k: t["checked"]["false_marks"] for k, t in region["report"]["test"].items()},
        "test_found": {k: t["checked"]["found"] for k, t in region["report"]["test"].items()}})
    print(f"Region check written to {check_mod.CHECK_FILE}")
    calib.save_entry(version, {
        "method": "temperature", "temperature": temperature, "fitted_on": int(real.sum()),
        "split": "training photos (out-of-fold)", "ece_before": report["calibration"]["ece_before"],
        "ece_after": report["calibration"]["ece_after"], "fitted_at": now,
        "images": "real_images + training_photos"})
    print(f"Adapter written to {adapter_mod.ADAPTER_FILE}; calibration T={temperature} for {version}")
    return 0


def text_gates(crops) -> tuple[np.ndarray, list[str], list[int]]:
    """(photos, crops, labels) text comparison of the region analyzer for cached embeddings."""
    os.environ["VISION_ADAPTER"] = "off"
    import django
    django.setup()
    from ai.vision.model import load_clip_encoder
    from ai.vision.regions import RegionAnalyzer, gated_scores

    analyzer = RegionAnalyzer(load_clip_encoder())
    labels, cats, context, prompts = analyzer.label_table()
    text = analyzer.text_matrix(prompts)
    gates = np.array([gated_scores(c, text, labels, context)[0] for c in crops])
    return gates, cats, [i for i, ctx in enumerate(context) if not ctx]


def train_region_check(crops, y, split, hdr, samples, classes, folds, train, photo_oof, photo_all, is_core) -> dict:
    from joblib import Parallel, delayed
    from sklearn.linear_model import LogisticRegression

    from ai.vision import region_check as check_mod
    from ai.vision.regions import RegionAnalyzer

    fine_k = classes.index(check_mod.FINE)
    named = [c for c in classes if c != check_mod.FINE]
    gates, cats, defect_idx = text_gates(crops)
    text = np.stack([gates[:, :, [i for i in defect_idx if cats[i] == c]].max(2) for c in named], 2)   # photo, crop, category
    mass = np.stack([gates[:, :, [i for i in defect_idx if cats[i] == c]].sum(2) for c in named], 2)
    F = np.array([check_mod.features(c) for c in crops])                                               # photo, crop, 2 d
    kinds = np.array([s.get("like") or "other scenes" for s in samples])
    rows = np.flatnonzero(train)

    def fit(c, photos, core):
        xs, ys, ws = [], [], []
        for k, core_photo in zip(photos, core):
            use = np.arange(F.shape[1])
            if y[k] != fine_k:
                use = np.flatnonzero((mass[k, :, named.index(classes[y[k]])] >= 0.25) | (use == 0))
            xs.append(F[k, use])
            ys += [y[k]] * len(use)
            ws += [(3.0 if core_photo else 1.0) / len(use)] * len(use)
        ws = np.array(ws)
        return LogisticRegression(C=c, max_iter=3000, class_weight="balanced").fit(
            np.concatenate(xs), ys, sample_weight=ws * len(ws) / ws.sum())

    def predict(clf, photos):
        flat = _full_proba(clf, F[photos].reshape(-1, F.shape[2]), len(classes))
        return flat.reshape(len(photos), F.shape[1], len(classes))

    def fold_job(c, a, b):
        return b, predict(fit(c, rows[a], is_core[a]), rows[b])

    def score(shown, photos) -> dict:
        """``shown``: (photos, categories) an area of this category is marked."""
        truth, kind = y[photos], kinds[photos]
        good = truth == fine_k
        by_kind = {str(k): round(float(shown[good & (kind == k)].any(1).mean()), 3) for k in sorted(set(kind[good]))}
        found = {c: round(float(shown[truth == classes.index(c), j].mean()), 3) for j, c in enumerate(named)
                 if (truth == classes.index(c)).any()}
        return {"false_marks": round(float(shown[good].any(1).mean()), 4), "false_marks_by_kind": by_kind,
                "photos_in_good_order": int(good.sum()), "found": round(float(np.mean(list(found.values()))), 4),
                "found_by_category": found, "problem_photos": int((~good).sum())}

    order = [classes.index(c) for c in named]
    selection = None
    unmodified = ~hdr[rows]
    jobs = Parallel(n_jobs=3)(delayed(fold_job)(c, a, b) for c in REGION_C_GRID for a, b in folds)
    for g, c in enumerate(REGION_C_GRID):
        P = np.zeros((len(rows), F.shape[1], len(classes)))
        for b, p in jobs[g * len(folds):(g + 1) * len(folds)]:
            P[b] = p
        for mix in MIX_GRID:
            for gate in PHOTO_GATE_GRID:
                factor = check_mod.photo_factor(photo_oof[:, order], photo_oof[:, [fine_k]], gate)
                conf = (mix * P[:, :, order] + (1 - mix) * text[rows]) * np.reshape(factor, (-1, 1, len(order))
                                                                                   if np.ndim(factor) else ())
                s = score((conf >= check_mod.MIN_CONFIDENCE).any(1)[unmodified], rows[unmodified])
                value = s["found"] - float(np.mean(list(s["false_marks_by_kind"].values())))
                if selection is None or value > selection["value"] + 1e-9:
                    selection = {"value": round(value, 4), "C": c, "mix": mix, "photo_gate": gate, "cross_validation": s}
    print(f"Marked areas: C={selection['C']}, mix={selection['mix']}, photo gate {selection['photo_gate']}: good photos "
          f"with a mark {selection['cross_validation']['false_marks']:.3f}, problems found "
          f"{selection['cross_validation']['found']:.3f} (cross-validation)")
    coef, intercept = _full_coef(fit(selection["C"], rows, is_core), len(classes), F.shape[2])
    model = {"classes": classes, "coef": coef, "intercept": intercept, "mix": selection["mix"],
             "photo_gate": selection["photo_gate"]}

    # The test photos go through the code the application runs.
    check = check_mod.RegionCheck({**model, "clip_model": ""})
    tests = {}
    for name in ("core_test", "extra_test"):
        photos = np.flatnonzero(split == name)
        if not len(photos):
            continue
        result = {}
        for who, used in (("text_only", None), ("checked", check)):
            shown = np.zeros((len(photos), len(named)), dtype=bool)
            for n, k in enumerate(photos):
                conf, _ = RegionAnalyzer.region_confidence(gates[k], crops[k], defect_idx, cats,
                                                           dict(zip(classes, photo_all[k])), used)
                for j, c in enumerate(named):
                    shown[n, j] = (conf[:, [i for i in defect_idx if cats[i] == c]] >= check_mod.MIN_CONFIDENCE).any()
            result[who] = score(shown, photos)
            if used is not None:
                result["marked_by_mistake"] = [
                    {"photo": samples[k]["id"], "kind": str(kinds[k]), "marked": [c for j, c in enumerate(named) if shown[n, j]]}
                    for n, k in enumerate(photos) if y[k] == fine_k and shown[n].any()]
        tests[name] = result
    return {"model": model, "report": {"selection": selection, "test": tests}}


def _full_proba(clf, X, n_classes):
    """Probabilities over all classes even if a fold lacked one."""
    out = np.zeros((len(X), n_classes))
    out[:, clf.classes_] = clf.predict_proba(X)
    return out


def _full_coef(clf, n_classes, n_features):
    coef = np.full((n_classes, n_features), 0.0)
    intercept = np.full(n_classes, -30.0)   # a class absent from training is never predicted by the adapter
    coef[clf.classes_] = clf.coef_
    intercept[clf.classes_] = clf.intercept_
    return coef, intercept


if __name__ == "__main__":
    sys.exit(main())
