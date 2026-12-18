import os

# The AI unit tests stay fast and offline: no YOLO26 scene detection unless a test switches it on.
os.environ.setdefault("YOLO_SCENE", "off")
