"""Train, compare and evaluate the ML severity models against the rule-based engine.

Usage (from ``backend/``)::

    venv/Scripts/python.exe scripts/build_severity_dataset.py      # first
    venv/Scripts/python.exe scripts/train_severity_model.py

Protocol
    * Data: ``ml_models/severity/severity_dataset.csv``; split 70 / 15 / 15 train / validation / test, stratified by
      label origin x severity level (seed 42).
    * Models: the rule engine (no training - the reference), ``logreg`` (interpretable baseline, C tuned),
      ``ordinal_logreg`` (Frank & Hall cumulative logistic, C tuned) and ``xgboost`` (depth / trees / learning
      rate tuned) - hyper-parameters chosen on validation macro-F1 only.
    * Test metrics per model, overall and **per label origin**: accuracy, macro precision / recall / F1, weighted
      F1, confusion matrix, per-class scores and ordinal error analysis (mean absolute level error, within one
      level, errors of two or more levels, under- / over-estimation, critical cases under-estimated, quadratic
      weighted kappa); exact McNemar test of the best ML model against the rules.
    * Explainability: mean |TreeSHAP| (XGBoost) / |linear contribution| per feature and per feature group on test.
    * The best model on validation macro-F1 is saved to ``ml_models/severity/severity_model.joblib``.
      ``deployable`` is True only when the training data holds at least ``MIN_HUMAN_ROWS`` human-labelled rows
      (origin ``human_override``), the test split at least ``MIN_HUMAN_TEST_ROWS``, and the model's macro-F1 on
      those human test rows is at least the rule engine's. ``SEVERITY_MODEL=auto`` (default) uses a model only
      when it is deployable.
    * Report: ``ml_models/severity/report_severity.json`` and ``docs/SEVERITY_MODEL.md``.
"""
import argparse
import json
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

MIN_HUMAN_ROWS = 150
MIN_HUMAN_TEST_ROWS = 30
GRIDS = {
    "logreg": [{"C": c} for c in (0.03, 0.1, 0.3, 1.0, 3.0)],
    "ordinal_logreg": [{"C": c} for c in (0.03, 0.1, 0.3, 1.0, 3.0)],
    "xgboost": [{"max_depth": d, "n_estimators": n, "learning_rate": lr}
                for d in (2, 3, 4) for n in (150, 400) for lr in (0.05, 0.1)],
}
LABELS = {"rules": "Rule-based engine (current)", "logreg": "Logistic regression (interpretable baseline)",
          "ordinal_logreg": "Ordinal logistic regression", "xgboost": "XGBoost"}
DOC = BACKEND.parent / "docs" / "SEVERITY_MODEL.md"


def split(rows, seed=42):
    from sklearn.model_selection import train_test_split

    strata = [f"{r['origin']}|{r['label']}" for r in rows]
    counts = Counter(strata)
    strata = [s if counts[s] >= 7 else s.split("|")[0] for s in strata]   # tiny strata: stratify by origin only
    idx = list(range(len(rows)))
    train_val, test = train_test_split(idx, test_size=0.15, stratify=strata, random_state=seed)
    train, val = train_test_split(train_val, test_size=0.15 / 0.85, stratify=[strata[i] for i in train_val],
                                  random_state=seed)
    return sorted(train), sorted(val), sorted(test)


def mcnemar(a, b):
    from scipy.stats import binomtest

    only_a = sum(1 for x, y in zip(a, b) if x and not y)
    only_b = sum(1 for x, y in zip(a, b) if y and not x)
    n = only_a + only_b
    return {"only_ml_correct": only_a, "only_rules_correct": only_b,
            "p_value": round(float(binomtest(only_a, n, 0.5).pvalue), 4) if n else 1.0}


def main():
    parser = argparse.ArgumentParser(description="Train the ML severity models.")
    parser.add_argument("--dataset", default=None)
    parser.add_argument("--no-doc", action="store_true")
    parser.add_argument("--no-save", action="store_true")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    import joblib
    import numpy as np

    from ai.severity import ml_model
    from ai.severity.dataset import dataset_dir, read_rows
    from ai.severity.features import FEATURE_GROUPS, FEATURE_NAMES, GROUP_OF
    from ai.severity.ml_model import LEVELS, evaluate, fit
    from ai.severity.predictor import model_path

    try:
        import xgboost  # noqa: F401
        kinds = ["logreg", "ordinal_logreg", "xgboost"]
    except ImportError:
        print("xgboost is not installed - XGBoost skipped (pip install -r requirements-ml.txt)")
        kinds = ["logreg", "ordinal_logreg"]

    started = time.perf_counter()
    path = Path(args.dataset) if args.dataset else dataset_dir() / "severity_dataset.csv"
    rows = read_rows(path)
    X = np.array([[r[name] for name in FEATURE_NAMES] for r in rows])
    y = ml_model.encode([r["label"] for r in rows])
    rule = ml_model.encode([r["rule_severity"] for r in rows])
    origins = np.array([r["origin"] for r in rows])
    train, val, test = split(rows)
    origin_counts = {o: {"train": int((origins[train] == o).sum()), "val": int((origins[val] == o).sum()),
                         "test": int((origins[test] == o).sum())} for o in dict.fromkeys(origins)}
    print(f"{path.name}: {len(rows)} rows; split {len(train)} / {len(val)} / {len(test)}; origins {origin_counts}")

    def scores(pred, idx):
        idx = np.asarray(idx)
        out = {"all": evaluate(y[idx], pred)}
        for origin in dict.fromkeys(origins[idx]):
            mask = origins[idx] == origin
            out[origin] = evaluate(y[idx][mask], np.asarray(pred)[mask])
        return out

    report = {"generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "dataset": str(path),
              "rows": len(rows), "origins": origin_counts,
              "label_counts": {o: dict(Counter(r["label"] for r in rows if r["origin"] == o))
                               for o in dict.fromkeys(origins)},
              "features": FEATURE_NAMES, "feature_groups": FEATURE_GROUPS, "models": {},
              "never_seen_features": [n for j, n in enumerate(FEATURE_NAMES) if not np.any(X[train][:, j])],
              "vision_mode": __import__("ai.config", fromlist=["get_model_mode"]).get_model_mode()}
    report["models"]["rules"] = {"label": LABELS["rules"], "test": scores(rule[test], test),
                                 "validation_macro_f1": evaluate(y[val], rule[val])["macro_f1"]}

    fitted = {}
    for kind in kinds:
        print(f"\n{LABELS[kind]}")
        best = None
        search = []
        for params in GRIDS[kind]:
            t0 = time.perf_counter()
            model = fit(kind, X[train], y[train], params)
            pred = model.predict_proba(X[val]).argmax(axis=1)
            f1 = evaluate(y[val], pred)["macro_f1"]
            search.append({**params, "val_macro_f1": f1, "seconds": round(time.perf_counter() - t0, 2)})
            if best is None or f1 > best[0]:
                best = (f1, params, model)
        print(f"  best {best[1]} validation macro-F1 {best[0]:.4f}")
        model = best[2]
        pred = model.predict_proba(X[test]).argmax(axis=1)
        fitted[kind] = (model, pred)
        report["models"][kind] = {"label": LABELS[kind], "params": best[1], "validation_macro_f1": best[0],
                                  "search": search, "test": scores(pred, test)}

    # explainability on the test rows ---------------------------------------------------------------------------
    for kind, (model, pred) in fitted.items():
        totals = np.zeros(len(FEATURE_NAMES))
        for i, p in zip(test, pred):
            values, _ = model.contributions(list(X[i]), int(p))
            totals += np.abs(values)
        importance = totals / max(1, len(test))
        ranked = sorted(zip(FEATURE_NAMES, importance), key=lambda kv: -kv[1])
        groups = {}
        for name, value in zip(FEATURE_NAMES, importance):
            groups[GROUP_OF[name]] = groups.get(GROUP_OF[name], 0.0) + float(value)
        report["models"][kind]["global_importance"] = {name: round(float(v), 4) for name, v in ranked[:15]}
        report["models"][kind]["group_importance"] = {g: round(v, 4)
                                                      for g, v in sorted(groups.items(), key=lambda kv: -kv[1])}

    # selection, significance, deployability -------------------------------------------------------------------
    best_kind = max(fitted, key=lambda k: report["models"][k]["validation_macro_f1"])
    model, pred = fitted[best_kind]
    report["selected"] = best_kind
    report["significance_vs_rules"] = mcnemar(list(pred == y[test]), list(rule[test] == y[test]))
    human_train = origin_counts.get("human_override", {}).get("train", 0)
    human_test = origin_counts.get("human_override", {}).get("test", 0)
    human = report["models"][best_kind]["test"].get("human_override")
    rules_human = report["models"]["rules"]["test"].get("human_override")
    if human_train < MIN_HUMAN_ROWS or human_test < MIN_HUMAN_TEST_ROWS:
        deployable, why = False, (f"only {human_train} human-labelled training rows and {human_test} test rows "
                                  f"(needs >= {MIN_HUMAN_ROWS} and >= {MIN_HUMAN_TEST_ROWS})")
    elif human["macro_f1"] < rules_human["macro_f1"]:
        deployable, why = False, (f"macro-F1 on human-labelled test rows {human['macro_f1']:.3f} is below the rule "
                                  f"engine's {rules_human['macro_f1']:.3f}")
    else:
        deployable, why = True, (f"macro-F1 on {human_test} human-labelled test rows {human['macro_f1']:.3f} >= rule "
                                 f"engine {rules_human['macro_f1']:.3f}")
    report["deployable"], report["deployable_reason"] = deployable, why
    print(f"\nSelected {best_kind}; deployable={deployable} ({why})")

    for kind in ["rules"] + list(fitted):
        t = report["models"][kind]["test"]
        line = f"{LABELS[kind]:<46}" + " | ".join(
            f"{o}: F1 {m['macro_f1']:.3f} acc {m['accuracy']:.3f} MAE {m['ordinal']['mean_absolute_level_error']:.3f}"
            for o, m in t.items())
        print(line)

    meta = {"version": f"severity-ml-{best_kind}-{ml_model.ML_VERSION}", "kind": best_kind,
            "params": report["models"][best_kind]["params"], "train_rows": len(train),
            "label_origins": {o: c["train"] for o, c in origin_counts.items()},
            "test_metrics": {k: report["models"][best_kind]["test"]["all"][k] for k in ("accuracy", "macro_f1")},
            "deployable": deployable, "deployable_reason": why, "trained_at": report["generated_at"],
            "features": FEATURE_NAMES}
    model.meta = {**model.meta, **meta}
    report["seconds"] = round(time.perf_counter() - started, 1)
    out_dir = dataset_dir()
    if not args.no_save:
        out_dir.mkdir(parents=True, exist_ok=True)
        joblib.dump({"model": model, "meta": meta}, model_path(), compress=3)
        (out_dir / "report_severity.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"Model -> {model_path()}\nReport -> {out_dir / 'report_severity.json'}")
        if not args.no_doc:
            write_doc(report)
            print(f"Summary -> {DOC}")
    return 0


def write_doc(report):
    origins = [o for o in ("human_override", "photo_annotation", "template_corpus") if o in report["origins"]]
    lines = ["# Severity model evaluation", "",
             f"Generated by `backend/scripts/train_severity_model.py` on {report['generated_at']} from "
             f"`{Path(report['dataset']).name}` ({report['rows']} rows).", "",
             "## What the labels are", "",
             "| Origin | Train / val / test rows | Label counts | What it measures |", "|---|---|---|---|"]
    meaning = {"human_override": "Real: severity set by an administrator. The only basis for a performance claim.",
               "photo_annotation": "Real photos with a manual *visual damage* annotation (minor / standard / severe "
                                   "mapped to low / medium / high; never critical). Photo-only inputs.",
               "template_corpus": "Synthetic template complaints; severity derived by the corpus generator from the "
                                  "slots it inserted. Text-only inputs. Measures template recovery, not real-world "
                                  "accuracy."}
    for o in origins:
        c = report["origins"][o]
        lines.append(f"| `{o}` | {c['train']} / {c['val']} / {c['test']} | "
                     + ", ".join(f"{k} {v}" for k, v in sorted(report["label_counts"][o].items())) + f" | {meaning[o]} |")
    if "human_override" not in report["origins"]:
        lines += ["", "**No human-labelled complaints were available**, so no claim about real-world severity "
                  "accuracy is made. `SEVERITY_MODEL=auto` therefore keeps the rule-based engine; export admin "
                  "overrides with `manage.py export_severity_labels` and retrain."]
    lines += ["", "## Test results (same test rows for every model)", ""]
    for o in ["all"] + origins:
        lines += [f"### {o}", "", "| Model | Accuracy | Macro P | Macro R | Macro F1 | Weighted F1 | MAE (levels) | "
                  "Within 1 | >= 2 levels off | Critical under-estimated | QWK |", "|---|---|---|---|---|---|---|---|---|---|---|"]
        for kind, entry in report["models"].items():
            m = entry["test"].get(o)
            if not m:
                continue
            od = m["ordinal"]
            lines.append(f"| {entry['label']} | {m['accuracy']:.3f} | {m['macro_precision']:.3f} | {m['macro_recall']:.3f} | "
                         f"{m['macro_f1']:.3f} | {m['weighted_f1']:.3f} | {od['mean_absolute_level_error']:.3f} | "
                         f"{od['within_one_level']:.3f} | {od['errors_two_or_more_levels']} | "
                         f"{od['critical_under_estimated']} | {od['quadratic_weighted_kappa']:.3f} |")
        lines.append("")
    sel = report["selected"]
    sig = report["significance_vs_rules"]
    lines += ["## Selected model", "",
              f"`{sel}` ({report['models'][sel]['label']}, parameters {report['models'][sel]['params']}) had the best "
              f"validation macro-F1. Exact McNemar test against the rule engine on all test rows: {sig['only_ml_correct']} "
              f"rows only the model got right, {sig['only_rules_correct']} only the rules; p = {sig['p_value']}.", "",
              f"The test rows are {report['origins'].get('template_corpus', {}).get('test', 0)} synthetic and "
              f"{report['origins'].get('photo_annotation', {}).get('test', 0)} photo rows of "
              f"{sum(c['test'] for c in report['origins'].values())}, so this test mainly shows that the model recovers "
              "the generator's labels better than the rules - not that it rates real complaints better.", "",
              f"**Deployable: {report['deployable']}** - {report['deployable_reason']}.", "",
              "## Limitations", "",
              "- Features that are zero in every training row cannot have been learned; the model ignores them until "
              "labelled data contains them: " + (", ".join(f"`{n}`" for n in report.get("never_seen_features", []))
                                                  or "none") + ".",
              "- Photo rows were analysed by the vision engine of the mode the dataset was built in "
              f"(`{report.get('vision_mode', 'demo')}`); in demo mode that is the OpenCV heuristic, not YOLO.",
              "- Photo annotations rate visible damage only and were mapped to civic severity by assumption.",
              "- The damaged-pixel ratio depends on camera distance and angle; it is never converted to square metres.", "",
              "## Most important features (mean absolute contribution on the test rows)", ""]
    for kind in [k for k in report["models"] if k != "rules"]:
        imp = report["models"][kind]
        lines.append(f"- {imp['label']}: groups " + ", ".join(f"{g} {v:.2f}" for g, v in imp["group_importance"].items())
                     + "; top features " + ", ".join(f"{n} {v:.2f}" for n, v in list(imp["global_importance"].items())[:6]))
    lines += ["", "XGBoost contributions are exact TreeSHAP values (XGBoost `pred_contribs`), the logistic models' are "
              "coefficient x standardised value, all in log-odds. The damaged-pixel features are shares of the image, "
              "not physical areas. Full per-class scores and confusion matrices: "
              "`backend/ml_models/severity/report_severity.json`.", ""]
    DOC.write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
