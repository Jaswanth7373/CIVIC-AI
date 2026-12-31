"""Train and measure the advanced text model (``TEXT_MODE=advanced``) and the search models behind it.

    venv/Scripts/python.exe scripts/setup_rag_models.py                       # once: download the models
    venv/Scripts/python.exe scripts/train_rag_models.py --step layers         # about 10 minutes the first time
    venv/Scripts/python.exe scripts/train_rag_models.py --step cross-encoder  # about 10 minutes
    venv/Scripts/python.exe scripts/train_rag_models.py --step evaluate       # about 1 minute

``layers``         encodes the labelled complaints, measures everything with 5-fold cross-validation on the natural
                   complaints (translations of one sentence always stay in the same fold), then trains on all data
                   and writes ``ml_models/rag/adapters.npz`` + ``corpus_vectors.npz``
``cross-encoder``  measures the cross-encoder before / after fine-tuning on fold 1, then fine-tunes on all data and
                   replaces ``cross_encoder.onnx`` only if the measurement improved
``evaluate``       scores the deployed model once on the two hand-written challenge sets, which no step trains on

Results are collected in ``ml_models/nlp/report_advanced.json``.
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

import numpy as np  # noqa: E402

FOLDS = 5
SAME_SENTENCE = 0.80   # canonical BGE-M3 cosine above which two natural complaints count as one sentence


def report_path():
    from ai.nlp.classifier import model_dir

    return model_dir() / "report_advanced.json"


def update_report(**sections):
    path = report_path()
    report = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    report.update(sections, generated_at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def load_data():
    """The labelled complaints with their encodings (cached: encoding takes some minutes)."""
    import joblib
    from scipy import sparse

    from ai.nlp.corpus import load_natural, training_complaints
    from ai.rag import text_model
    from ai.rag.encoders import bge_views, colbert_hidden, rag_dir, splade_weights

    rows, preps = training_complaints()
    labels = np.array([r["label"] for r in rows])
    classes = sorted(set(labels))
    natural = np.arange(len(rows)) >= len(rows) - len(load_natural())   # training_complaints() appends them last
    path, key = rag_dir() / "training_cache.joblib", text_model.fingerprint()
    cache = joblib.load(path) if path.exists() else {}
    if cache.get("key") != key:
        started = time.perf_counter()
        views, terms, documents, questions = [], [], [], []
        for n, prep in enumerate(preps):
            views.append(bge_views(prep))
            terms.append(sparse.csr_matrix(splade_weights(prep)))
            documents.append(colbert_hidden(prep, query=False).astype(np.float16))
            questions.append(colbert_hidden(prep, query=True).astype(np.float16))
            if n % 400 == 0:
                print(f"  encoded {n}/{len(preps)} ({time.perf_counter() - started:.0f}s)", flush=True)
        cache = {"key": key, "views": np.array(views, np.float32), "terms": sparse.vstack(terms).tocsr(),
                 "documents": documents, "questions": questions}
        joblib.dump(cache, path)
    ids = {c: i for i, c in enumerate(classes)}
    return {**cache, "rows": rows, "preps": preps, "labels": labels, "classes": classes, "natural": natural,
            "y": np.array([ids[c] for c in labels])}


def sentence_groups(canonical, y, members):
    """Group id per natural complaint: translations / near copies of one sentence share a group."""
    parent = {int(i): int(i) for i in members}

    def root(i):
        while parent[i] != i:
            i = parent[i]
        return i

    similarity = canonical[members] @ canonical[members].T
    for a, b in zip(*np.where(np.triu(similarity, 1) > SAME_SENTENCE)):
        if y[members[a]] == y[members[b]]:
            parent[root(int(members[a]))] = root(int(members[b]))
    return np.array([root(int(i)) for i in members])


def folds(data):
    """``[(training indices, test indices)]``; the templates are always training data."""
    from sklearn.model_selection import StratifiedGroupKFold

    natural = np.flatnonzero(data["natural"])
    canonical = canonical_vectors(data)
    groups = sentence_groups(canonical, data["y"], natural)
    templates = np.flatnonzero(~data["natural"])
    splitter = StratifiedGroupKFold(FOLDS, shuffle=True, random_state=0)
    return [(np.concatenate([templates, natural[a]]), natural[b])
            for a, b in splitter.split(natural, data["y"][natural], groups)]


def canonical_vectors(data):
    return data["views"][:, 1024:] * np.sqrt(2.0, dtype=np.float32)


def sample_weights(data, index):
    from ai.rag.training import NATURAL_WEIGHT

    return np.where(data["natural"][index], NATURAL_WEIGHT, 1.0)


def fit_layers(data, train):
    """Train every layer on the rows ``train`` -> arrays of :class:`ai.rag.adapters.Adapters`."""
    from ai.rag import training
    from ai.rag.adapters import ADAPTER_VERSION
    from ai.rag.encoders import rag_dir

    y, weights = data["y"][train], sample_weights(data, train)
    start = np.load(rag_dir() / "colbertv2_projection.npy")
    coef, intercept = training.train_head(data["views"][train], y, weights)
    return {
        "bge_projection": training.train_bge_projection(data["views"][train], y, weights),
        "splade_gain": training.train_splade_gain(data["terms"][train], y, weights),
        "colbert_projection": training.train_colbert_projection(
            start, [data["questions"][i] for i in train], [data["documents"][i] for i in train], y, weights),
        "head_coef": coef, "head_intercept": intercept, "classes": np.array(data["classes"]),
        "version": np.array(f"{ADAPTER_VERSION}-{data['key'][:8]}"),
    }


def published_layers(data):
    """The same arrays without any training: what the published models give."""
    from ai.rag.encoders import rag_dir

    return {"bge_projection": np.eye(2048, dtype=np.float32), "splade_gain": np.ones(data["terms"].shape[1]),
            "colbert_projection": np.load(rag_dir() / "colbertv2_projection.npy")}


def vectors(data, layers, index, *, query=False):
    from ai.rag.adapters import Vectors
    from ai.rag.encoders import l2

    out, words = [], data["questions" if query else "documents"]
    for i in index:
        row = data["terms"][i]
        out.append(Vectors(l2(data["views"][i] @ layers["bge_projection"]), row.indices.astype(np.int32),
                           (row.data * layers["splade_gain"][row.indices]).astype(np.float32),
                           l2(words[i].astype(np.float32) @ layers["colbert_projection"])))
    return out


def search_index(data, layers, train):
    """A :class:`HybridIndex` over the training rows with the given layers."""
    from ai.rag.index import HybridIndex, VectorTable, text_key

    class _Version:
        version = "training"

    texts = [data["rows"][i]["text"] for i in train]
    table = VectorTable({text_key(t, "training"): v for t, v in zip(texts, vectors(data, layers, train))})
    return HybridIndex(texts, [data["preps"][i] for i in train], adapters=_Version(), table=table)


def step_layers(data):
    from ai.nlp import classifier
    from ai.rag import text_model
    from ai.rag.adapters import ADAPTER_FILE, Adapters
    from ai.rag.encoders import rag_dir
    from ai.rag.fusion import top_indices
    from ai.rag.index import METHOD_LABELS, VectorTable, text_key
    from ai.rag.training import precision_at

    y, k = data["y"], len(data["classes"])
    probabilities, precision = {}, {}
    tested = []
    for number, (train, test) in enumerate(folds(data), start=1):
        started = time.perf_counter()
        ensemble = classifier.train_demo([data["preps"][i] for i in train], data["labels"][train])
        tfidf, mining = text_model.tfidf_votes(ensemble, [classifier.features(data["preps"][i]) for i in test])
        layers = fit_layers(data, train)
        logits = data["views"][test] @ layers["head_coef"].T + layers["head_intercept"]
        exp = np.exp(logits - logits.max(axis=1, keepdims=True))
        votes = {"tfidf": tfidf, "text_mining": mining, "bge_m3": exp / exp.sum(axis=1, keepdims=True)}
        ordered = {}
        for name, arrays in (("published", published_layers(data)), ("trained", layers)):
            index = search_index(data, arrays, train)
            similar = []
            for i, question in zip(test, vectors(data, arrays, test, query=True)):
                fused, scores = index.fused(data["preps"][i], question)
                similar.append(text_model.neighbour_vote(fused, y[train], k))
                for method, values in [*scores.items(), ("fusion", fused)]:
                    ordered.setdefault((name, method), []).append(y[train][top_indices(values, 5)])
            votes["similar" if name == "trained" else "similar_published"] = np.array(similar)
        votes["advanced"] = text_model.combine(votes)
        votes["tfidf_and_mining"] = classifier.VOTE_WEIGHTS[2] * mining + (1 - classifier.VOTE_WEIGHTS[2]) * tfidf
        for name, p in votes.items():
            probabilities.setdefault(name, []).append(p)
        for name, rows in ordered.items():
            precision.setdefault(name, []).append((precision_at(rows, y[test]), len(test)))
        tested.append(test)
        print(f"fold {number}: " + ", ".join(f"{n} {(p.argmax(1) == y[test]).mean():.3f}" for n, p in votes.items())
              + f" ({time.perf_counter() - started:.0f}s)", flush=True)
    order = np.concatenate(tested)
    latin = np.array([data["rows"][i]["language"] in ("en", "hi-en", "te-en") for i in order])
    result = {}
    print(f"\n5-fold accuracy on {len(order)} natural complaints: all | English and romanised | Indian scripts")
    for name, parts in probabilities.items():
        right = np.concatenate(parts).argmax(axis=1) == y[order]
        result[name] = {"accuracy": round(float(right.mean()), 4), "latin": round(float(right[latin].mean()), 4),
                        "native_script": round(float(right[~latin].mean()), 4)}
        print(f"  {name:<20} {right.mean():.3f} | {right[latin].mean():.3f} | {right[~latin].mean():.3f}")
    found = {"published": {}, "trained": {}}
    for (name, method), rows in precision.items():
        found[name][method] = round(sum(p * n for p, n in rows) / sum(n for _, n in rows), 4)
    print("Share of the first 5 search results with the right category (published -> trained):")
    for method in found["trained"]:
        print(f"  {METHOD_LABELS.get(method, 'RRF fusion'):<12} {found['published'][method]:.3f} -> "
              f"{found['trained'][method]:.3f}")
    everything = np.arange(len(y))
    layers = fit_layers(data, everything)
    small = {n: v.astype(np.float16) if v.dtype.kind == "f" and v.ndim else v for n, v in layers.items()}
    np.savez_compressed(rag_dir() / ADAPTER_FILE, **small)
    stored = Adapters.load()
    arrays = {"bge_projection": stored.bge, "splade_gain": stored.splade, "colbert_projection": stored.colbert}
    VectorTable({text_key(data["rows"][i]["text"], stored.version): v
                 for i, v in zip(everything, vectors(data, arrays, everything))}).save(
        rag_dir() / text_model.CORPUS_VECTORS)
    update_report(model_version=text_model.VERSION, technique=text_model.TECHNIQUE, weights=text_model.WEIGHTS,
                  training_rows=len(y), fingerprint=data["key"], accuracy=result["advanced"]["accuracy"],
                  cross_validation={"rows": len(order), "folds": FOLDS, "accuracy": result},
                  search_precision_at_5=found)
    print(f"\nSaved {ADAPTER_FILE} and {text_model.CORPUS_VECTORS} to {rag_dir()}")


def cross_encoder_precision(model, tokenizer, data, texts, train, test):
    """Precision at 5 on fold 1 when the cross-encoder reorders the first 20 fused results."""
    import torch

    from ai.rag.fusion import top_indices
    from ai.rag.index import RERANK_DEPTH
    from ai.rag.training import precision_at

    y = data["y"]
    if "candidates" not in data:
        layers = fit_layers(data, train)
        index = search_index(data, layers, train)
        data["candidates"] = [top_indices(index.fused(data["preps"][i], q)[0], RERANK_DEPTH)
                              for i, q in zip(test, vectors(data, layers, test, query=True))]
    model.eval()
    ordered = []
    with torch.no_grad():
        for i, found in zip(test, data["candidates"]):
            encoded = tokenizer([texts[i]] * len(found), [texts[train[j]] for j in found], padding=True,
                                truncation=True, max_length=96, return_tensors="pt")
            scores = model(**encoded).logits[:, 0].numpy()
            ordered.append(y[train][found[np.argsort(-scores)]])
    return (precision_at([y[train][f] for f in data["candidates"]], y[test]), precision_at(ordered, y[test]))


def step_cross_encoder(data, questions):
    import torch
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    from ai.config import HF_CACHE_DIR
    from ai.rag import training
    from ai.rag.encoders import CROSS_ENCODER, FILES, rag_dir, view
    from scripts.setup_rag_models import CROSS_ENCODER_REPO

    texts = [view(p) for p in data["preps"]]
    canonical = canonical_vectors(data)
    tokenizer = AutoTokenizer.from_pretrained(CROSS_ENCODER_REPO, cache_dir=str(HF_CACHE_DIR))

    def fresh():
        return AutoModelForSequenceClassification.from_pretrained(CROSS_ENCODER_REPO, cache_dir=str(HF_CACHE_DIR))

    def tune(model, index):
        a, b = training.complaint_pairs(canonical[index], data["y"][index], sample_weights(data, index), questions)
        return training.fine_tune_cross_encoder(model, tokenizer, texts, (index[a], index[b]))

    train, test = folds(data)[0]
    model = fresh()
    fusion, before = cross_encoder_precision(model, tokenizer, data, texts, train, test)
    print(f"fold 1, first 5 results right: fusion {fusion:.3f}, + published cross-encoder {before:.3f}", flush=True)
    _, after = cross_encoder_precision(tune(model, train), tokenizer, data, texts, train, test)
    deployed = after > before
    print(f"fold 1, first 5 results right: + fine-tuned cross-encoder {after:.3f}", flush=True)
    if deployed:
        from onnxruntime.quantization import QuantType, quantize_dynamic

        model = tune(fresh(), np.arange(len(texts))).eval()
        target = rag_dir() / FILES[CROSS_ENCODER][0]
        full = rag_dir() / "cross_encoder_full.onnx"
        sample = tokenizer(["pothole near school"], ["large pothole on main road"], return_tensors="pt")
        axes = {0: "batch", 1: "length"}
        torch.onnx.export(model, (sample["input_ids"], sample["attention_mask"]), str(full), dynamo=False,
                          input_names=["input_ids", "attention_mask"], output_names=["logits"], opset_version=17,
                          dynamic_axes={"input_ids": axes, "attention_mask": axes, "logits": {0: "batch"}})
        quantize_dynamic(str(full), str(target), weight_type=QuantType.QUInt8, reduce_range=True)
        full.unlink()
        print(f"Saved the fine-tuned cross-encoder to {target}")
    else:
        print("No improvement: the published cross-encoder stays in use.")
    update_report(cross_encoder={"rows": len(test), "precision_at_5": {
        "fusion": round(fusion, 4), "published": round(before, 4), "fine_tuned": round(after, 4)},
        "deployed": "fine-tuned" if deployed else "published", "training_questions": questions})


def step_evaluate():
    """Challenge sets: never used for training or for choosing anything."""
    from ai.nlp import classifier
    from ai.nlp.corpus import load_challenge, load_multilingual_challenge
    from ai.nlp.text_preprocessor import preprocess
    from scripts.train_text_classifier import keyword_blended, metrics, per_language, strip_private

    model, reason = classifier.get_classifier()
    if reason:
        print(f"ERROR: {reason}")
        return 1
    sections = {}
    for name, rows in (("challenge", load_challenge()), ("multilingual_challenge", load_multilingual_challenge())):
        preps, truth = [preprocess(r["text"]) for r in rows], [r["label"] for r in rows]
        started = time.perf_counter()
        votes = [model.model.votes(p) for p in preps]
        milliseconds = (time.perf_counter() - started) * 1000 / len(rows)
        proba = model.predict_proba(preps)
        predicted = [model.classes[i] for i in proba.argmax(axis=1)]
        blended = keyword_blended(classifier, preps, proba, model.classes)
        result = strip_private(metrics(truth, predicted, model.classes))
        result.update(rows=len(rows), milliseconds_per_text=round(milliseconds, 1),
                      accuracy_with_keywords=metrics(truth, blended, model.classes)["accuracy"],
                      components={v: round(float(np.mean([model.classes[int(np.argmax(one[v]))] == t
                                                          for one, t in zip(votes, truth)])), 4) for v in votes[0]},
                      misclassified=[{"text": r["text"], "true": t, "predicted": p, "predicted_with_keywords": b}
                                     for r, t, p, b in zip(rows, truth, predicted, blended) if t != p or t != b])
        if name == "multilingual_challenge":
            result["per_language"] = per_language(truth, predicted, [r["language"] for r in rows])
        sections[name] = result
        print(f"{name}: accuracy {result['accuracy']:.3f}, with category keywords "
              f"{result['accuracy_with_keywords']:.3f}, votes {result['components']}, {milliseconds:.0f} ms per text")
    update_report(**sections)
    return 0


def main():
    parser = argparse.ArgumentParser(description="Train and measure the advanced text model.")
    parser.add_argument("--step", choices=["layers", "cross-encoder", "evaluate"], required=True)
    parser.add_argument("--questions", type=int, default=700, help="training questions of the cross-encoder")
    args = parser.parse_args()
    os.environ["TEXT_MODE"] = "advanced"
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    from ai.rag.encoders import missing_files

    if missing_files():
        print(f"ERROR: missing {', '.join(missing_files())}. Run scripts/setup_rag_models.py first.")
        return 2
    if args.step == "evaluate":
        return step_evaluate()
    data = load_data()
    if args.step == "layers":
        step_layers(data)
    else:
        step_cross_encoder(data, args.questions)
    return 0


if __name__ == "__main__":
    sys.exit(main())
