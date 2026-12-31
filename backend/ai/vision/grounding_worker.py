"""The process that runs Grounding DINO for :mod:`ai.vision.grounding` (``python -m ai.vision.grounding_worker FOLDER``).

It reads questions (a photo and phrases) from its standard input and writes scores and boxes to its standard output,
one at a time, until the input ends. Each message is its length (8 bytes) followed by a numpy ``.npz`` without pickles.
"""
from __future__ import annotations

import gc
import io
import logging
import os
import struct
import sys

import cv2
import numpy as np

from ai import config as ai_config

logger = logging.getLogger("ai.vision.grounding")
SHORT_SIDE, LONG_SIDE = 480, 800      # input size; 800 / 1333 took about three times as long


def send(stream, **arrays):
    buffer = io.BytesIO()
    np.savez(buffer, **arrays)
    stream.write(struct.pack("<Q", buffer.tell()))
    stream.write(buffer.getvalue())
    stream.flush()


def receive(stream) -> dict | None:
    """The next message, or None when the other side is gone."""
    header = stream.read(8)
    if len(header) < 8:
        return None
    size = struct.unpack("<Q", header)[0]
    data = stream.read(size)
    if len(data) < size:
        return None
    with np.load(io.BytesIO(data), allow_pickle=False) as arrays:
        return {name: arrays[name] for name in arrays.files}


class GroundingDino:
    """The network and its tokenizer; ``detect`` returns scores per box and phrase."""

    def __init__(self, folder: Path):
        import torch
        from transformers import AutoTokenizer, GroundingDinoForObjectDetection

        self.torch = torch
        self.tokenizer = AutoTokenizer.from_pretrained(str(folder), local_files_only=True)
        model = GroundingDinoForObjectDetection.from_pretrained(str(folder), dtype=torch.float32,
                                                                local_files_only=True).eval()
        if ai_config.DEVICE == "cpu":   # int8 linear layers: same boxes on the test photos, a little faster, less memory
            try:
                torch.ao.quantization.quantize_dynamic(model, {torch.nn.Linear}, dtype=torch.qint8, inplace=True)
                gc.collect()   # inplace: without it a second copy of the network stays in memory
            except (AttributeError, RuntimeError) as exc:   # not supported by this torch build / processor
                logger.info("Grounding DINO runs unquantized: %s", exc)
        self.model = model.to(ai_config.DEVICE)

    def detect(self, img: np.ndarray, phrases) -> tuple[np.ndarray, np.ndarray]:
        """``(scores [boxes x phrases], boxes [x1, y1, x2, y2] normalised)`` for a BGR image."""
        torch = self.torch
        text, spans = "", []
        for phrase in phrases:
            spans.append((len(text), len(text) + len(phrase)))
            text += f"{phrase}. "
        encoded = self.tokenizer(text.strip(), return_offsets_mapping=True, return_tensors="pt")
        offsets = encoded.pop("offset_mapping")[0].tolist()
        h, w = img.shape[:2]
        scale = min(SHORT_SIDE / min(h, w), LONG_SIDE / max(h, w))
        size = (max(32, round(w * scale)), max(32, round(h * scale)))
        resized = cv2.resize(img, size, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
        pixels = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        pixels = (pixels - np.float32([0.485, 0.456, 0.406])) / np.float32([0.229, 0.224, 0.225])
        inputs = {"pixel_values": torch.from_numpy(pixels.transpose(2, 0, 1)[None].copy()),
                  "pixel_mask": torch.ones((1, size[1], size[0]), dtype=torch.long), **encoded}
        with torch.inference_mode():
            out = self.model(**{k: v.to(ai_config.DEVICE) for k, v in inputs.items()})
        logits, centre = out.logits[0].sigmoid().cpu().numpy(), out.pred_boxes[0].cpu().numpy()
        # the score of a phrase is the mean over its word pieces, which are found by their position in the text
        scores = np.stack([logits[:, [i for i, (a, b) in enumerate(offsets) if b > a and a >= start and b <= end]]
                           .mean(axis=1) for start, end in spans], axis=1)
        boxes = np.concatenate([centre[:, :2] - centre[:, 2:] / 2, centre[:, :2] + centre[:, 2:] / 2], axis=1)
        return scores, boxes.clip(0.0, 1.0)


def serve(source, target, load):
    """Answer questions until ``source`` ends. ``load()`` builds the network for the first one."""
    network = None
    while (question := receive(source)) is not None:
        try:
            network = network or load()
            scores, boxes = network.detect(question["img"], [str(p) for p in question["phrases"]])
            send(target, scores=scores, boxes=boxes)
        except Exception as exc:  # noqa: BLE001 - the server logs it and carries on without boxes
            send(target, error=np.array(f"{type(exc).__name__}: {str(exc)[:300]}"))


def main():
    # Libraries may print; keep the real output for answers only and send everything else to stderr.
    target = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    serve(sys.stdin.buffer, target, lambda: GroundingDino(sys.argv[1]))


if __name__ == "__main__":
    main()
