"""Compare every complaint text classifier on the same data.

Usage (from ``backend/``)::

    venv/Scripts/python.exe scripts/compare_text_models.py
    venv/Scripts/python.exe scripts/compare_text_models.py --skip-transformers      # scikit-learn models only

Models (all trained on the *train* split of ``ai.nlp.corpus.stratified_split``; hyper-parameters chosen on
the *validation* split only; scored once on the *test* split and on both hand-written challenge sets):

    tfidf_logreg        existing features (word 1-2-gram + char 3-5-gram TF-IDF) + LogisticRegression(balanced),
                        C tuned over ``LOGREG_GRID``
    tfidf_linear_svm    same features + LinearSVC(balanced), C tuned over ``SVM_GRID``; probabilities by
                        sigmoid (Platt) calibration (``CalibratedClassifierCV``, 3 folds)
    tfidf_ensemble      the deployed demo model (logistic regression + LSA neural network soft vote), fixed
                        hyper-parameters from ``ai.nlp.classifier``
    distilbert / muril  fine-tuned checkpoints written by ``scripts/finetune_text_transformer.py`` on the same
                        split (``ml_models/nlp/checkpoints/<name>``); skipped with a note when missing

Significance: for the best TF-IDF model vs. each Transformer, an exact McNemar test on the combined hand-written
challenge complaints (198 rows) - the report only calls one model better when p < 0.05.

Outputs: ``ml_models/nlp/report_comparison.json`` and ``docs/TEXT_MODEL_COMPARISON.md``.
"""
import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
SCRIPTS = Path(__file__).resolve().parent
for path in (BACKEND, SCRIPTS):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

LOGREG_GRID = (1.0, 4.0, 8.0, 16.0, 32.0)
SVM_GRID = (0.1, 0.3, 1.0, 3.0)
TRANSFORMERS = (("distilbert", "DistilBERT multilingual (fine-tuned)"), ("muril", "MuRIL BERT-base (fine-tuned)"))
DOC = BACKEND.parent / "docs" / "TEXT_MODEL_COMPARISON.md"


def parse_args():
    parser = argparse.ArgumentParser(description="Compare the complaint text classifiers on one test split.")
    parser.add_argument("--skip-transformers", action="store_true")
    parser.add_argument("--no-doc", action="store_true", help="do not rewrite docs/TEXT_MODEL_COMPARISON.md")
    return parser.parse_args()


class SklearnModel:
    """Fitted feature pipeline + classifier with ``classes_`` / ``predict_proba(preps)``."""

    def __init__(self, features, clf):
        self.features, self.clf = features, clf
        self.classes_ = clf.classes_

    def predict_proba(self, preps):
        from ai.nlp import classifier

        return self.clf.predict_proba(self.features.transform([classifier.features(p) for p in preps]))


def fit_features(train_preps):
    from ai.nlp import classifier

    features = classifier.build_demo_pipeline().named_steps["features"]
    matrix = features.fit_transform([classifier.features(p) for p in train_preps])
    return features, matrix


def make_logreg(c):
    from sklearn.linear_model import LogisticRegression

    return LogisticRegression(C=c, class_weight="balanced", max_iter=5000)


def make_svm(c):
    from sklearn.calibration import CalibratedClassifierCV
    from sklearn.svm import LinearSVC

    return CalibratedClassifierCV(LinearSVC(C=c, class_weight="balanced", max_iter=20000), method="sigmoid", cv=3)


def tune(name, factory, grid, features, matrix, y_train, val_preps, y_val):
    """Fit one model per grid value on train, pick the best validation macro-F1 -> (model, search log)."""
    from sklearn.metrics import f1_score

    from ai.nlp import classifier

    val_matrix = features.transform([classifier.features(p) for p in val_preps])
    search, best = [], None
    for value in grid:
        clf = factory(value).fit(matrix, y_train)
        score = f1_score(y_val, clf.predict(val_matrix), average="macro")
        search.append({"C": value, "val_macro_f1": round(float(score), 4)})
        print(f"  {name} C={value:g}: validation macro-F1 {score:.4f}")
        if best is None or score > best[0]:
            best = (score, clf, value)
    print(f"  -> {name} selected C={best[2]:g}")
    return SklearnModel(features, best[1]), search, best[2]


def score_all(model, data, classes):
    """Metrics of ``model`` on every evaluation set in ``data``; also returns per-row correctness."""
    from train_text_classifier import metrics, per_language, strip_private

    model_classes = [str(c) for c in model.classes_]
    out, correct = {}, {}
    for key, (preps, y_true, languages) in data.items():
        started = time.perf_counter()
        proba = model.predict_proba(preps)
        ms = (time.perf_counter() - started) * 1000 / max(1, len(preps))
        y_pred = [model_classes[i] for i in proba.argmax(axis=1)]
        result = strip_private(metrics(y_true, y_pred, classes))
        result["per_language"] = per_language(y_true, y_pred, languages)
        result["ms_per_complaint"] = round(ms, 2)
        result["rows"] = len(preps)
        out[key] = result
        correct[key] = [t == p for t, p in zip(y_true, y_pred)]
    return out, correct


def mcnemar(a, b):
    """Exact two-sided McNemar p-value for paired correctness lists."""
    from scipy.stats import binomtest

    only_a = sum(1 for x, y in zip(a, b) if x and not y)
    only_b = sum(1 for x, y in zip(a, b) if y and not x)
    n = only_a + only_b
    p = 1.0 if n == 0 else float(binomtest(only_a, n, 0.5).pvalue)
    return {"only_first_correct": only_a, "only_second_correct": only_b, "p_value": round(p, 4)}


def write_doc(report):
    rows = report["models"]
    lines = [
        "# Text classifier comparison",
        "",
        f"Generated by `backend/scripts/compare_text_models.py` on {report['generated_at']}. Every model was trained "
        f"on the same **{report['split']['train_rows']} training rows**, tuned on the same "
        f"**{report['split']['val_rows']} validation rows** and scored once on the same "
        f"**{report['split']['test_rows']} test rows** (70 / 15 / 15 split of `complaint_corpus.csv` + "
        "`multilingual_corpus.csv`, stratified by class x language, seed 42). The two challenge sets are "
        "hand-written complaints that no model was trained or tuned on.",
        "",
        "The training and test rows come from the same template generator, so the test-split scores measure "
        "template coverage; the **challenge-set columns are the honest estimate** of accuracy on real phrasing.",
        "",
        "| Model | Test acc. | Test macro-F1 | Test weighted-F1 | Challenge (EN / romanised, 90) | "
        "Challenge (native script, 108) | ms / complaint | Train time |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for name, entry in rows.items():
        if entry.get("missing"):
            lines.append(f"| {entry['label']} | not trained | | | | | | |")
            continue
        s = entry["scores"]
        lines.append(
            f"| {entry['label']} | {s['test']['accuracy']:.1%} | {s['test']['macro_f1']:.3f} | "
            f"{s['test']['weighted_f1']:.3f} | {s['challenge']['accuracy']:.1%} (F1 {s['challenge']['macro_f1']:.3f}) | "
            f"{s['multilingual_challenge']['accuracy']:.1%} (F1 {s['multilingual_challenge']['macro_f1']:.3f}) | "
            f"{s['multilingual_challenge']['ms_per_complaint']:.1f} | {entry.get('train_seconds', 0):.0f} s |")
    lines += ["", "## Native-script challenge accuracy per language", "",
              "| Model | " + " | ".join(report["languages"]) + " |",
              "|---|" + "---|" * len(report["languages"])]
    for name, entry in rows.items():
        if entry.get("missing"):
            continue
        per = entry["scores"]["multilingual_challenge"]["per_language"]
        lines.append(f"| {entry['label']} | " + " | ".join(f"{per[g]['accuracy']:.0%}" for g in report["languages"])
                     + " |")
    lines += ["", "## Significance (exact McNemar test, 198 hand-written challenge complaints)", ""]
    for item in report["significance"]:
        lines.append(f"- {item['first']} vs {item['second']}: {item['only_first_correct']} complaints only the first "
                     f"got right, {item['only_second_correct']} only the second; p = {item['p_value']}.")
    lines += ["", "## Conclusion", "", report["conclusion"], "",
              "Hyper-parameters: logistic regression C and Linear SVM C were selected on validation macro-F1 "
              f"(grids {list(LOGREG_GRID)} and {list(SVM_GRID)}); the Transformers used learning rate, epochs and "
              "early stopping as recorded in their `report_transformer_<name>.json`. Per-class precision / recall "
              "/ F1 and confusion matrices are in `backend/ml_models/nlp/report_comparison.json`.", ""]
    DOC.write_text("\n".join(lines), encoding="utf-8")


def conclusion(report):
    models = {k: v for k, v in report["models"].items() if not v.get("missing")}

    def combined(entry):
        s = entry["scores"]
        n1, n2 = s["challenge"]["rows"], s["multilingual_challenge"]["rows"]
        return (s["challenge"]["accuracy"] * n1 + s["multilingual_challenge"]["accuracy"] * n2) / (n1 + n2)

    ranked = sorted(models, key=lambda k: -combined(models[k]))
    parts = [f"On the 198 hand-written challenge complaints the ranking is "
             + ", ".join(f"{models[k]['label']} {combined(models[k]):.1%}" for k in ranked) + "."]
    for item in report["significance"]:
        if item["p_value"] < 0.05:
            winner = item["first"] if item["only_first_correct"] > item["only_second_correct"] else item["second"]
            parts.append(f"{winner} is significantly better than "
                         f"{item['second'] if winner == item['first'] else item['first']} (p = {item['p_value']}).")
        else:
            parts.append(f"The difference between {item['first']} and {item['second']} is not statistically "
                         f"significant (p = {item['p_value']}), so neither can be called superior on this data.")
    return " ".join(parts)


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    args = parse_args()
    import os

    os.environ["MODEL_MODE"] = "demo"
    from ai.nlp import backends, classifier
    from ai.nlp.corpus import (load_challenge, load_multilingual_challenge, stratified_split, training_complaints)
    from ai.nlp.text_preprocessor import preprocess

    rows, preps = training_complaints()
    labels = [r["label"] for r in rows]
    groups = [r["language"] for r in rows]
    classes = sorted(set(labels))
    train_idx, val_idx, test_idx = stratified_split(rows)
    pick = lambda idx: ([preps[i] for i in idx], [labels[i] for i in idx], [groups[i] for i in idx])  # noqa: E731
    train_preps, y_train, _ = pick(train_idx)
    val_preps, y_val, _ = pick(val_idx)
    challenge = load_challenge()
    multilingual = load_multilingual_challenge()
    data = {
        "test": pick(test_idx),
        "challenge": ([preprocess(r["text"]) for r in challenge], [r["label"] for r in challenge],
                      ["en*"] * len(challenge)),
        "multilingual_challenge": ([preprocess(r["text"]) for r in multilingual], [r["label"] for r in multilingual],
                                   [r["language"] for r in multilingual]),
    }
    print(f"Split: {len(train_idx)} train / {len(val_idx)} validation / {len(test_idx)} test; "
          f"challenge {len(challenge)} + {len(multilingual)}")

    report = {"generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
              "split": {"train_rows": len(train_idx), "val_rows": len(val_idx), "test_rows": len(test_idx),
                        "stratified": "class x language", "seed": 42},
              "languages": list(dict.fromkeys(r["language"] for r in multilingual)), "models": {}}
    correct = {}

    t0 = time.perf_counter()
    features, matrix = fit_features(train_preps)
    feature_seconds = time.perf_counter() - t0
    for name, label, factory, grid in (("tfidf_logreg", "TF-IDF + logistic regression", make_logreg, LOGREG_GRID),
                                       ("tfidf_linear_svm", "TF-IDF + linear SVM", make_svm, SVM_GRID)):
        print(f"\n{label}")
        t0 = time.perf_counter()
        model, search, chosen = tune(name, factory, grid, features, matrix, y_train, val_preps, y_val)
        seconds = feature_seconds + (time.perf_counter() - t0) / len(grid)
        scores, correct[name] = score_all(model, data, classes)
        report["models"][name] = {"label": label, "C": chosen, "search": search, "scores": scores,
                                  "train_seconds": round(seconds, 1)}

    print("\nTF-IDF logistic regression + neural network ensemble (deployed demo model)")
    t0 = time.perf_counter()
    ensemble = classifier.train_demo(train_preps, y_train)
    seconds = time.perf_counter() - t0
    wrapped = type("Ensemble", (), {"classes_": ensemble.classes_,
                                    "predict_proba": lambda self, p: ensemble.predict_proba(
                                        [classifier.features(x) for x in p])})()
    scores, correct["tfidf_ensemble"] = score_all(wrapped, data, classes)
    report["models"]["tfidf_ensemble"] = {"label": "TF-IDF LR + neural network ensemble (current demo)",
                                          "scores": scores, "train_seconds": round(seconds, 1)}

    if not args.skip_transformers and backends.is_installed("transformers"):
        from ai.nlp import transformer_classifier as tc

        for name, label in TRANSFORMERS:
            checkpoint = classifier.model_dir() / "checkpoints" / name
            meta = tc.read_meta(checkpoint)
            if not meta:
                print(f"\n{label}: no checkpoint at {checkpoint} - run scripts/finetune_text_transformer.py --name {name}")
                report["models"][name] = {"label": label, "missing": True}
                continue
            print(f"\n{label} ({meta.get('base_model')}, best epoch {meta.get('best_epoch')})")
            model = tc.load(checkpoint)
            scores, correct[name] = score_all(model, data, classes)
            report["models"][name] = {"label": label, "base_model": meta.get("base_model"), "scores": scores,
                                      "train_seconds": meta.get("train_seconds"), "best_epoch": meta.get("best_epoch"),
                                      "hyperparameters": meta.get("hyperparameters"),
                                      "parameters": int(sum(p.numel() for p in model.model.parameters()))}

    for name, entry in report["models"].items():
        if not entry.get("missing"):
            s = entry["scores"]
            print(f"{entry['label']:<52} test {s['test']['accuracy']:.3f} / F1 {s['test']['macro_f1']:.3f} | "
                  f"challenge {s['challenge']['accuracy']:.3f} | native {s['multilingual_challenge']['accuracy']:.3f}")

    combined = {k: v["challenge"] + v["multilingual_challenge"] for k, v in correct.items()}
    tfidf = [k for k in ("tfidf_logreg", "tfidf_linear_svm", "tfidf_ensemble") if k in combined]
    best_tfidf = max(tfidf, key=lambda k: sum(combined[k]))
    report["significance"] = []
    for name, _ in TRANSFORMERS:
        if name in combined:
            test = mcnemar(combined[name], combined[best_tfidf])
            report["significance"].append({"first": report["models"][name]["label"],
                                           "second": report["models"][best_tfidf]["label"], **test})
    report["conclusion"] = conclusion(report)
    print("\n" + report["conclusion"])

    path = classifier.model_dir() / "report_comparison.json"
    path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nReport -> {path}")
    if not args.no_doc:
        write_doc(report)
        print(f"Summary -> {DOC}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
