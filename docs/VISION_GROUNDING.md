# Grounding DINO: finding what the words name

Grounding DINO reads a photo together with a phrase and returns the box that the phrase refers to. It works next to
the other photo models and replaces none of them:

| Model | Question it answers |
|---|---|
| YOLO26 (`ai/vision/scene.py`) | Which people, vehicles and animals are near the problem? |
| CLIP with the trained adapter (`ai/vision/regions.py`, `adapter.py`) | Which category is it? |
| **Grounding DINO** (`ai/vision/grounding.py`) | Where exactly is it, and are the things the citizen wrote about in the photo? |

"Image-text detection" here means finding objects from a description. Reading written text in a photo (shop signs,
street names) is a different task, OCR, and is not part of this.

## What it does for a complaint

1. The complaint is analysed and saved as before. The citizen does not wait for this step.
2. The background job `complaint.ground` asks for the category ("open manhole") and for up to four things the
   description names ("electric pole", "wire"). Descriptions in Hindi, Telugu and romanised text work too, because the
   words are first normalised by `ai/nlp` ("bijli ka khamba" becomes "electric pole").
3. The exact box replaces the approximate region in the report ("What the image model saw").
4. The report lists the described things as *found in the photo* or *not confirmed in the photo*; the found ones are
   also drawn on the complaint photo (citizen, officer and administrator pages).

It never changes category, severity, priority or department. A photo that is already located by a trained detector, a
complaint without a photo, and the category "Other" keep what they had.

## Results

Measured with `scripts/evaluate_grounding.py`; raw numbers in `backend/sample_data/grounding_eval.json`.

**Where is the damage?** 63 photos with a hand-marked area. Overlap is intersection over union (1 = the same box); a
good match has at least 0.5.

| Photos | Approximate region (before) | Grounding DINO |
|---|---|---|
| **All 63** | overlap 0.24, good match 13% | overlap 0.55, good match 59% |
| 16 road photos of the project | overlap 0.31, good match 19% | overlap 0.56, good match 62% |
| 10 pothole photos | overlap 0.20, good match 20% | overlap 0.55, good match 60% |
| 37 crack photos | overlap 0.23, good match 8% | overlap 0.54, good match 57% |

The wording of the question was compared on these same photos, so expect a little less on new ones. With a plain
one-phrase question the overlap was 0.43 (good match 41 %), still clearly better than before.

**Is the described thing in the photo?** 27 photos that were not used to choose the threshold.

| Thing | Visible: found | Not visible: wrongly found |
|---|---|---|
| **All** | 22 of 28 | 11 of 89 |
| Electric pole | 7 of 7 | 4 of 15 |
| Wire | 3 of 5 | 0 of 17 |
| Tree | 8 of 12 | 0 of 8 |
| Garbage bin | 0 of 0 (no example in the test half) | 4 of 26 |
| Manhole | 4 of 4 | 3 of 23 |

### What was tried and rejected

* **Letting it choose the category.** Asked for all categories at once, it reported a "flooded road" in almost every
  photo.
* **Letting it say whether the damage is there.** Asked for the right category it answered "found" in 83 % of the test
  photos, asked for a wrong one in 69 %. That is why it only locates what the analysis has already decided.
* **Trusting it alone for described things.** CLIP now checks each located part.
* **Choosing between the boxes of several phrasings.** Only the main phrase is scored; the related one ("hole in road")
  stays in the question as context, which gives better boxes than leaving it out.
* **The published ONNX version** (`onnx-community/grounding-dino-tiny-ONNX`). With several phrases its answer depended
  on their order, so the original PyTorch model is used.

### Limits

* The boxes were measured on road damage only (potholes and cracks). For garbage, flooding, streetlights, leaks,
  manholes and trees there are no hand-marked areas to compare with.
* The things were labelled by an AI assistant looking at the photos, not by a person. Only poles, wires, trees and
  manholes have enough examples; bins have one, and transformers, drains, pipes, benches, bags, bus shelters and
  street lights were not measured.
* "Not confirmed" does not mean the citizen is wrong: small, dark or hidden things are missed.
* The box says where the reported problem most likely is. It is no proof that the problem exists.
* The network was used as published; it was not trained on civic photos.
* In a look at nine stored complaints, seven boxes were right. Two were not: a tree that was already removed (bushes were
  marked) and a broken pole (a street light in the background was marked).

## Setup

Needs `requirements-ml.txt` (torch, transformers) and the weights, once:

```powershell
cd backend
.\venv\Scripts\python scripts\setup_grounding_dino.py --check   # 690 MB download, then one sample photo
```

| Setting | Meaning |
|---|---|
| `GROUNDING_DINO=auto` (default) | Used when the weights are installed. The server never downloads them itself |
| `GROUNDING_DINO=off` | Not used |

On the development laptop (6 CPU threads, no GPU) a photo takes about 3 seconds when the computer is free, 5 when it
is busy, and the first one about 25 because the network is loaded. The network runs in a helper process
(`ai/vision/grounding_worker.py`) that uses 0.7 to 1.0 GB of memory (up to 1.9 GB reserved) and ends after three minutes
without a photo, which gives all of it back. If it fails or runs out of memory, the complaint simply keeps its approximate
region.
The status is shown in the admin list of AI models.

## Licence

`IDEA-Research/grounding-dino-tiny`: Apache-2.0. It runs on the server; photos are not sent anywhere.
