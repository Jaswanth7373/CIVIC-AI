"""Vision Intelligence Engine V2: one photo in, a structured report and annotated panels out.

Steps (each timed in ``report["timings_ms"]``):

1. **load**      - decode (EXIF orientation honoured), long side capped at ``ANALYSIS_MAX_SIDE``.
2. **quality**   - the existing quality gate (blur, darkness, glare ...), so V1 and V2 judge photos alike.
3. **route**     - CLIP scene probabilities per civic domain (``clip_checks.domain_scores``). In ``auto`` mode the
                   domains above ``ROUTE_MIN`` select which *trained* domain detectors run; a requested domain list
                   restricts the analysis to those domains.
4. **detect**    - open-vocabulary YOLOE-26 over the whole taxonomy (one pass; tiles for large photos) plus the
                   trained detectors of the routed domains; duplicates and label conflicts merged.
5. **verify**    - CLIP crop cross-check and the rules in :mod:`verification`.
6. **damage**    - damage regions, parents, damaged area, water coverage, safety notes (:mod:`damage`).
7. **report**    - domains, objects, counts, department suggestion, severity signals, review needs.
8. **render**    - panels (:mod:`render`).

Nothing in the report is made up: every label, box, mask and score comes from a model output, and statements
that a photo cannot support (a live wire, water depth, a working lamp) are never made.
"""
from __future__ import annotations

import time
from collections import Counter

from ai.exceptions import ModelUnavailableError
from ai.vision.preprocessing import image_quality, load_image, resize_for_model
from ai.vision.quality import assess_quality

from . import config as cfg
from . import damage as damage_mod
from . import detectors, taxonomy, verification
from .clip_checks import load_clip_checker
from .render import render_panels

ENGINE_VERSION = "vision-v2-1.0"
ANALYSIS_MAX_SIDE = 2048
STATUS_RANK = {verification.HIGH: 0, verification.REVIEW: 1, verification.UNIDENTIFIED: 2}


def _round_box(box):
    return [round(float(v), 1) for v in box]


def available() -> tuple[bool, str]:
    """Cheap check (no model loading) used before queueing work."""
    try:
        import ultralytics  # noqa: F401
    except ImportError:
        return False, "the 'ultralytics' package is not installed"
    status, detail = detectors.open_vocab_status()
    return status == "ready", detail


def describe() -> dict:
    status, detail = detectors.open_vocab_status()
    thresholds = cfg.load_calibration()
    return {
        "engine": ENGINE_VERSION,
        "open_vocabulary": {"model": detectors.weights_path().stem, "framework": "Ultralytics YOLOE-26",
                            "licence": "AGPL-3.0", "status": status, "detail": detail},
        "cross_check": {"model": "CLIP ViT-B/32 (sentence-transformers)", "role": "router and per-object check"},
        "domain_models": {domain: str(path.name) for domain, path in detectors.trained_domain_models().items()},
        "thresholds": thresholds,
        "taxonomy": {"domains": len(taxonomy.DOMAINS), "objects": len(taxonomy.OBJECTS),
                     "damage_types": sum(1 for o in taxonomy.OBJECTS.values() if o.is_damage)},
    }


def _select_domains(requested, clip_scores):
    if requested:
        return [d for d in requested if d in taxonomy.DOMAIN_BY_KEY]
    if not clip_scores:
        return []
    ranked = sorted(clip_scores["domains"].items(), key=lambda kv: -kv[1])
    return [key for key, p in ranked if p >= cfg.ROUTE_MIN][: cfg.MAX_DOMAINS]


def _domain_results(objects, clip_scores):
    best = Counter()
    counts = Counter()
    for obj in objects:
        if obj["status"] == verification.UNIDENTIFIED:
            continue
        domain = taxonomy.OBJECTS[obj["key"]].domain
        best[domain] = max(best[domain], obj["confidence"])
        counts[domain] += 1
    results = []
    for domain in taxonomy.DOMAINS:
        clip_p = clip_scores["domains"].get(domain.key) if clip_scores else None
        detection = best.get(domain.key, 0.0)
        if clip_p is None:
            score = detection
        else:
            score = cfg.ROUTE_CLIP_WEIGHT * clip_p + (1 - cfg.ROUTE_CLIP_WEIGHT) * detection
        if score <= 0 and not counts.get(domain.key):
            continue
        results.append({"key": domain.key, "label": domain.label, "score": round(score, 4),
                        "scene_probability": clip_p, "best_detection": round(detection, 4),
                        "objects": counts.get(domain.key, 0)})
    return sorted(results, key=lambda r: -r["score"])


def _department(objects, primary):
    """Category (and plain department hint) of the most severe identified damage, else of the primary domain."""
    damage = [o for o in objects if taxonomy.OBJECTS[o["key"]].is_damage and o["status"] != verification.UNIDENTIFIED]
    if damage:
        worst = max(damage, key=lambda o: (STATUS_RANK[o["status"]] == 0, taxonomy.OBJECTS[o["key"]].severity,
                                           o["confidence"]))
        domain = taxonomy.DOMAIN_BY_KEY[taxonomy.OBJECTS[worst["key"]].domain]
        return {"category": taxonomy.category_for(worst["key"]), "department_hint": domain.department_hint,
                "based_on": worst["id"]}
    if primary:
        domain = taxonomy.DOMAIN_BY_KEY[primary]
        return {"category": domain.category, "department_hint": domain.department_hint, "based_on": "scene"}
    return None


def _interpretation(primary, domains, objects, damage, quality) -> list[str]:
    """Plain sentences generated only from the results above."""
    lines = []
    if not primary:
        lines.append("No civic object or damage was identified with enough evidence.")
    else:
        lines.append(f"Main domain: {taxonomy.DOMAIN_BY_KEY[primary].label}.")
        others = [d["label"] for d in domains[1:] if d["objects"]]
        if others:
            lines.append("Also visible: " + ", ".join(others) + ".")
    for entry in damage["types"]:
        statuses = Counter(o["status"] for o in objects if o["key"] == entry["key"])
        parts = [f"{n} {verification.STATUS_LABELS[s].lower()}" for s, n in statuses.items()]
        lines.append(f"{entry['label']}: {entry['count']} region(s) ({', '.join(parts)}), "
                     f"{entry['area_ratio']:.1%} of the image.")
    if damage["water_coverage_ratio"] > 0:
        lines.append(f"Visible water covers about {damage['water_coverage_ratio']:.0%} of the image "
                     "(depth cannot be measured from a photo).")
    unidentified = sum(1 for o in objects if o["status"] == verification.UNIDENTIFIED)
    if unidentified:
        lines.append(f"{unidentified} region(s) could not be identified and are left unlabelled.")
    if quality.get("retake"):
        lines.append("Photo quality is poor; the result is less reliable.")
    return lines


def analyze(image, *, domains=None, ground_truth=None, tiled=None, render=True) -> dict:
    """Analyse one photo. ``domains``: optional list of domain keys (domain-specific analysis); ``ground_truth``:
    optional manually annotated objects ``[{key, box [x1,y1,x2,y2] in original pixels, polygon?}]`` (only drawn
    as a panel and compared; never produced by the engine). Returns ``{"report": {...}, "panels": {name: bytes}}``.
    Raises ModelUnavailableError when the detector is not installed."""
    timings = {}
    start = t0 = time.perf_counter()

    def lap(name):
        nonlocal t0
        now = time.perf_counter()
        timings[name] = round((now - t0) * 1000, 1)
        t0 = now

    original = load_image(image)
    oh, ow = original.shape[:2]
    bgr = resize_for_model(original, ANALYSIS_MAX_SIDE)
    h, w = bgr.shape[:2]
    scale = w / ow
    lap("load")

    q = image_quality(bgr)
    gate = assess_quality(bgr, q)
    lap("quality")

    detector = detectors.load_open_vocab()   # required; raises ModelUnavailableError with a reason
    try:
        checker = load_clip_checker()
        clip_error = None
    except ModelUnavailableError as exc:
        checker, clip_error = None, str(exc)
    requested = [d for d in (domains or []) if d in taxonomy.DOMAIN_BY_KEY]
    clip_scores = checker.domain_scores(bgr) if checker else None
    routed = _select_domains(requested, clip_scores)
    lap("route")

    keys = {k for k, o in taxonomy.OBJECTS.items() if o.domain in requested} if requested else None
    raw = detector.predict(bgr, tiled=tiled, keys=keys)
    used_models = [detector.source]
    model_errors = {}
    for domain in routed:
        try:
            trained = detectors.load_domain_detector(domain)
        except ModelUnavailableError as exc:
            model_errors[domain] = str(exc)
            continue
        if trained is not None:
            raw += trained.predict(bgr, tiled=tiled)
            used_models.append(trained.source)
    merged = detectors.merge_detections(raw)
    lap("detect")

    thresholds = cfg.load_calibration()
    crops = checker.verify_crops(bgr, merged) if checker else [None] * len(merged)
    rows = []
    for det, clip in zip(merged, crops):
        status, reasons = verification.classify(det, clip, thresholds, clip_available=checker is not None)
        rows.append((det, clip, status, reasons))
    rows.sort(key=lambda r: (STATUS_RANK[r[2]], -r[0].confidence))
    objects = []
    for index, (det, clip, status, reasons) in enumerate(rows, 1):
        spec = taxonomy.OBJECTS[det.key]
        area = det.area
        objects.append({
            "id": f"O{index}",
            "key": det.key, "domain": spec.domain, "kind": spec.kind,
            # an unidentified region keeps its candidate, but is not labelled with it
            "label": "Unidentified" if status == verification.UNIDENTIFIED else spec.label,
            "candidate_label": spec.label,
            "confidence": round(det.confidence, 4),
            "cross_check": clip,
            "status": status, "status_label": verification.STATUS_LABELS[status], "reasons": reasons,
            "box": _round_box(det.box),
            "box_norm": [round(det.box[0] / w, 5), round(det.box[1] / h, 5), round(det.box[2] / w, 5),
                         round(det.box[3] / h, 5)],
            "polygon": det.polygon,
            "has_mask": det.polygon is not None,
            "area_px": round(area / (scale * scale)),   # in original-photo pixels
            "area_ratio": round(area / (w * h), 5),
            "sources": det.sources, "phrase": det.phrase,
            "alternatives": [{**alt, "label": taxonomy.OBJECTS[alt["key"]].label} for alt in det.alternatives],
            "safety": spec.safety, "category": taxonomy.category_for(det.key),
        })
    damage_mod.attach_parents(objects)
    damage = damage_mod.analyse(objects, w, h)
    lap("verify_and_damage")

    domain_results = _domain_results(objects, clip_scores)
    with_evidence = [d for d in domain_results if d["objects"] > 0]
    no_issue = clip_scores["no_issue"] if clip_scores else None
    # Primary domain: the CLIP scene decides when it is available. Measured on the 119 labelled real photos,
    # scene-led routing found the expected domain 67.8% of the time on the held-out half against 40.7% for
    # detection-led routing (zero-shot detections are too noisy to pick the domain). Without CLIP, detections decide.
    primary = None
    if clip_scores:
        scene = max(clip_scores["domains"], key=clip_scores["domains"].get, default=None)
        scene_p = clip_scores["domains"].get(scene, 0.0) if scene else 0.0
        if scene and (scene_p > (no_issue or 0.0) or any(d["key"] == scene for d in with_evidence)):
            primary = scene
    if primary is None and with_evidence:
        primary = with_evidence[0]["key"]
    secondary = [d["key"] for d in domain_results if d["key"] != primary
                 and (d["objects"] > 0 or d["score"] >= cfg.SECONDARY_MIN)][: cfg.MAX_DOMAINS - 1]

    identified = [o for o in objects if o["status"] != verification.UNIDENTIFIED]
    counts = Counter(o["key"] for o in identified)
    review = []
    if any(o["status"] == verification.REVIEW for o in objects):
        review.append("Some findings need a person to confirm them (listed with reasons).")
    if any(o["status"] == verification.UNIDENTIFIED for o in objects):
        review.append("Unidentified regions need a person to label them, or to dismiss them.")
    for note in damage["safety"]:
        review.append(note["note"])
    if gate.get("retake"):
        review.append("Photo quality is poor: ask for a clearer photo before relying on this analysis.")
    if not thresholds["calibrated"]:
        review.append("Confidence thresholds are not yet calibrated on labelled data; treat statuses as provisional.")
    for domain in [primary, *secondary]:
        if domain:
            review += list(taxonomy.DOMAIN_BY_KEY[domain].notes)

    urgent = [n["key"] for n in damage["safety"] if n["urgent_inspection"]]
    severity_signals = {
        "damage_count": damage["count"],
        "confirmed_damage_count": damage["confirmed_count"],
        "damaged_area_ratio": damage["damaged_area_ratio"],
        "max_severity_prior": max((r["severity_prior"] for r in damage["regions"]), default=0.0),
        "affected_objects": len({r["parent"] for r in damage["regions"] if r.get("parent")}),
        "urgent_inspection": bool(urgent),
        "urgent_reasons": urgent,
    }
    report = {
        "engine": ENGINE_VERSION,
        "image": {"width": ow, "height": oh, "analysed_width": w, "analysed_height": h},
        "mode": "domains" if requested else "auto",
        "requested_domains": requested,
        "primary_domain": primary,
        "primary_domain_label": taxonomy.DOMAIN_BY_KEY[primary].label if primary else None,
        "secondary_domains": secondary,
        "domains": domain_results,
        "no_issue_probability": no_issue,
        "routed_domains": routed,
        "objects": objects,
        "object_count": len(identified),
        "unidentified_count": len(objects) - len(identified),
        "counts": [{"key": k, "label": taxonomy.OBJECTS[k].label, "count": n,
                    "kind": taxonomy.OBJECTS[k].kind} for k, n in counts.most_common()],
        "status_counts": dict(Counter(o["status"] for o in objects)),
        "damage": damage,
        "quality": {"metrics": q, "gate": gate},
        "uncertain": [o["id"] for o in objects if o["status"] != verification.HIGH],
        "human_review": review,
        "needs_review": bool(review) and (any(o["status"] != verification.HIGH for o in objects)
                                          or bool(damage["safety"]) or bool(gate.get("retake"))),
        "department": _department(objects, primary),
        "severity_signals": severity_signals,
        "interpretation": [],
        "thresholds": thresholds,
        "models": {"detectors": used_models, "cross_check": checker.version if checker else None,
                   "cross_check_error": clip_error, "domain_model_errors": model_errors},
        "ground_truth": None,
    }
    report["interpretation"] = _interpretation(primary, domain_results, objects, damage, gate)
    if ground_truth:
        gt = []
        for item in ground_truth:
            box = [float(v) * scale for v in item["box"]]
            poly = [[float(x) * scale, float(y) * scale] for x, y in item["polygon"]] if item.get("polygon") else None
            gt.append({"key": item.get("key"), "label": item.get("label"), "box": box, "polygon": poly})
        report["ground_truth"] = {"objects": len(gt), "source": "supplied by the user (manual annotation)"}
    else:
        gt = None
    lap("report")
    panels = render_panels(bgr, objects, gt) if render else {}
    lap("render")
    timings["total"] = round((time.perf_counter() - start) * 1000, 1)
    report["timings_ms"] = timings
    return {"report": report, "panels": panels}
