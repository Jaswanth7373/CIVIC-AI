"""Download the four search models once and prepare them for this computer (``ml_models/rag/``).

    venv/Scripts/python.exe scripts/setup_rag_models.py            # about 1.4 GB download, 2-5 minutes
    venv/Scripts/python.exe scripts/setup_rag_models.py --check    # only say what is missing

* BGE-M3 (MIT): int8 ONNX export. The weights are stored next to the model file, so Windows / Linux map them from
  disk instead of copying all of them into memory.
* SPLADE (Apache-2.0): ONNX model, compressed here from 532 MB to 134 MB (int8).
* ColBERTv2 (MIT): int8 ONNX export; its published 768 -> 128 projection is fetched on its own (0.4 MB).
* Cross-encoder (Apache-2.0): int8 ONNX file, used until ``train_rag_models.py`` writes the fine-tuned one.

Needs ``pip install -r requirements-ml.txt`` (onnxruntime, onnx, huggingface_hub). Nothing about the project or its
complaints is sent anywhere; this script only downloads public files.
"""
import argparse
import json
import os
import shutil
import struct
import sys
import urllib.request
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

import numpy as np  # noqa: E402

BGE_REPO = "Xenova/bge-m3"
SPLADE_REPO = "prithivida/Splade_PP_en_v1"
COLBERT_REPO = "Xenova/colbertv2.0"
CROSS_ENCODER_REPO = "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1"
COLBERT_WEIGHTS = "https://huggingface.co/colbert-ir/colbertv2.0/resolve/main/model.safetensors"
COLBERT_PROJECTION = "colbertv2_projection.npy"


def fetch(repo, name):
    """Path of one file of a public Hugging Face repository (from the local cache when it is there)."""
    from huggingface_hub import hf_hub_download

    from ai.config import HF_CACHE_DIR

    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    try:
        return hf_hub_download(repo, name, cache_dir=str(HF_CACHE_DIR), local_files_only=True)
    except Exception:  # noqa: BLE001 - not cached yet
        return hf_hub_download(repo, name, cache_dir=str(HF_CACHE_DIR))


def fetch_colbert_projection():
    """The ``linear.weight`` tensor of ColBERTv2, read with HTTP ranges instead of downloading 438 MB."""
    def read(start, end):
        request = urllib.request.Request(COLBERT_WEIGHTS, headers={"Range": f"bytes={start}-{end}",
                                                                   "User-Agent": "python"})
        with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310 - fixed https address
            return response.read()

    size = struct.unpack("<Q", read(0, 7))[0]
    tensor = json.loads(read(8, 7 + size))["linear.weight"]
    start, end = tensor["data_offsets"]
    if tensor["dtype"] != "F32" or tensor["shape"] != [128, 768]:
        raise ValueError(f"unexpected ColBERTv2 projection: {tensor}")
    return np.frombuffer(read(8 + size + start, 7 + size + end), dtype=np.float32).reshape(128, 768).T


def with_external_weights(source, target):
    """Rewrite an ONNX file so its weights live in ``<target>.data`` (memory-mapped by ONNX Runtime)."""
    import onnx

    data = target.with_suffix(".onnx.data")
    for old in (target, data):
        old.unlink(missing_ok=True)
    onnx.save_model(onnx.load(source), str(target), save_as_external_data=True, all_tensors_to_one_file=True,
                    location=data.name, size_threshold=1024)


def main():
    parser = argparse.ArgumentParser(description="Download and prepare the search models.")
    parser.add_argument("--check", action="store_true", help="only list the missing files")
    args = parser.parse_args()
    from ai.rag.encoders import BGE, COLBERT, CROSS_ENCODER, FILES, SPLADE, missing_files, rag_dir

    missing = missing_files()
    if args.check:
        print("Missing: " + ", ".join(missing) if missing else f"All search models are ready in {rag_dir()}.")
        return 1 if missing else 0
    folder = rag_dir()
    folder.mkdir(parents=True, exist_ok=True)

    def todo(name):
        if all((folder / f).exists() for f in FILES[name]):
            print(f"{name}: ready")
            return False
        print(f"{name}: preparing ...", flush=True)
        return True

    if todo(BGE):
        with_external_weights(fetch(BGE_REPO, "onnx/sentence_transformers_int8.onnx"), folder / FILES[BGE][0])
        shutil.copyfile(fetch(BGE_REPO, "tokenizer.json"), folder / FILES[BGE][1])
    if todo(SPLADE):
        from onnxruntime.quantization import QuantType, quantize_dynamic

        quantize_dynamic(fetch(SPLADE_REPO, "onnx/model.onnx"), str(folder / FILES[SPLADE][0]),
                         weight_type=QuantType.QUInt8, reduce_range=True)
        shutil.copyfile(fetch(SPLADE_REPO, "tokenizer.json"), folder / FILES[SPLADE][1])
    if todo(COLBERT):
        shutil.copyfile(fetch(COLBERT_REPO, "onnx/model_int8.onnx"), folder / FILES[COLBERT][0])
        shutil.copyfile(fetch(COLBERT_REPO, "tokenizer.json"), folder / FILES[COLBERT][1])
    if not (folder / COLBERT_PROJECTION).exists():
        np.save(folder / COLBERT_PROJECTION, fetch_colbert_projection())
    if todo(CROSS_ENCODER):
        shutil.copyfile(fetch(CROSS_ENCODER_REPO, "onnx/model_quint8_avx2.onnx"), folder / FILES[CROSS_ENCODER][0])
    left = missing_files()
    print("Still missing: " + ", ".join(left) if left else f"Search models ready in {folder}.")
    return 1 if left else 0


if __name__ == "__main__":
    sys.exit(main())
