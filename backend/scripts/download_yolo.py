"""Download the pretrained YOLO26n (COCO) weights used for scene context detection.

Usage (from ``backend/``)::

    venv/Scripts/python.exe scripts/download_yolo.py            # -> ml_models/yolo/yolo26n.pt (5 MB)
    venv/Scripts/python.exe scripts/download_yolo.py --check    # also run it once on a sample photo

``YOLO_SCENE=auto`` (the default) runs the scene detector as soon as this file exists; the server never downloads
weights during a request. The weights come from the official Ultralytics assets release (AGPL-3.0).
"""
import argparse
import os
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


def main():
    parser = argparse.ArgumentParser(description="Download the YOLO26n scene-detector weights.")
    parser.add_argument("--check", action="store_true", help="run the detector once on a bundled sample photo")
    args = parser.parse_args()

    from ai.vision import scene

    try:
        from ultralytics import YOLO
    except ImportError:
        print("ERROR: the 'ultralytics' package is not installed. Run: pip install -r requirements-ml.txt")
        return 2

    target = scene.scene_weights()
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        print(f"Already present: {target} ({target.stat().st_size / 1e6:.1f} MB)")
    else:
        cwd = os.getcwd()
        os.chdir(target.parent)   # Ultralytics downloads a bare asset name into the working directory
        try:
            YOLO(target.name)
        finally:
            os.chdir(cwd)
        if not target.exists():
            print(f"ERROR: download finished but {target} is missing")
            return 1
        print(f"Downloaded {target} ({target.stat().st_size / 1e6:.1f} MB)")

    if args.check:
        import cv2

        os.environ["YOLO_SCENE"] = "auto"
        sample = next((BACKEND / "sample_data" / "real_images").rglob("*.jpg"), None) \
            or next((BACKEND / "sample_data" / "images").rglob("*.jpg"), None)
        if sample is None:
            print("No sample photo found to check with.")
            return 0
        started = time.perf_counter()
        result = scene.detect_scene(cv2.imread(str(sample)))
        print(f"{sample.name}: status={result['status']} exposure={result['exposure']} "
              f"({(time.perf_counter() - started) * 1000:.0f} ms incl. loading) - {result['summary'] or result['reason']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
