"""Download Grounding DINO once (690 MB, Apache-2.0) into the model cache.

    venv/Scripts/python.exe scripts/setup_grounding_dino.py            # download
    venv/Scripts/python.exe scripts/setup_grounding_dino.py --check    # also run it on one sample photo

``GROUNDING_DINO=auto`` (the default) uses it as soon as the files are there; the server never downloads anything
during a request. Needs ``pip install -r requirements-ml.txt``. This script only downloads public files.
"""
import argparse
import os
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


def main():
    parser = argparse.ArgumentParser(description="Download Grounding DINO.")
    parser.add_argument("--check", action="store_true", help="run it once on a bundled sample photo")
    args = parser.parse_args()

    from huggingface_hub import snapshot_download

    from ai.config import HF_CACHE_DIR
    from ai.vision import grounding

    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    if grounding.snapshot() is None:
        snapshot_download(grounding.MODEL_ID, revision=grounding.MODEL_REVISION, cache_dir=str(HF_CACHE_DIR),
                          allow_patterns=["*.json", "*.safetensors", "vocab.txt"])
    if grounding.snapshot() is None:
        print("ERROR: the download finished but files are missing")
        return 1
    print(f"Ready: {grounding.snapshot()}")
    if args.check:
        from ai.vision.preprocessing import load_image

        photo = BACKEND / "sample_data" / "real_images" / "open_manhole" / "open_manhole_01.jpg"
        result = grounding.ground(load_image(photo), category="open_manhole", text="open manhole near the wall")
        print(result)
        return 0 if result["status"] == "ok" else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
