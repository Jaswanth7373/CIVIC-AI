"""Civic object and damage taxonomy of the Vision Intelligence Engine V2 (docs/VISION_V2.md, "Taxonomy").

One place defines, for each of the 12 civic domains:

* the CLIP prompts that describe a photo of that domain (used by :mod:`ai.vision_v2.router`);
* the objects that can be found in it, each with a stable ``key`` (``roads.pothole``), a display label, the
  text prompts the open-vocabulary detector is given (several phrasings per object; all map back to the key),
  and whether it is an *object* (a pole, a bin) or a *damage* condition (a pothole, a leaning pole);
* the CivicAI complaint category a finding is routed to (``category``, a default ``CivicCategory`` slug), which
  also decides the suggested department;
* safety notes: what a photograph can and cannot show. A suspected hazard is *flagged for qualified human
  inspection*; the engine never states that a wire is live, a structure is unsafe or a light does not work.

Keys never change once used: stored analyses and trained models refer to them. Labels and prompts can be
improved freely.
"""
from __future__ import annotations

from dataclasses import dataclass, field

# ------------------------------------------------------------------------------------------------ safety notes
# Shown next to a finding; the wording is deliberately cautious (BUILD rule: no definitive safety judgment).
SAFETY_NOTES = {
    "electrical": "Suspected electrical hazard. A photograph cannot show whether a wire or component is live: "
                  "keep people away and send a qualified electrical inspector.",
    "structural": "Visible deterioration only. Structural safety or collapse risk needs a qualified engineer's "
                  "assessment.",
    "open_pit": "Open pit or missing cover: a fall risk for people and vehicles until it is inspected and covered.",
    "sewage": "Possible sewage overflow: needs urgent sanitation attention. The photo cannot show what the liquid is.",
    "tree": "Fallen tree or branch: check for entangled wires and blocked traffic before clearing.",
    "fire": "Visible smoke or burning. The photo does not measure pollution; call the fire service (101) if there "
            "is an active fire.",
    "lighting": "A daytime photograph cannot show whether a lamp works; check it after dark.",
    "flood": "Visible water only: the depth of water cannot be measured from a photograph.",
    "pollution": "Visual evidence only. Chemical composition or pollutant concentration cannot be inferred from a "
                 "photograph.",
    "traffic": "Damaged or missing traffic control can endanger road users; verify on site.",
}

# Safety notes that justify asking for *urgent* qualified inspection (priority escalation suggestion).
URGENT_SAFETY = {"electrical", "open_pit", "sewage", "fire"}


@dataclass(frozen=True)
class CivicObject:
    key: str                     # "<domain>.<name>", stable
    label: str                   # shown to people
    prompts: tuple[str, ...]     # open-vocabulary detector phrasings
    kind: str = "object"         # "object" | "damage"
    severity: float = 0.0        # prior 0-1 for damage (how bad this usually is); 0 for intact objects
    safety: str | None = None    # key of SAFETY_NOTES
    category: str | None = None  # CivicCategory slug override (else the domain's)
    damage_of: tuple[str, ...] = ()  # object keys this damage usually belongs to (association)

    @property
    def domain(self) -> str:
        return self.key.split(".", 1)[0]

    @property
    def is_damage(self) -> bool:
        return self.kind == "damage"


@dataclass(frozen=True)
class Domain:
    key: str
    label: str
    category: str                # default CivicCategory slug for findings of this domain
    department_hint: str         # plain-language department, used when no category / department is configured
    clip_prompts: tuple[str, ...]
    objects: tuple[CivicObject, ...] = field(default_factory=tuple)
    notes: tuple[str, ...] = ()  # always-shown limitations of photo evidence in this domain


def _o(domain, name, label, *prompts, **kw):
    return CivicObject(key=f"{domain}.{name}", label=label, prompts=tuple(prompts) or (label.lower(),), **kw)


def _d(domain, name, label, *prompts, severity=0.5, **kw):
    return _o(domain, name, label, *prompts, kind="damage", severity=severity, **kw)


DOMAINS: tuple[Domain, ...] = (
    Domain(
        "roads", "Roads and transportation", "pothole", "Roads / engineering (road maintenance)",
        ("a photo of a damaged road with potholes", "a photo of a cracked asphalt road surface",
         "a photo of a broken footpath or sidewalk", "a photo of a city road"),
        (
            _o("roads", "road", "Road", "road", "asphalt road"),
            _o("roads", "footpath", "Footpath / sidewalk", "sidewalk", "footpath", "pavement"),
            _o("roads", "divider", "Road divider", "road divider", "median barrier"),
            _o("roads", "speed_breaker", "Speed breaker", "speed bump", "speed breaker"),
            _o("roads", "barrier", "Road barrier", "road barrier", "traffic barricade"),
            _o("roads", "crossing", "Pedestrian crossing", "zebra crossing", "pedestrian crossing"),
            _d("roads", "pothole", "Pothole", "pothole", "pothole in road", "hole in asphalt", severity=0.65,
               damage_of=("roads.road",)),
            _d("roads", "crack", "Asphalt crack", "road crack", "cracked asphalt", "crack in road surface",
               severity=0.35, category="road_crack", damage_of=("roads.road",)),
            _d("roads", "surface_damage", "Road surface damage", "damaged road surface", "broken asphalt",
               severity=0.45, category="road_crack", damage_of=("roads.road",)),
            _d("roads", "broken_edge", "Broken road edge", "broken road edge", "crumbling road edge",
               severity=0.4, category="road_crack", damage_of=("roads.road",)),
            _d("roads", "damaged_footpath", "Damaged footpath", "broken sidewalk", "damaged footpath tiles",
               severity=0.4, category="road_crack", damage_of=("roads.footpath",)),
        ),
    ),
    Domain(
        "electricity", "Electricity and electrical infrastructure", "streetlight", "Electricity distribution",
        ("a photo of an electric pole with overhead power lines", "a photo of a transformer on a pole",
         "a photo of fallen or hanging electrical wires", "a photo of an electrical distribution box"),
        (
            _o("electricity", "pole", "Electric pole", "electric pole", "utility pole", "power pole"),
            _o("electricity", "transformer", "Transformer", "transformer", "electrical transformer"),
            _o("electricity", "power_line", "Overhead power line", "power line", "overhead wires"),
            _o("electricity", "cable", "Electrical cable", "electrical cable", "bundle of cables"),
            _o("electricity", "insulator", "Insulator", "insulator", "ceramic insulator"),
            _o("electricity", "distribution_box", "Distribution / junction box", "electrical box",
               "junction box", "distribution box", "electrical control panel"),
            _d("electricity", "leaning_pole", "Leaning pole", "leaning pole", "tilted electric pole",
               severity=0.7, safety="electrical", damage_of=("electricity.pole",)),
            _d("electricity", "broken_pole", "Broken / fallen pole", "broken pole", "fallen electric pole",
               severity=0.85, safety="electrical", damage_of=("electricity.pole",)),
            _d("electricity", "hanging_wire", "Hanging / fallen wire", "hanging wire", "fallen wire on road",
               "low hanging cable", severity=0.85, safety="electrical",
               damage_of=("electricity.power_line", "electricity.cable")),
            _d("electricity", "exposed_component", "Exposed electrical component", "exposed wiring",
               "open electrical box", severity=0.75, safety="electrical",
               damage_of=("electricity.distribution_box",)),
            _d("electricity", "damaged_transformer", "Damaged transformer enclosure", "burnt transformer",
               "damaged transformer", severity=0.8, safety="electrical", damage_of=("electricity.transformer",)),
            _d("electricity", "broken_insulator", "Broken insulator", "broken insulator", severity=0.6,
               safety="electrical", damage_of=("electricity.insulator",)),
        ),
        ("A photograph cannot show whether equipment is energised.",),
    ),
    Domain(
        "streetlight", "Streetlight infrastructure", "streetlight", "Street lighting",
        ("a photo of a street light pole", "a photo of a broken street lamp",
         "a photo of an LED streetlight fixture"),
        (
            _o("streetlight", "pole", "Streetlight pole", "street light pole", "lamp post"),
            _o("streetlight", "fixture", "Streetlight fixture", "street light", "LED street lamp", "lamp head"),
            _o("streetlight", "arm", "Lighting arm", "street light arm"),
            _d("streetlight", "broken_fixture", "Broken lamp fixture", "broken street lamp", "shattered lamp",
               severity=0.45, damage_of=("streetlight.fixture",)),
            _d("streetlight", "missing_lamp", "Missing lamp", "street light pole without lamp", severity=0.4,
               damage_of=("streetlight.pole",)),
            _d("streetlight", "bent_pole", "Bent pole", "bent lamp post", severity=0.6, safety="structural",
               damage_of=("streetlight.pole",)),
            _d("streetlight", "exposed_wiring", "Exposed wiring", "exposed wires at lamp post", severity=0.75,
               safety="electrical", damage_of=("streetlight.pole",)),
        ),
        ("A daytime photograph cannot show whether a lamp works.",),
    ),
    Domain(
        "drainage", "Drainage and sewage", "drainage", "Drainage / sewerage",
        ("a photo of a blocked drain full of garbage", "a photo of an open drainage channel",
         "a photo of an open manhole on a road", "a photo of sewage overflowing on a street"),
        (
            _o("drainage", "drain", "Stormwater drain", "storm drain", "open drain", "drainage channel"),
            _o("drainage", "drain_cover", "Drain cover", "drain grate", "drain cover"),
            _o("drainage", "manhole", "Manhole", "manhole", "manhole cover"),
            _o("drainage", "gutter", "Gutter", "gutter"),
            _o("drainage", "outlet", "Drainage outlet", "drain outlet", "drain pipe outlet"),
            _d("drainage", "blocked_drain", "Blocked drain", "blocked drain", "drain full of garbage",
               "clogged drain", severity=0.55, damage_of=("drainage.drain", "drainage.gutter")),
            _d("drainage", "sewage_overflow", "Sewage overflow", "sewage overflow", "dirty sewage water on street",
               severity=0.75, safety="sewage", damage_of=("drainage.manhole", "drainage.drain")),
            _d("drainage", "open_manhole", "Open manhole", "open manhole", "uncovered manhole", "hole without cover",
               severity=0.9, safety="open_pit", category="open_manhole", damage_of=("drainage.manhole",)),
            _d("drainage", "broken_cover", "Broken drain cover", "broken drain cover", "broken manhole cover",
               severity=0.7, safety="open_pit", category="open_manhole",
               damage_of=("drainage.drain_cover", "drainage.manhole")),
            _d("drainage", "debris", "Accumulated debris", "debris in drain", "silt in drain", severity=0.4,
               damage_of=("drainage.drain",)),
        ),
    ),
    Domain(
        "water_supply", "Water supply", "water_leak", "Water supply",
        ("a photo of a leaking water pipe", "a photo of a burst water pipeline spraying water",
         "a photo of a public water tap", "a photo of a water tank"),
        (
            _o("water_supply", "pipe", "Water pipe", "water pipe", "pipeline"),
            _o("water_supply", "tap", "Public tap", "water tap", "public tap"),
            _o("water_supply", "valve", "Valve", "water valve"),
            _o("water_supply", "meter", "Water meter", "water meter"),
            _o("water_supply", "tank", "Water tank", "water tank"),
            _d("water_supply", "leak", "Pipe leakage", "water leak", "leaking pipe", "water spraying from pipe",
               severity=0.55, damage_of=("water_supply.pipe", "water_supply.valve")),
            _d("water_supply", "broken_pipe", "Broken pipeline", "broken pipe", "burst pipe", severity=0.7,
               damage_of=("water_supply.pipe",)),
            _d("water_supply", "damaged_tap", "Damaged public tap", "broken tap", severity=0.35,
               damage_of=("water_supply.tap",)),
            _d("water_supply", "overflow", "Water overflow", "overflowing water tank", severity=0.4,
               damage_of=("water_supply.tank",)),
        ),
    ),
    Domain(
        "waste", "Waste management", "garbage", "Sanitation / solid waste",
        ("a photo of a pile of garbage on a street", "a photo of an overflowing garbage bin",
         "a photo of illegal dumping of waste", "a photo of plastic litter"),
        (
            _o("waste", "bin", "Garbage bin", "garbage bin", "dustbin", "trash can"),
            _o("waste", "plastic_bottle", "Plastic bottle", "plastic bottle"),
            _o("waste", "glass_bottle", "Glass bottle", "glass bottle"),
            _o("waste", "can", "Aluminium can", "aluminium can", "soda can"),
            _o("waste", "metal_container", "Metal container", "metal container", "tin"),
            _o("waste", "cardboard", "Cardboard", "cardboard", "cardboard box"),
            _o("waste", "paper", "Paper", "paper waste", "newspaper"),
            _o("waste", "plastic_bag", "Plastic bag", "plastic bag", "polythene bag"),
            _o("waste", "food_waste", "Food waste", "food waste", "rotting food"),
            _o("waste", "organic", "Organic waste", "organic waste", "leaves and vegetable waste"),
            _o("waste", "e_waste", "Electronic waste", "electronic waste", "broken electronics"),
            _o("waste", "construction_debris", "Construction debris", "construction debris", "rubble"),
            _o("waste", "rubber", "Rubber waste", "old tyre", "rubber waste"),
            _o("waste", "textile", "Textile waste", "old clothes", "textile waste"),
            _d("waste", "garbage_pile", "Waste accumulation", "pile of garbage", "garbage heap", "mixed waste",
               severity=0.5),
            _d("waste", "overflowing_bin", "Overflowing bin", "overflowing garbage bin", severity=0.5,
               damage_of=("waste.bin",)),
            _d("waste", "illegal_dumping", "Illegal dumping", "garbage dumped on roadside", "litter on ground",
               severity=0.45),
        ),
    ),
    Domain(
        "trees", "Trees and green infrastructure", "fallen_tree", "Horticulture / parks",
        ("a photo of a fallen tree blocking a road", "a photo of a broken tree branch on the street",
         "a photo of a tree guard around a young tree", "a photo of a public garden"),
        (
            _o("trees", "tree", "Tree", "tree"),
            _o("trees", "trunk", "Tree trunk", "tree trunk"),
            _o("trees", "branch", "Branch", "tree branch"),
            _o("trees", "tree_guard", "Tree guard", "tree guard"),
            _d("trees", "fallen_tree", "Fallen tree", "fallen tree", "uprooted tree", "tree lying on road",
               severity=0.75, safety="tree", damage_of=("trees.tree",)),
            _d("trees", "broken_branch", "Broken branch", "broken branch", "fallen branch", severity=0.5,
               safety="tree", damage_of=("trees.branch", "trees.tree")),
            _d("trees", "damaged_guard", "Damaged tree guard", "broken tree guard", severity=0.25,
               damage_of=("trees.tree_guard",)),
            _d("trees", "blocking_vegetation", "Road-blocking vegetation", "overgrown bushes blocking path",
               severity=0.35),
        ),
    ),
    Domain(
        "public_infrastructure", "Public infrastructure", "other", "Engineering (civil works)",
        ("a photo of a broken bus shelter", "a photo of a damaged public bench",
         "a photo of a damaged public toilet", "a photo of broken railings or fencing"),
        (
            _o("public_infrastructure", "bus_shelter", "Bus shelter", "bus shelter", "bus stop"),
            _o("public_infrastructure", "bench", "Public bench", "bench", "public bench"),
            _o("public_infrastructure", "toilet", "Public toilet", "public toilet"),
            _o("public_infrastructure", "railing", "Railing / fencing", "railing", "fence"),
            _o("public_infrastructure", "playground", "Playground equipment", "playground equipment", "swing"),
            _o("public_infrastructure", "building", "Public building", "building"),
            _d("public_infrastructure", "broken_bench", "Damaged bench", "broken bench", severity=0.3,
               damage_of=("public_infrastructure.bench",)),
            _d("public_infrastructure", "broken_railing", "Damaged railing / fence", "broken railing",
               "damaged fence", severity=0.4, damage_of=("public_infrastructure.railing",)),
            _d("public_infrastructure", "damaged_shelter", "Damaged bus shelter", "broken bus shelter",
               severity=0.4, damage_of=("public_infrastructure.bus_shelter",)),
            _d("public_infrastructure", "damaged_structure", "Visible structural damage", "broken concrete",
               "damaged wall", severity=0.5, safety="structural"),
        ),
    ),
    Domain(
        "flooding", "Flooding and waterlogging", "drainage", "Drainage / storm water",
        ("a photo of a flooded road", "a photo of a waterlogged street after rain",
         "a photo of rainwater accumulated on a road"),
        (
            _d("flooding", "flood_water", "Flood / standing water", "flood water", "flooded road",
               "waterlogged street", "water puddle", severity=0.55, safety="flood"),
            _d("flooding", "blocked_outlet", "Blocked stormwater outlet", "blocked storm drain", severity=0.5,
               damage_of=("drainage.drain",)),
        ),
        ("Water depth cannot be measured from a photograph; coverage is reported as a share of the image.",),
    ),
    Domain(
        "traffic", "Traffic and road safety", "other", "Traffic engineering",
        ("a photo of a traffic signal at a junction", "a photo of a damaged traffic sign",
         "a photo of faded road markings", "a photo of a broken safety barrier"),
        (
            _o("traffic", "signal", "Traffic signal", "traffic light", "traffic signal"),
            _o("traffic", "sign", "Traffic sign", "traffic sign", "road sign", "signboard"),
            _o("traffic", "marking", "Road marking", "road marking", "lane marking"),
            _o("traffic", "safety_barrier", "Safety barrier", "guard rail", "crash barrier"),
            _o("traffic", "reflector", "Reflector", "road reflector", "cat eye"),
            _d("traffic", "damaged_signal", "Damaged traffic signal", "broken traffic light", severity=0.6,
               safety="traffic", damage_of=("traffic.signal",)),
            _d("traffic", "damaged_sign", "Damaged sign", "bent road sign", "damaged signboard", severity=0.35,
               damage_of=("traffic.sign",)),
            _d("traffic", "faded_marking", "Faded marking", "faded road markings", severity=0.25,
               damage_of=("traffic.marking",)),
            _d("traffic", "damaged_barrier", "Damaged barrier", "damaged guard rail", severity=0.45,
               damage_of=("traffic.safety_barrier",)),
        ),
    ),
    Domain(
        "construction", "Construction and structural damage", "other", "Engineering (buildings / structures)",
        ("a photo of a cracked concrete wall", "a photo of a retaining wall with cracks",
         "a photo of exposed steel reinforcement in concrete", "a photo of construction debris on a road"),
        (
            _o("construction", "wall", "Wall", "wall", "building wall"),
            _o("construction", "retaining_wall", "Retaining wall", "retaining wall"),
            _o("construction", "concrete", "Concrete structure", "concrete structure", "concrete slab"),
            _d("construction", "structural_crack", "Structural crack", "crack in wall", "cracked concrete",
               severity=0.5, safety="structural", damage_of=("construction.wall", "construction.concrete")),
            _d("construction", "exposed_rebar", "Exposed reinforcement", "exposed rebar", "rusty steel bars",
               severity=0.6, safety="structural", damage_of=("construction.concrete",)),
            _d("construction", "broken_masonry", "Broken masonry", "broken bricks", "collapsed brick wall",
               severity=0.6, safety="structural", damage_of=("construction.wall",)),
            _d("construction", "debris", "Construction debris", "construction debris on road", "pile of rubble",
               severity=0.4),
        ),
        ("Visible damage only; structural safety needs a qualified engineer.",),
    ),
    Domain(
        "pollution", "Environmental pollution", "other", "Environment / pollution control",
        ("a photo of thick smoke from burning garbage", "a photo of an oil spill on a road",
         "a photo of polluted dirty water", "a photo of dust in the air"),
        (
            _d("pollution", "smoke", "Smoke", "smoke", "thick smoke", severity=0.5, safety="fire"),
            _d("pollution", "burning_waste", "Burning waste", "burning garbage", "fire", severity=0.7,
               safety="fire", category="garbage"),
            _d("pollution", "dust", "Dust", "dust cloud", severity=0.3, safety="pollution"),
            _d("pollution", "oil_spill", "Oil spill", "oil spill", "oil stain on road", severity=0.45,
               safety="pollution"),
            _d("pollution", "water_pollution", "Visible water pollution", "polluted water", "foam on water",
               severity=0.5, safety="pollution"),
        ),
        ("Visual evidence only; no measurement of pollutants.",),
    ),
)

# CLIP prompts for "no civic issue / nothing relevant" (the router's null hypothesis).
NO_ISSUE_PROMPTS = (
    "a photo of a clean, well-maintained street", "a photo of an indoor room", "a selfie of a person",
    "a photo of food on a plate", "a screenshot of text", "a photo of a landscape with nothing broken",
)

# Generic distractors for the per-object CLIP check ("is this crop really that object?").
CROP_DISTRACTORS = (
    "a photo of a plain road surface", "a photo of a wall", "a photo of the sky", "a photo of a car",
    "a photo of a person", "a photo of grass", "a blurry photo of nothing in particular",
)

DOMAIN_BY_KEY = {domain.key: domain for domain in DOMAINS}
OBJECTS = {obj.key: obj for domain in DOMAINS for obj in domain.objects}


def vocabulary() -> tuple[list[str], list[str]]:
    """``(prompts, keys)``: every detector phrasing with the object key it maps to (stable order)."""
    prompts, keys = [], []
    for domain in DOMAINS:
        for obj in domain.objects:
            for prompt in obj.prompts:
                prompts.append(prompt)
                keys.append(obj.key)
    return prompts, keys


def category_for(key: str) -> str:
    obj = OBJECTS.get(key)
    if obj is None:
        return "other"
    return obj.category or DOMAIN_BY_KEY[obj.domain].category


def summary() -> list[dict]:
    """JSON-friendly taxonomy for the API and the dashboard."""
    return [{
        "key": domain.key, "label": domain.label, "category": domain.category,
        "department_hint": domain.department_hint, "notes": list(domain.notes),
        "objects": [{"key": obj.key, "label": obj.label, "kind": obj.kind, "severity": obj.severity,
                     "safety": obj.safety, "category": category_for(obj.key)} for obj in domain.objects],
    } for domain in DOMAINS]
