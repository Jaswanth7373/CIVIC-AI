"""Defect taxonomy: what counts as a civic *issue* in a photo, and what is only *scene context*.

A pole, overhead wires, vehicles, trees, buildings and people are **not** issues. Only a visible defect is.
Every defect label belongs to exactly one civic category (the default ``CivicCategory`` slugs), carries a
severity prior (how bad this defect usually is, 0-1), an emergency flag (an immediate danger to life:
the citizen is told to stay away and call 112, the department head and administrators are alerted) and the
CLIP prompts that describe it.

Electrical defects (fallen / leaning pole, hanging or downed wires, an open junction box, a burnt or sparking
transformer, a dead lamp at night) map to the ``streetlight`` category ("Streetlight / Electricity"); an
**intact** pole only ever appears in ``scene_objects``.

``DEFECT_COUNTERPARTS`` pairs a defect with the intact object it is easily confused with. The region model
only credits such a defect where CLIP prefers the defect prompt over its intact counterpart (a two-way
contrast), which is what keeps an upright pole in the background from turning a pothole photo into an
electrical complaint.
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Defect:
    label: str
    category: str
    name: str
    severity_prior: float
    emergency: bool = False
    prompts: tuple = field(default_factory=tuple)


DEFECTS: dict[str, Defect] = {d.label: d for d in (
    # --- Roads --------------------------------------------------------------------------------------------
    Defect("pothole", "pothole", "pothole", 0.70, prompts=(
        "a photo of a pothole on a road", "a deep hole in the asphalt road surface", "a road with many potholes",
        "a pothole filled with muddy rain water on a road", "a broken muddy road full of potholes and puddles")),
    Defect("road_crack", "road_crack", "cracked or broken road surface", 0.50, prompts=(
        "cracks in the asphalt road", "a cracked road surface", "alligator cracking on a damaged road")),
    # --- Sanitation / drainage / water --------------------------------------------------------------------
    Defect("garbage", "garbage", "garbage heap", 0.55, prompts=(
        "a pile of garbage on the street", "trash and plastic waste dumped on the roadside",
        "an overflowing garbage bin", "litter and rubbish scattered on a footpath")),
    Defect("waterlogging", "drainage", "waterlogging or blocked drain", 0.60, prompts=(
        "a flooded street with muddy water", "a waterlogged road after heavy rain",
        "an open drain full of dirty sewage water", "a blocked drain overflowing onto the road")),
    Defect("major_flooding", "drainage", "major flooding", 0.95, emergency=True, prompts=(
        "a street completely flooded with deep water up to the knees", "cars half submerged in a flooded road")),
    Defect("pipe_leak", "water_leak", "pipe leak", 0.55, prompts=(
        "a leaking water pipe", "water spraying from a burst pipeline", "clean water gushing out of a broken pipe",
        "a water leak from a pipe on the pavement")),
    Defect("open_manhole", "open_manhole", "open manhole", 0.90, emergency=True, prompts=(
        "an open manhole on the road", "an uncovered manhole hole in the street", "a missing manhole cover")),
    # --- Trees ----------------------------------------------------------------------------------------------
    Defect("fallen_tree", "fallen_tree", "fallen tree or branches", 0.70, prompts=(
        "a fallen tree blocking the road", "an uprooted tree lying across the street",
        "broken tree branches lying on the road")),
    # --- Electrical -----------------------------------------------------------------------------------------
    Defect("fallen_pole", "streetlight", "fallen or leaning pole", 0.95, emergency=True, prompts=(
        "a fallen electric pole lying on the ground", "a collapsed utility pole",
        "a street light pole knocked down on the ground", "a leaning tilted electric pole about to fall")),
    Defect("hanging_wire", "streetlight", "hanging or downed wires", 0.95, emergency=True, prompts=(
        "a snapped electric wire lying on the road", "downed power lines lying on the street",
        "a broken live cable hanging down to the ground")),
    Defect("damaged_transformer", "streetlight", "damaged or sparking transformer", 0.95, emergency=True, prompts=(
        "a burnt damaged electrical transformer", "sparks and fire from an electrical transformer")),
    Defect("broken_light", "streetlight", "broken streetlight or exposed junction box", 0.60, prompts=(
        "a broken street lamp", "an open electrical junction box with exposed wires on a pole",
        "a dark street at night with a dead street light", "a damaged streetlight with its lamp broken")),
    # --- Fire (no fire category: reported under "other", always an emergency) ------------------------------
    Defect("fire_smoke", "other", "fire or smoke", 1.0, emergency=True, prompts=(
        "a fire burning on the street with flames", "thick black smoke rising from a fire")),
)}

#: Non-defect scene context. Never an issue on its own.
CONTEXT_OBJECTS: dict[str, tuple] = {
    "intact_pole": ("an upright intact electric pole", "a working street light on a pole",
                    "overhead power lines against the sky", "a utility pole with power lines beside a road"),
    "normal_road": ("a clean smooth undamaged road", "a normal city street"),
    "vehicles": ("cars and motorcycles on a street", "a parked car"),
    "people": ("people walking on a street",),
    "trees": ("green trees and plants", "a healthy standing tree"),
    "buildings": ("a building facade", "shops along a street"),
    "animals": ("a cow standing on the road", "a stray dog on the street"),
    "sky": ("the sky with clouds", "a hazy grey sky"),
    "overhead_cables": ("a tangle of overhead cables strung between poles above a street",
                        "many telephone and power cables overhead"),
}
CONTEXT_NAMES = {"intact_pole": "intact pole / power lines", "normal_road": "road", "vehicles": "vehicles",
                 "people": "people", "trees": "trees", "buildings": "buildings", "animals": "animals", "sky": "sky",
                 "overhead_cables": "overhead cables"}

#: defect -> the intact object it is confused with (two-way contrast gate, see module docstring). Road defects
#: are deliberately NOT gated against "normal road": a pothole photo is also a road photo (measured: gating
#: them lowered dev accuracy).
DEFECT_COUNTERPARTS = {"fallen_pole": "intact_pole", "hanging_wire": "overhead_cables",
                       "damaged_transformer": "intact_pole", "broken_light": "intact_pole",
                       "fallen_tree": "trees", "major_flooding": "waterlogging", "fire_smoke": "sky"}

#: Category -> severity prior (the worst of its defects), used by the primary-issue score.
CATEGORY_SEVERITY_PRIOR: dict[str, float] = {}
for _d in DEFECTS.values():
    CATEGORY_SEVERITY_PRIOR[_d.category] = max(CATEGORY_SEVERITY_PRIOR.get(_d.category, 0.0), _d.severity_prior)
CATEGORY_SEVERITY_PRIOR.setdefault("other", 0.3)

#: Demo-heuristic class -> defect label (the OpenCV patterns are already defect patterns; the streetlight one
#: needs a dark night scene, so a daylight pole never fires it).
DEMO_CLASS_DEFECT = {"pothole": "pothole", "garbage": "garbage", "drainage": "waterlogging",
                     "streetlight": "broken_light", "water_leak": "pipe_leak", "open_manhole": "open_manhole",
                     "road_crack": "road_crack", "fallen_tree": "fallen_tree"}

#: Category -> default defect label (used when a model only reports a category).
CATEGORY_DEFAULT_DEFECT = {"pothole": "pothole", "garbage": "garbage", "drainage": "waterlogging",
                           "streetlight": "broken_light", "water_leak": "pipe_leak", "open_manhole": "open_manhole",
                           "road_crack": "road_crack", "fallen_tree": "fallen_tree"}

#: Text hazard terms (ai.nlp impact ``signals.critical_hazards``) that make a complaint an emergency.
TEXT_EMERGENCY_TERMS = frozenset({"live wire", "electrocution", "electric shock", "open manhole", "manhole open",
                                  "fire", "short circuit", "gas leak", "gas leakage", "sparking", "sparks",
                                  "flooded", "drown"})

EMERGENCY_NUMBER = "112"
SAFETY_MESSAGES = {
    "streetlight": "Stay at least 10 metres away from fallen poles, wires and transformers and keep others away. "
                   "Do not touch anything metal nearby.",
    "open_manhole": "Keep people and vehicles away from the open manhole and mark it if you can do so safely.",
    "drainage": "Do not walk or drive through deep or fast-moving flood water.",
    "other": "Move away from the fire or smoke and keep others away.",
}


def safety_message(category: str) -> str:
    """Citizen-facing safety instruction for an emergency in ``category``."""
    specific = SAFETY_MESSAGES.get(category, "Keep a safe distance and keep others away.")
    return f"{specific} If anyone is in danger call {EMERGENCY_NUMBER} (emergency services) now."
