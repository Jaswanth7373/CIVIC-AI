import os

# The AI unit tests stay fast and offline: no YOLO26 scene detection unless a test switches it on.
os.environ.setdefault("YOLO_SCENE", "off")
# Legacy vision tests use a fake CLIP encoder built around the whole-image prompts; region tests switch it on.
os.environ.setdefault("VISION_REGIONS", "off")
