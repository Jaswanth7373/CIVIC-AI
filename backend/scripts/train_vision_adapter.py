"""Train the few-shot CLIP adapter (ai/vision/adapter.py) from labelled real photos.

    python scripts/train_vision_adapter.py                 # fit on the dev half, report on the unseen test half
    python scripts/train_vision_adapter.py --images other_folder_with_manifest

Steps (all on this machine; the photos are the CC-licensed set in sample_data/real_images, see its CREDITS.md):

1. CLIP embeddings of every photo: full photo (+ mirror when VISION_TTA is on) and the 9 tiles, i.e. the same crops the
   region analyzer encodes, plus its zero-shot distribution with the adapter switched off.
2. On the **dev** half only (even file positions per class, as scripts/evaluate_vision.py): pick the regularisation C
   and the blend weight alpha by 5-fold stratified cross-validation, then fit the logistic regression on all of dev.
3. Temperature for confidence calibration, fitted on the *out-of-fold* dev predictions (not on photos the model was
   fitted on), saved for the new model version in ml_models/vision/calibration.json.
4. Report on the **test** half, which steps 2-3 never saw: zero-shot vs adapter blend, per class, written to
   sample_data/vision_adapter_eval.json. Confirm with ``MODEL_MODE=production python scripts/evaluate_vision.py
   --images sample_data/real_images --split test`` (whole pipeline).

Requires the production ML packages (sentence-transformers, scikit-learn) and the CLIP model.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "scripts"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
os.environ["VISION_ADAPTER"] = "off"   # zero-shot features only while training

import numpy as np  # noqa: E402

C_GRID = (0.5, 2.0, 8.0)
ALPHA_GRID = tuple(round(a, 2) for a in np.linspace(0.0, 1.0, 11))


def embed(samples, images: Path, cache: Path | None):
    if cache and cache.is_file():
        rows = json.loads(cache.read_text(encoding="utf-8"))
        if [r["file"] for r in rows] == [s["file"] for s in samples]:
            print(f"Using cached embeddings {cache}")
            return rows
    import django
    django.setup()
    from ai.vision import config as vcfg
    from ai.vision.model import load_clip_model
    from ai.vision.preprocessing import load_image, resize_for_model

    model = load_clip_model()
    model.predict_regions(resize_for_model(load_image(images / samples[0]["file"])))   # builds the analyzer
    analyzer, tta = model._regions, vcfg.tta_enabled()
    rows = []
    for n, sample in enumerate(samples, 1):
        work = resize_for_model(load_image(images / sample["file"]))
        _, crops = analyzer.embed_crops(work, tta=tta)
        zero_shot = analyzer.analyze(work, tta=tta)["label_probs"]
        rows.append({"file": sample["file"], "label": sample["label"], "crops": crops.tolist(), "zs": zero_shot})
        if n % 20 == 0:
            print(f"  embedded {n}/{len(samples)}")
    if cache:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(rows), encoding="utf-8")
    return rows


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--images", type=Path, default=BACKEND / "sample_data" / "real_images")
    parser.add_argument("--output", type=Path, default=BACKEND / "sample_data" / "vision_adapter_eval.json")
    parser.add_argument("--cache", type=Path, default=None, help="reuse / store the embeddings (JSON)")
    parser.add_argument("--no-save", action="store_true", help="measure only; do not write the adapter")
    args = parser.parse_args(argv)

    from sklearn.linear_model import LogisticRegression
    from sklearn.model_selection import StratifiedKFold

    from evaluate_vision import split_samples

    manifest = json.loads((args.images / "manifest.json").read_text(encoding="utf-8"))
    samples = [{"file": i["file"], "label": i["label"]} for i in manifest["images"]]
    dev_files = {s["file"] for s in split_samples(samples, "dev")}
    started = time.perf_counter()
    rows = embed(samples, args.images, args.cache)

    from ai.vision import adapter as adapter_mod
    from ai.vision import calibration as calib
    from ai.vision.regions import REGION_MODEL_VERSION
    from ai import config as ai_config

    classes = list(rows[0]["zs"])
    missing = sorted({r["label"] for r in rows} - set(classes))
    if missing:
        print(f"Labels without a zero-shot class: {missing}")
        return 1
    X = np.array([adapter_mod.features(np.array(r["crops"])) for r in rows])
    y = np.array([classes.index(r["label"]) for r in rows])
    Z = np.array([[r["zs"][c] for c in classes] for r in rows])
    dev = np.array([r["file"] in dev_files for r in rows])
    Xd, yd, Zd = X[dev], y[dev], Z[dev]

    # -- model selection on dev only --------------------------------------------------------------------------
    folds = StratifiedKFold(n_splits=5, shuffle=True, random_state=0)
    best = None
    for c in C_GRID:
        oof = np.zeros((len(yd), len(classes)))
        for train, held in folds.split(Xd, yd):
            clf = LogisticRegression(C=c, max_iter=5000).fit(Xd[train], yd[train])
            oof[held] = _full_proba(clf, Xd[held], len(classes))
        for alpha in ALPHA_GRID:
            acc = float(((alpha * oof + (1 - alpha) * Zd).argmax(1) == yd).mean())
            if best is None or acc > best["cv_accuracy"] + 1e-9:   # ties keep the smaller C / alpha
                best = {"C": c, "alpha": alpha, "cv_accuracy": acc, "oof": oof}
    print(f"Selected on dev (5-fold CV): C={best['C']}, alpha={best['alpha']}, CV accuracy {best['cv_accuracy']:.3f}")

    clf = LogisticRegression(C=best["C"], max_iter=5000).fit(Xd, yd)
    coef, intercept = _full_coef(clf, len(classes), X.shape[1])

    # -- calibration from out-of-fold dev predictions ------------------------------------------------------------
    oof_blend = best["alpha"] * best["oof"] + (1 - best["alpha"]) * Zd
    pairs = [({c: float(p[k]) for k, c in enumerate(classes)}, classes[t]) for p, t in zip(oof_blend, yd)]
    temperature = calib.fit_temperature(pairs)
    ece_before = calib.expected_calibration_error([(max(p.values()), max(p, key=p.get) == t) for p, t in pairs])
    ece_after = calib.expected_calibration_error(
        [(max(q.values()), max(q, key=q.get) == t) for q, t in
         ((calib.apply_temperature(p, temperature), t) for p, t in pairs)])

    # -- report on the unseen test half ------------------------------------------------------------------------------
    logits = X[~dev] @ coef.T + intercept
    learned = np.exp(logits - logits.max(1, keepdims=True))
    learned /= learned.sum(1, keepdims=True)
    blend = best["alpha"] * learned + (1 - best["alpha"]) * Z[~dev]
    yt = y[~dev]
    per_class = {}
    for k, c in enumerate(classes):
        mask = yt == k
        if mask.any():
            per_class[c] = {"support": int(mask.sum()),
                            "zero_shot_recall": round(float((Z[~dev][mask].argmax(1) == k).mean()), 3),
                            "adapter_recall": round(float((blend[mask].argmax(1) == k).mean()), 3)}
    calibrated = [calib.apply_temperature({c: float(p[k]) for k, c in enumerate(classes)}, temperature)
                  for p in blend]
    test_ece = calib.expected_calibration_error(
        [(max(q.values()), max(q, key=q.get) == classes[t]) for q, t in zip(calibrated, yt)])
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "images": str(args.images.name), "clip_model": ai_config.CLIP_MODEL,
        "model_version": f"{REGION_MODEL_VERSION}+{adapter_mod.ADAPTER_VERSION}:{ai_config.CLIP_MODEL}",
        "trained_on": int(dev.sum()), "tested_on": int((~dev).sum()),
        "selection": {"C": best["C"], "alpha": best["alpha"], "dev_cv_accuracy": round(best["cv_accuracy"], 4)},
        "test": {"zero_shot_accuracy": round(float((Z[~dev].argmax(1) == yt).mean()), 4),
                 "adapter_only_accuracy": round(float((learned.argmax(1) == yt).mean()), 4),
                 "blend_accuracy": round(float((blend.argmax(1) == yt).mean()), 4),
                 "blend_ece_calibrated": test_ece, "per_class": per_class},
        "calibration": {"temperature": temperature, "fitted_on": "out-of-fold dev predictions",
                        "ece_before": ece_before, "ece_after": ece_after},
        "wall_time_s": round(time.perf_counter() - started, 1),
        "note": "test photos were never used for fitting, model selection or calibration",
    }
    print(json.dumps(report["test"], indent=1))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2), encoding="utf-8", newline="\n")
    print(f"Report written to {args.output}")
    if args.no_save:
        return 0
    adapter_mod.save(adapter_mod.ADAPTER_FILE, classes=classes, coef=coef, intercept=intercept,
                     alpha=best["alpha"], meta={"trained_on": int(dev.sum()), "C": best["C"],
                                                "images": str(args.images.name), "split": "dev",
                                                "test_blend_accuracy": report["test"]["blend_accuracy"],
                                                "fitted_at": report["generated_at"]})
    calib.save_entry(report["model_version"], {
        "method": "temperature", "temperature": temperature, "fitted_on": int(dev.sum()),
        "split": "dev (out-of-fold)", "ece_before": ece_before, "ece_after": ece_after,
        "fitted_at": report["generated_at"], "images": str(args.images.name)})
    print(f"Adapter written to {adapter_mod.ADAPTER_FILE}; calibration T={temperature} for {report['model_version']}")
    return 0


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
