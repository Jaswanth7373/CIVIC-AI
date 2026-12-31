import os

# The AI unit tests stay fast and offline: no YOLO26 scene detection unless a test switches it on.
os.environ.setdefault("YOLO_SCENE", "off")
os.environ["GROUNDING_DINO"] = "off"   # nor Grounding DINO (tests use a fake network)
# Legacy vision tests use a fake CLIP encoder built around the whole-image prompts; region tests switch it on.
os.environ.setdefault("VISION_REGIONS", "off")
# The photo model follows MODEL_MODE in the tests, whatever backend/.env says.
os.environ["VISION_MODE"] = ""
# The same for the text model: TF-IDF unless a test switches the advanced models on.
os.environ["TEXT_MODE"] = ""
