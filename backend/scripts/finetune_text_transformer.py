"""Fine-tune a Transformer complaint classifier (DistilBERT / BERT) and evaluate it.

Usage (from ``backend/``, needs ``requirements-ml.txt``: torch + transformers)::

    # lightweight baseline: multilingual DistilBERT (default), deployed for MODEL_MODE=production
    venv/Scripts/python.exe scripts/finetune_text_transformer.py --name distilbert --deploy
    # BERT-based model for the comparison: MuRIL (BERT-base pretrained on 17 Indian languages)
    venv/Scripts/python.exe scripts/finetune_text_transformer.py --name muril --base-model google/muril-base-cased
    # hyper-parameter search over learning rates (model selection on validation macro-F1)
    venv/Scripts/python.exe scripts/finetune_text_transformer.py --name distilbert --lr-grid 3e-5,5e-5 --deploy
    # quick smoke run
    venv/Scripts/python.exe scripts/finetune_text_transformer.py --name smoke --epochs 1 --limit 64 --no-save

Steps
    1. Training corpora = ``complaint_corpus.csv`` (English, Hinglish, romanised Telugu) +
       ``multilingual_corpus.csv`` (native-script Hindi, Marathi, Telugu, Tamil, Kannada), split 70 / 15 / 15
       into train / validation / test, stratified by class x language (``ai.nlp.corpus.stratified_split`` -
       the same split ``scripts/compare_text_models.py`` scores every technique on).
    2. Fine-tune ``--base-model`` on train with class-weighted loss; after every epoch the validation macro-F1
       decides the best checkpoint and early stopping (``ai/nlp/transformer_classifier.py``). With
       ``--lr-grid`` one model is trained per learning rate and the best by validation macro-F1 is kept.
    3. Evaluate the best checkpoint on the test split (accuracy, precision, recall, macro / weighted F1,
       per class, per language, confusion matrix), on ``complaint_challenge.csv`` (90 hand-written English /
       romanised complaints) and ``multilingual_challenge.csv`` (108 hand-written native-script complaints).
    4. Save the checkpoint to ``ml_models/nlp/checkpoints/<name>/`` and the report to
       ``ml_models/nlp/report_transformer_<name>.json``. ``--deploy`` also installs it as the production text
       classifier (``TEXT_TRANSFORMER_DIR``, default ``ml_models/nlp/text_transformer``) with
       ``report_transformer.json``; ``MODEL_MODE=production`` then uses it automatically.
"""
import argparse
import json
import os
import platform
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
SCRIPTS = Path(__file__).resolve().parent
for path in (BACKEND, SCRIPTS):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))


def parse_args():
    from ai.nlp.transformer_classifier import HYPERPARAMETERS

    parser = argparse.ArgumentParser(description="Fine-tune a Transformer complaint text classifier.")
    parser.add_argument("--name", default="distilbert", help="checkpoint / report name (default distilbert)")
    parser.add_argument("--base-model", default=None, help="Hugging Face model id (default TEXT_TRANSFORMER_BASE_MODEL)")
    parser.add_argument("--epochs", type=int, default=HYPERPARAMETERS["epochs"], help="maximum epochs")
    parser.add_argument("--patience", type=int, default=HYPERPARAMETERS["patience"], help="early-stopping patience")
    parser.add_argument("--batch-size", type=int, default=HYPERPARAMETERS["batch_size"])
    parser.add_argument("--lr", type=float, default=HYPERPARAMETERS["learning_rate"])
    parser.add_argument("--lr-grid", default="", help="comma-separated learning rates to search (overrides --lr)")
    parser.add_argument("--max-length", type=int, default=HYPERPARAMETERS["max_length"])
    parser.add_argument("--seed", type=int, default=HYPERPARAMETERS["seed"])
    parser.add_argument("--limit", type=int, default=0, help="use only N training rows (smoke test)")
    parser.add_argument("--deploy", action="store_true", help="install as the production text classifier")
    parser.add_argument("--no-save", action="store_true", help="evaluate only, write nothing")
    return parser.parse_args()


def evaluate_model(model, rows, preps, test_idx, groups, classes):
    """Test-split + challenge-set evaluation of a FineTunedClassifier (shared with compare_text_models)."""
    from ai.nlp import classifier
    from ai.nlp.corpus import load_challenge
    from ai.nlp.text_preprocessor import preprocess
    from train_text_classifier import (evaluate_multilingual, keyword_blended, metrics, per_language,
                                       print_metrics, print_per_language)

    model_classes = [str(c) for c in model.classes_]
    t0 = time.perf_counter()
    test_preps = [preps[i] for i in test_idx]
    y_test = [rows[i]["label"] for i in test_idx]
    y_pred = [model_classes[i] for i in model.predict_proba(test_preps).argmax(axis=1)]
    latency_ms = (time.perf_counter() - t0) * 1000 / max(1, len(test_idx))
    test = metrics(y_test, y_pred, classes)
    test["per_language"] = per_language(y_test, y_pred, [groups[i] for i in test_idx])
    test["misclassified"] = [{"text": rows[i]["text"], "true": t, "predicted": p}
                             for i, t, p in zip(test_idx, y_test, y_pred) if t != p][:20]
    print_metrics(f"Test split ({len(test_idx)} rows, never used for training or model selection)", test)
    print_per_language("test per language", test["per_language"])

    challenge_rows = load_challenge()
    challenge_preps = [preprocess(r["text"]) for r in challenge_rows]
    y_challenge = [r["label"] for r in challenge_rows]
    proba = model.predict_proba(challenge_preps)
    challenge_pred = [model_classes[i] for i in proba.argmax(axis=1)]
    challenge = metrics(y_challenge, challenge_pred, classes)
    blended_pred = keyword_blended(classifier, challenge_preps, proba, model_classes)
    blended = metrics(y_challenge, blended_pred, classes)
    challenge["accuracy_with_keywords"] = blended["accuracy"]
    challenge["macro_f1_with_keywords"] = blended["macro_f1"]
    challenge["misclassified"] = [
        {"text": r["text"], "true": t, "predicted": p, "predicted_with_keywords": b}
        for r, t, p, b in zip(challenge_rows, y_challenge, challenge_pred, blended_pred) if t != p or t != b]
    print_metrics(f"Hand-written challenge set ({len(challenge_rows)} English / romanised complaints)", challenge)
    multilingual, _ = evaluate_multilingual(classifier, model.predict_proba, model_classes, classes)
    return test, challenge, multilingual, latency_ms


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    os.environ["MODEL_MODE"] = "production"
    args = parse_args()

    from ai.config import DEVICE, TEXT_TRANSFORMER_BASE_MODEL
    from ai.nlp import backends, classifier
    from ai.nlp import transformer_classifier as tc
    from ai.nlp.corpus import (COMPLAINT_CORPUS, MULTILINGUAL_CORPUS, SPLIT_FRACTIONS, file_sha256,
                               stratified_split, training_complaints, training_fingerprint)
    from train_text_classifier import strip_private

    for module in ("torch", "transformers"):
        if not backends.is_installed(module):
            print(f"ERROR: {module} is not installed. pip install -r requirements-ml.txt")
            return 2
    import torch
    import transformers

    base_model = args.base_model or TEXT_TRANSFORMER_BASE_MODEL
    learning_rates = [float(x) for x in args.lr_grid.split(",") if x.strip()] or [args.lr]
    started = time.perf_counter()
    rows, preps = training_complaints()
    labels = [r["label"] for r in rows]
    groups = [r["language"] for r in rows]
    classes = sorted(set(labels))
    train_idx, val_idx, test_idx = stratified_split(rows, seed=args.seed)
    if args.limit:   # random (not leading) rows, so every class is still represented
        import random

        train_idx = sorted(random.Random(args.seed).sample(train_idx, min(args.limit, len(train_idx))))
    print(f"Fine-tuning {base_model} as '{args.name}' on {DEVICE} (torch {torch.__version__}, "
          f"transformers {transformers.__version__})")
    print(f"Corpora: {COMPLAINT_CORPUS.name} + {MULTILINGUAL_CORPUS.name}: {len(rows)} rows; split "
          f"{len(train_idx)} train / {len(val_idx)} validation / {len(test_idx)} test")

    def log(message):
        print("  " + message, flush=True)

    search, best = [], None
    for lr in learning_rates:
        hp = {**tc.HYPERPARAMETERS, "epochs": args.epochs, "patience": args.patience, "batch_size": args.batch_size,
              "learning_rate": lr, "max_length": args.max_length, "seed": args.seed}
        print(f"\nlearning rate {lr:g}: {hp}")
        model, history = tc.fine_tune([preps[i] for i in train_idx], [labels[i] for i in train_idx],
                                      val_preps=[preps[i] for i in val_idx], val_labels=[labels[i] for i in val_idx],
                                      base_model=base_model, hyperparameters=hp, log=log)
        trial = {"learning_rate": lr, "best_epoch": model.meta["best_epoch"],
                 "best_val_macro_f1": model.meta["best_val_macro_f1"], "epochs_run": len(history),
                 "stopped_early": model.meta["stopped_early"], "seconds": model.meta["train_seconds"]}
        search.append(trial)
        if best is None or trial["best_val_macro_f1"] > best.meta["best_val_macro_f1"]:
            best = model
    print(f"\nSelected learning rate {best.meta['hyperparameters']['learning_rate']:g} "
          f"(validation macro-F1 {best.meta['best_val_macro_f1']:.4f}, epoch {best.meta['best_epoch']})")

    test, challenge, multilingual, latency_ms = evaluate_model(best, rows, preps, test_idx, groups, classes)

    checkpoint = classifier.model_dir() / "checkpoints" / args.name
    meta = {**best.meta, "name": args.name, "training_fingerprint": training_fingerprint(),
            "corpora": {COMPLAINT_CORPUS.name: file_sha256(COMPLAINT_CORPUS),
                        MULTILINGUAL_CORPUS.name: file_sha256(MULTILINGUAL_CORPUS)},
            "split": {"fractions": SPLIT_FRACTIONS, "seed": args.seed, "train_rows": len(train_idx),
                      "val_rows": len(val_idx), "test_rows": len(test_idx)},
            "metrics": {"test_accuracy": test["accuracy"], "test_macro_f1": test["macro_f1"],
                        "challenge_accuracy": challenge["accuracy"],
                        "multilingual_challenge_accuracy": multilingual["accuracy"]}}
    report = {
        "mode": "production",
        "name": args.name,
        "model_version": meta["version"],
        "technique": f"{classifier.TRANSFORMER_TECHNIQUE if 'distil' in base_model.lower() else 'Fine-tuned BERT'} "
                     f"({base_model})",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "accuracy": test["accuracy"],
        "macro_f1": test["macro_f1"],
        "corpus": {"files": meta["corpora"], "rows": len(rows),
                   "language_counts": {g: groups.count(g) for g in dict.fromkeys(groups)}},
        "split": meta["split"],
        "hyperparameter_search": search,
        "hyperparameters": best.meta["hyperparameters"],
        "history": best.meta["history"],
        "best_epoch": best.meta["best_epoch"],
        "holdout": strip_private(test),   # "holdout" = the test split (key shared with the other reports)
        "challenge": strip_private(challenge),
        "multilingual_challenge": strip_private(multilingual),
        "inference_ms_per_complaint": round(latency_ms, 1),
        "parameters": int(sum(p.numel() for p in best.model.parameters())),
        "checkpoint": str(checkpoint),
        "environment": {"python": platform.python_version(), "torch": torch.__version__,
                        "transformers": transformers.__version__, "device": DEVICE},
        "seconds_total": round(time.perf_counter() - started, 1),
    }
    if not args.no_save:
        best.save(checkpoint, meta)
        report_path = classifier.model_dir() / f"report_transformer_{args.name}.json"
        report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"\nSaved best checkpoint -> {checkpoint}\nReport -> {report_path}")
        if args.deploy:
            target = classifier.transformer_dir()
            if target.exists():
                shutil.rmtree(target)
            shutil.copytree(checkpoint, target)
            (classifier.model_dir() / classifier.TRANSFORMER_REPORT).write_text(
                json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
            print(f"Deployed as the production text classifier -> {target}")
    print(f"Inference {latency_ms:.1f} ms / complaint on {DEVICE}; total time {report['seconds_total']:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
