"""The four pretrained search models, run with ONNX Runtime on the CPU (int8 weights, no PyTorch at run time).

==============  ==============================================  =============================================
Model           Weights (licence)                               What it returns for a text
==============  ==============================================  =============================================
BGE-M3          ``BAAI/bge-m3`` (MIT), 100+ languages           one 1024-d *dense* vector: the meaning
SPLADE          ``prithivida/Splade_PP_en_v1`` (Apache-2.0)     *sparse* weights over 30 522 words, including
                                                                related words the citizen did not write
ColBERTv2       ``colbert-ir/colbertv2.0`` (MIT)                one 128-d vector *per word* (late interaction)
Cross-encoder   ``cross-encoder/mmarco-mMiniLMv2-L12-H384-v1``  reads two texts together: do they describe
                (Apache-2.0), multilingual                      the same kind of problem?
==============  ==============================================  =============================================

SPLADE and ColBERTv2 only know English, so they receive the *canonical* text of the preprocessor ("gaddha" and
"గుంత" both become "pothole"). BGE-M3 reads every Indian script, so it gets two views: the citizen's own words
and the canonical text.

``scripts/setup_rag_models.py`` downloads the weights and writes the files listed in ``FILES`` to ``rag_dir()``.
Each model is loaded on first use. ``missing_files()`` says what is absent; callers then keep the TF-IDF path.
"""
import os
import threading
from functools import lru_cache
from pathlib import Path

import numpy as np

from ..config import MODEL_PATH

BGE, SPLADE, COLBERT, CROSS_ENCODER = "bge-m3", "splade", "colbertv2", "cross-encoder"
FILES = {
    BGE: ("bge_m3.onnx", "bge_m3_tokenizer.json"),
    SPLADE: ("splade.onnx", "splade_tokenizer.json"),
    COLBERT: ("colbertv2.onnx", "colbertv2_tokenizer.json"),
    CROSS_ENCODER: ("cross_encoder.onnx", "bge_m3_tokenizer.json"),   # same XLM-R vocabulary as BGE-M3: shared
}
BGE_DIM = 1024
SPLADE_VOCAB = 30522
COLBERT_HIDDEN, COLBERT_DIM = 768, 128
COLBERT_QUERY_LENGTH = 32                    # questions are filled up to 32 words with [MASK], as in the paper
_QUERY_MARK, _DOC_MARK, _MASK = 1, 2, 103    # [unused0], [unused1] and [MASK] in the BERT vocabulary
MAX_TOKENS = {"bge_m3_tokenizer.json": 256, "splade_tokenizer.json": 128, "colbertv2_tokenizer.json": 128}


def rag_dir():
    """Folder of the search models (``RAG_MODEL_DIR`` or ``MODEL_PATH/rag``)."""
    return Path(os.environ.get("RAG_MODEL_DIR") or MODEL_PATH / "rag")


def missing_files(names=tuple(FILES)):
    """Files of ``names`` that are not on disk (plus "onnxruntime" when the package is absent)."""
    import importlib.util

    missing = [f for name in names for f in FILES[name] if not (rag_dir() / f).exists()]
    missing += [p for p in ("onnxruntime", "tokenizers") if importlib.util.find_spec(p) is None]
    return missing


def _threads():
    try:
        return max(1, int(os.environ.get("RAG_THREADS") or min(4, os.cpu_count() or 1)))
    except ValueError:
        return 4


def view(prep):
    """The English-normalised text of a ``preprocess()`` result (never empty)."""
    return prep.get("canonical") or prep.get("clean") or " "


def l2(matrix):
    matrix = np.asarray(matrix, dtype=np.float32)
    norm = np.linalg.norm(matrix, axis=-1, keepdims=True)
    return matrix / np.where(norm == 0, 1.0, norm)


@lru_cache(maxsize=8)
def _tokenizer(path):
    """One tokenizer per file and process (the multilingual one takes about 250 MB)."""
    from tokenizers import Tokenizer

    tokenizer = Tokenizer.from_file(path)
    tokenizer.no_padding()
    tokenizer.enable_truncation(MAX_TOKENS[Path(path).name])
    return tokenizer


class OnnxModel:
    """One ONNX file and its tokenizer.

    Texts are encoded one at a time on purpose: int8 weights use a value range measured on the whole batch, so the
    same text would get slightly different vectors in different batches.
    """

    def __init__(self, name, directory=None):
        import onnxruntime as ort

        model_file, tokenizer_file = ((Path(directory) if directory else rag_dir()) / f for f in FILES[name])
        options = ort.SessionOptions()
        options.intra_op_num_threads = _threads()
        options.enable_cpu_mem_arena = False   # give memory back after each text: this shares a small machine
        options.log_severity_level = 3
        self.name = name
        self.session = ort.InferenceSession(str(model_file), options, providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.session.get_inputs()}
        self.tokenizer = _tokenizer(str(tokenizer_file))

    def run(self, ids, mask=None, types=None, outputs=None):
        ids = np.asarray([ids], dtype=np.int64)
        mask = np.ones_like(ids) if mask is None else np.asarray([mask], dtype=np.int64)
        types = np.zeros_like(ids) if types is None else np.asarray([types], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": mask, "input_mask": mask, "token_type_ids": types,
                "segment_ids": types}
        return self.session.run(outputs, {k: v for k, v in feed.items() if k in self.inputs})[0]

    def ids(self, text):
        return self.tokenizer.encode(text or " ").ids


_models, _lock = {}, threading.Lock()


def get_model(name):
    """The process-wide :class:`OnnxModel` (loaded once; raises when its files are missing)."""
    key = (name, str(rag_dir()))
    with _lock:
        if key not in _models:
            _models[key] = OnnxModel(name)
        return _models[key]


def unload():
    """Free every loaded search model."""
    with _lock:
        _models.clear()
        _tokenizer.cache_clear()


def bge_dense(text):
    """BGE-M3 dense vector (1024-d, length 1) of one text."""
    return l2(get_model(BGE).run(get_model(BGE).ids(text), outputs=["sentence_embedding"])[0])


def bge_views(prep):
    """2048-d vector: the citizen's own words next to the canonical text, each with equal weight."""
    raw, canonical = prep.get("clean") or view(prep), view(prep)
    first = bge_dense(raw)
    second = first if canonical == raw else bge_dense(canonical)
    return np.concatenate([first, second]) / np.sqrt(2.0, dtype=np.float32)


def splade_weights(prep):
    """SPLADE term weights, dense array over the 30 522-word vocabulary: ``max over words of log(1 + relu)``."""
    model = get_model(SPLADE)
    logits = model.run(model.ids(view(prep)))[0]
    weights = np.log1p(np.maximum(logits, 0.0)).max(axis=0).astype(np.float32)
    weights[weights < 0.01] = 0.0
    return weights


def colbert_hidden(prep, *, query):
    """ColBERTv2 word vectors before the 128-d projection, shape (words, 768)."""
    model = get_model(COLBERT)
    ids = model.ids(view(prep))
    ids = [ids[0], _QUERY_MARK if query else _DOC_MARK, *ids[1:]]
    mask = None
    if query:
        ids = ids[:COLBERT_QUERY_LENGTH]
        padding = COLBERT_QUERY_LENGTH - len(ids)
        mask = [1] * len(ids) + [0] * padding
        ids = ids + [_MASK] * padding
    return model.run(ids, mask=mask)[0].astype(np.float32)


def cross_encoder_scores(text, others):
    """Cross-encoder logit of ``text`` against each of ``others`` (higher = more alike)."""
    model = get_model(CROSS_ENCODER)
    out = []
    for other in others:
        encoded = model.tokenizer.encode(text or " ", other or " ")
        out.append(float(np.ravel(model.run(encoded.ids, types=encoded.type_ids))[0]))
    return np.asarray(out, dtype=np.float32)
