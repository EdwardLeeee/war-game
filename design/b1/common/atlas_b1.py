"""R6 production: the B1 production renders (run.py prod_* targets) -> the building and resource-point
atlases of design/b1/atlas-buildings.md (agreed with client 2026-10-18).

python3 common/atlas_b1.py [--scale 3] [--page 2048]
  reads  build/b1/prod/<frame>_x3_{beauty,mask,shadow,ao}.png and <frame>_x3.json
  writes build/atlas_x<scale>/buildings/buildings_<E|W>.json, buildings_<c>_{color,team,shadow}_<k>.png, memory.json
         build/atlas_x<scale>/nodes/nodes.json, nodes_{color,shadow}_<k>.png, memory.json
         build/atlas_x<scale>/castle/castle_<E|W>.json and pages (art-v4), terrain/terrain.json and pages (art-v5)
         build/atlas_x<scale>/report.json   every frame's trimmed size and each building's bytes (min, max, total)

The layers are made as the units' (design/production/common/postprocess.py): colour with the ambient
occlusion baked in, trimmed at alpha > 4; the player-colour layer = colour x 1.6 under the mask, trimmed to
itself; the shadow black + alpha, at half resolution (rendered so), alpha under 20 cleared. The smoke of the
damaged buildings and of the rubble is a 2D column (smoke2d.py) at the points the render marked, drawn into
the colour layer (a static image, ceo 2026-10-18); where it covers player colour the player-colour layer
fades with it. 2x is the 3x frame scaled by 2/3.
"""
import argparse
import json
import math
import shutil
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(1, str(HERE.parents[1] / "production" / "common"))
import config      # noqa: E402
import proj        # noqa: E402
import smoke2d     # noqa: E402
from postprocess import Packer, SHADOW_FLOOR, TEAM_GAIN, TRIM   # noqa: E402

SRC = config.BUILD / "b1" / "prod"
CULTURES = ("E", "W")
PX_PER_M = 60
# BuildingType (sim/src/protocol.ts) -> (number, frame prefix); every state names its frame (atlas-buildings.md 3)
PLAYER = {"MainCity": (0, "main_city", 4), "House": (1, "house", 2), "LumberCamp": (2, "lumber_camp", 2),
          "Mine": (3, "mine", 2), "Granary": (4, "granary", 2), "Barracks": (6, "barracks", 3),
          "Range": (7, "range", 3), "MageHall": (8, "mage_hall", 3), "ArrowTower": (10, "arrow_tower", 2),
          "Stable": (11, "stable", 3), "SiegeWorks": (14, "siege_works", 3),     # art-v6: 砲坊 (D-099)
          "Market": (15, "market", 3)}      # art-v6.3: 市場 (D-101; the user approved R8-38 East A, West B 2026-10-25)
NODE_KINDS = {"Tree": 0, "GoldMine": 1, "Berries": 2, "CrystalVein": 3}


def building_table(c, turn=False):
    """buildings_<c>.json's "buildings". turn (art-v7.6, the renders of the diamond camera): their points (shoot_at_m,
    stand_m) turned to the client's projection (turn_point); the buildings themselves are square, drawn as rendered."""
    t = {}
    for name, (num, k, n) in PLAYER.items():
        t[name] = dict(type=num, footprint=[n, n], states={
            "build1": f"found_{n}x{n}_{c}", "build2": f"{k}_{c}_build2", "build3": f"{k}_{c}_build3",
            "done": f"{k}_{c}_done", "damaged": f"{k}_{c}_damaged", "rubble": f"rubble_{n}x{n}_{c}"})
    t["Farm"] = dict(type=5, footprint=[3, 3], ground=True,
                     states={"build1": f"farm_{c}_build1", "build2": f"farm_{c}_sown", "build3": f"farm_{c}_sown"},
                     crops=[f"farm_{c}_{s}" for s in ("sown", "growing", "ripe")])
    # art-v5.1: 哨所 (D-080; the user approved the drafts 2026-10-22), its own foundation and rubble (blds2.outpost)
    # art-v7 (D-119, the user 2026-11-04: R12's A): 3 x 3; the men hidden in it stand on its walk, drawn by the client
    # over the piece and under its front layer (fronts: what stands in front of a man on the walk), at stand_m (as the
    # castles' walls, D-096: metres from the anchor, x east, y south, z the walk; nearest the camera first)
    t["Outpost"] = dict(type=12, footprint=[3, 3],
                        states={s: f"outpost_{c}_{s}" for s in OUTPOST_STATES},
                        fronts={s: f"outpost_{c}_{s}_front" for s in ("done", "damaged")})
    # art-v7.12 (R27, design/r27/spec.md section 2): its eight facings, facings[f] the facing f of the sim (0 the east,
    # clockwise on the screen), when their renders are here (run.py r8o12_*); the old fields are facing 0's, so that a
    # client that has no facings yet draws it as before
    if (SRC / f"outpost_{c}_done_f0_x3.json").exists():
        fc = [dict(states={s: f"outpost_{c}_{s}_f{f}" for s in OUTPOST_STATES},
                   fronts={s: f"outpost_{c}_{s}_front_f{f}" for s in ("done", "damaged")}) for f in range(OUTPOST_FACINGS)]
        t["Outpost"] = dict(type=12, footprint=[3, 3], states=dict(fc[0]["states"]), fronts=dict(fc[0]["fronts"]), facings=fc)
    # art-v6 (D-100; core 2026-10-23: BuildingType 9 is the Keep now, the KEEP switch on in the same release, ceo): every
    # town's 3 x 3 keep, its states as the client shows them (damaged at half its hp or less; rubble once it falls, the
    # cells walk; repair: the rubble under scaffolding while the governed town counts down); the old 2 x 2 and 3 x 3
    # town towers (art-v4/v5) are gone
    # art-v6.1 (ceo 2026-10-25): the realistic art goes live while KEEP is off, when type 9 is still the big city's 2 x 2
    # town tower (3 x 3 on random maps with neighbouring spawns): art-v5.2's entry again, in the R8 look, listed before
    # the Keep, so a client that takes the first entry of type 9 gets it; with KEEP on the client takes "Keep" by name
    t["TownTower"] = dict(type=9, footprint=[2, 2], states={s: f"town_tower_{c}_{s}" for s in ("done", "damaged", "rubble")},
                          sizes={"3": dict(footprint=[3, 3], states={s: f"town_tower3_{c}_{s}" for s in ("done", "damaged", "rubble")})})
    t["Keep"] = dict(type=9, footprint=[3, 3], states={s: f"keep_{c}_{s}" for s in ("done", "damaged", "rubble", "repair")})
    # art-v6: where arrows leave (shoot_at_<k> marks of the finished look, metres from the anchor, the sim's axes as the
    # gates' shoot_at_m: x east, y south, z up): the client flies an arrow from the one nearest the target
    for name, e in t.items():
        _points(e, turn)
        for f, fe in enumerate(e.get("facings", [])):
            _points(fe, turn, facing_yaw(f))
    return dict(sorted(t.items(), key=lambda kv: kv[1]["type"]))


OUTPOST_STATES = ("build1", "build2", "build3", "done", "damaged", "rubble")
OUTPOST_FACINGS = 8


def facing_yaw(f):
    """The yaw of the outpost's facing f (run.py r27_yaw): its render's camera turned by -yaw."""
    return (360 - 45 * f) % 360


def _points(e, turn, yaw=0):
    """shoot_at_m and stand_m of entry `e` (a building's, or one of the outpost's facings) from the marks of its done
    look. A facing's render turned the camera by -yaw and left the model as it was (run.py r8o12_*), so its marks are
    turned +yaw first: where the diamond camera sees them on the picture (R27 compose.cam checks the sign)."""
    m = _marks(e["states"].get("done", ""))
    t = math.radians(yaw)

    def pt(x, y, z):
        if yaw:
            x, y = x * math.cos(t) - y * math.sin(t), x * math.sin(t) + y * math.cos(t)
        return [*turn_point(x, -y), round(z, 2)] if turn else [round(x, 2), round(-y, 2), round(z, 2)]
    shots = [m[n] for n in sorted(m) if n.startswith("shoot_at_")]
    if shots:
        e["shoot_at_m"] = [pt(x, y, z) for x, y, z in shots]
    stands = [m[n] for n in sorted(m, key=lambda n: int(n.split("_")[-1]) if n.split("_")[-1].isdigit() else 0)
              if n.startswith("stand_at_") and n.split("_")[-1].isdigit()]
    if stands and "fronts" in e:              # (the client's name, as the castles': stand_m)
        e["stand_m"] = [pt(x, y, z) for x, y, z in stands]
        if yaw:                               # nearest the camera first, as facing 0's (the marks' order) is: the first
            e["stand_m"].sort(key=lambda p: -(p[0] + p[1]))   # n stand where they are seen (client x + y: down the screen)


def building_frames(b):
    """Every frame one building's entry names (its states, crops, and the states of its other sizes)."""
    out = list(b["states"].values()) + b.get("crops", []) + list(b.get("fronts", {}).values())
    for v in b.get("sizes", {}).values():
        out += list(v["states"].values())
    for v in b.get("facings", []):
        out += list(v["states"].values()) + list(v.get("fronts", {}).values())
    return out


# ---------------------------------------------------------------- the castles (art-v4, D-089)

import castle as CASTLE     # noqa: E402  (common/castle.py: the cells, the pieces on them)
TILES = ("square", "street", "garden")


def _marks(name):
    """The points a piece's render marked (blender/castle.py: stand_at, shoot_at_<k>), metres from its anchor, in the
    render's axes (y away from the camera); {} when the render is not here (castle_table outside a pack)."""
    p = SRC / f"{name}_x3.json"
    return json.loads(p.read_text()).get("marks", {}) if p.exists() else {}


def turn_point(x, y):
    """art-v7.6 (common/castle.DIAMOND_TURN): a point of a diamond render, in the sim's axes as the render's camera sees
    them (x east, y south, metres from the anchor), as the client's projection must have it to land on the same spot of
    the picture. The render puts east up and to the right on the screen and south down and to the right; the client
    east down and to the right, south down and to the left: the render's (x, y) is the client's (y, -x)."""
    return round(y, 2) + 0.0, round(-x, 2) + 0.0


def _turn_cell(dx, dy, foot):
    """The cell (from the footprint's north-west one) of a diamond render's footprint `foot` (w, h) that the client
    has where the render has (dx, dy), the footprint turned with turn_point: (dy, w - 1 - dx). A cell outside the
    footprint whose transpose is in it is read transposed: castle.sw_gate_y on the diamond camera is sw_gate_x turned,
    and its marks carry sw_gate_x's cells ((3, 0) for the south pier of a 1 x 4)."""
    w, h = foot
    if not (dx < w and dy < h) and dy < w and dx < h:
        dx, dy = dy, dx
    assert 0 <= dx < w and 0 <= dy < h, (dx, dy, foot)
    return dy, w - 1 - dx


def castle_table(c, turn=False):
    """castle_<c>.json's "pieces", "decor" and "layouts": every piece's frame in each look and the cells it stands
    on in each layout (CASTLE.placements); art-v6 ("war-game castle 2"): each layout's ground and decorative pieces
    (CASTLE.ground, CASTLE.decor) instead of the floor tiles. D-096: the gates' closed, damaged and
    broken looks; `intact_front` on the pieces with something in front of a unit standing on them; on the plain walls
    `walk_m` (the walk's height) and `stand_in_m` (where a unit stands, from the cell's middle toward the town); on the
    corners and the gates `stand_m` ({"dx,dy": [x, y, z]}: the cell from the footprint's north-west one, the spot on
    it); on the gates `shoot_at_m` (where the gate tower's arrows leave). Spots: x east, y south, z up, metres from the
    piece's anchor.
    turn (art-v7.6, the renders of the diamond camera): each piece's frames are those of the piece rendered a quarter
    turn from it (CASTLE.DIAMOND_TURN: a north wall drawn with castle_sw_e_*, an x gate with the y gate's), its points
    turned to the client's projection (turn_point, _turn_cell); the decorative pieces likewise (decor_frames)."""
    pieces = {}
    used = {p["piece"] for L in (f() for f in CASTLE.LAYOUTS + CASTLE.D089) for p in CASTLE.placements(L)}
    for k, f in CASTLE.PIECE_FOOT.items():
        if k not in used:
            continue
        r = CASTLE.DIAMOND_TURN.get(k, k) if turn else k          # the piece whose renders draw it
        looks = ("intact", "ruin") + (CASTLE.GATE_STATES if k in CASTLE.GATE_PIECES else ())
        e = dict(footprint=list(f), frames={s: f"castle_{r}_{c}_{s}" for s in looks})
        if r in (CASTLE.DIAMOND_FRONTS if turn else CASTLE.FRONTS):   # intact_front for every look of a held town,
            e["frames"]["intact_front"] = f"castle_{r}_{c}_intact_front"   # ruin_front for the ruins
            e["frames"]["ruin_front"] = f"castle_{r}_{c}_ruin_front"
        m = _marks(f"castle_{r}_{c}_intact")
        if "stand_at" in m:
            x, y, z = m["stand_at"]
            ix, iy = CASTLE.INWARD[r.split("_")[1]]
            e["walk_m"] = round(z, 2)
            e["stand_in_m"] = round(x * ix - y * iy, 2)          # the render's y is the sim's -y
        shots = [m[n] for n in sorted(m) if n.startswith("shoot_at_")]
        if shots and turn:
            e["shoot_at_m"] = [[*turn_point(x, -y), round(z, 2)] for x, y, z in shots]
        elif shots:
            e["shoot_at_m"] = [[round(x, 2), round(-y, 2), round(z, 2)] for x, y, z in shots]
        cells = {n[len("stand_at_"):].replace("_", ","): v for n, v in m.items() if n.startswith("stand_at_")}
        if cells and turn:
            foot = CASTLE.PIECE_FOOT[r]
            at = {}
            for k2, (x, y, z) in cells.items():
                cx, cy = _turn_cell(*map(int, k2.split(",")), foot)
                at[f"{cx},{cy}"] = [*turn_point(x, -y), round(z, 2)]
            e["stand_m"] = dict(sorted(at.items()))
            e["walk_m"] = round(max(z for _, _, z in cells.values()), 2)
        elif cells:                              # the corners and the gates' piers: a spot on each cell units stand on
            e["stand_m"] = {k2: [round(x, 2), round(-y, 2), round(z, 2)] for k2, (x, y, z) in sorted(cells.items())}
            e["walk_m"] = round(max(z for _, _, z in cells.values()), 2)
        pieces[k] = e
    # art-v6 (R8-36 B, agreed with war-game-client 2026-10-23): no floor tiles; the ground inside the walls drawn by the
    # ground shader from each layout's `ground` (lane, trampled), and the decorative pieces of `decor` (castle.py)
    decor = decor_frames(c, turn)
    # art-v6.1 (ceo 2026-10-25): D-089's castles again under their old names (art-v5.2's pieces and cells, for KEEP off;
    # their ground from CASTLE.d089_ground, no decor), D-100's as "<name>_d100" (KEEP on)
    layouts = {}
    walls = lambda L: [dict(piece=p["piece"], anchor=p["anchor"], front=p["front"], cells=p["cells"]) for p in CASTLE.placements(L)]
    for L in (f() for f in CASTLE.D089):
        layouts[L["name"]] = dict(walls=walls(L), ground=CASTLE.d089_ground(L), decor=[])
    for L in (f() for f in CASTLE.LAYOUTS):
        layouts[f"{L['name']}_d100"] = dict(walls=walls(L), ground=CASTLE.ground(L), decor=CASTLE.decor(L))
    return pieces, decor, layouts


def decor_frames(c, turn=False):
    """Each decorative piece's frame. turn (art-v7.6, the diamond renders): the render whose long side lies along the
    piece's own cells in the client's projection: the other hut (CASTLE.DECOR_TURN), the turned render
    (CASTLE.DECOR_TURNED: decor_<k>_<c>_turned); the well as it is."""
    if not turn:
        return {k: f"decor_{k}_{c}" for k in CASTLE.DECOR_SIZE}
    return {k: f"decor_{k}_{c}_turned" if k in CASTLE.DECOR_TURNED else f"decor_{CASTLE.DECOR_TURN.get(k, k)}_{c}"
            for k in CASTLE.DECOR_SIZE}


def decor_ruin(c, turn=False):
    """art-v6.3 (the user approved R8-39 2026-10-25): each decorative piece burnt, drawn instead of it in a sacked town."""
    return {k: f"{n}_ruin" for k, n in decor_frames(c, turn).items()}


def castle_frames(c, turn=False):
    pieces, decor, _ = castle_table(c, turn)
    return sorted([n for p in pieces.values() for n in p["frames"].values()] + list(decor.values())
                  + list(decor_ruin(c, turn).values()))


# ---------------------------------------------------------------- the terrain (art-v5, R6-51, war-game-core #245)

import terrain_rules as TR  # noqa: E402  (common/terrain_rules.py: which frame on which cell)
TILE_PX = (120, 60)         # a water tile at 3x: one cell across (2 m x 60 px/m) and one deep (2 m x 30 px/m)
TILE_PX_D = (170, 85)       # on the diamond camera (D-118) a cell is a rhombus: 2 m x 2 cos 45 x 60 px across, half as deep
TILE_VIEW = {"view": "oblique"}     # the terrain atlas's camera, set before it is packed
DECK_TOP_M = 0.44           # the bridge's planks stand this high over the ground (terrain.tbridge_deck)


def terrain_table():
    """terrain.json's "rules": what each Terrain value draws (the code is TR.pieces; atlas-buildings.md 12)."""
    return dict(
        values=TR.VALUES, wet=list(TR.WET), ground_order=list(TR.GROUND_ORDER),
        variant="(x * 31 + y * 17 + ((x ^ y) & 7)) % n",
        rock=dict(value=1, frames=[f"terrain_rock_v{v}" for v in range(TR.ROCK_VARIANTS)], anchor="centre", front="y + 1"),
        water=dict(values=list(TR.WET), frames={str(m): f"terrain_water_m{m}" for m in range(1, 16)}, anchor="corner",
                   mask="bit 0 cell (X-1, Y-1), bit 1 (X, Y-1), bit 2 (X-1, Y), bit 3 (X, Y): wet; off the map: the nearest cell",
                   tile_px_3x=list(TILE_PX_D if TILE_VIEW["view"] == "diamond" else TILE_PX),
                   **({"tile_shape": "rhombus"} if TILE_VIEW["view"] == "diamond" else {}), layer="water"),
        ford=dict(value=4, frames=[f"terrain_ford_v{v}" for v in range(TR.FORDS)], anchor="centre", layer="ford"),
        bridge={"5": dict(deck="terrain_bridge_deck_ns", rail="terrain_bridge_rail_y",
                          rails="west edge (x, y + 0.5) where cell (x-1, y) is not 5; east edge (x + 1, y + 0.5) where (x+1, y) is not 5",
                          front="y + 1"),
                "6": dict(deck="terrain_bridge_deck_ew", rail="terrain_bridge_rail_x",
                          rails="north edge (x + 0.5, y) front y + 0.01 where cell (x, y-1) is not 6; south edge (x + 0.5, y + 1) front y + 1 where (x, y+1) is not 6"),
                "layer": "deck", "deck_top_m": DECK_TOP_M},
        cliff=dict(value=7, posts=[f"terrain_cliff_post_v{v}" for v in range(TR.CLIFF_POSTS)], post_front="y + 1",
                   post_when="the cell's links (the cliff neighbours on its four sides, and on a corner only where neither "
                             "side cell between is cliff) are not exactly two opposite ones",
                   arm_variant="variant(x, y, 3) of the cell (x, y) the arm starts from",
                   arms={"E": dict(frames=[f"terrain_cliff_arm_E_v{v}" for v in range(TR.CLIFF_ARMS)], when="(x+1, y) is 7",
                                   anchor="(x + 1, y + 0.5)", front="y + 0.99"),
                         "S": dict(frames=[f"terrain_cliff_arm_S_v{v}" for v in range(TR.CLIFF_ARMS)], when="(x, y+1) is 7",
                                   anchor="(x + 0.5, y + 1)", front="y + 1.99"),
                         "SE": dict(frames=[f"terrain_cliff_arm_SE_v{v}" for v in range(TR.CLIFF_ARMS)],
                                    when="(x+1, y+1) is 7, (x+1, y) and (x, y+1) are not", anchor="(x + 1, y + 1)", front="y + 1.99"),
                         "SW": dict(frames=[f"terrain_cliff_arm_SW_v{v}" for v in range(TR.CLIFF_ARMS)],
                                    when="(x-1, y+1) is 7, (x-1, y) and (x, y+1) are not", anchor="(x, y + 1)", front="y + 1.99")}))


_TURN_ARM = {"E": "S", "S": "E", "SE": "SW", "SW": "SE"}
_TURN_BIT = {1: 2, 2: 8, 8: 4, 4: 1}       # the corner tile's cells: NW 1 -> NE 2 -> SE 8 -> SW 4 -> NW


def diamond_turn(name):
    """art-v7.3 (item 7, the composites design/r11/common/boards_v7cliff.py): the diamond terrain pieces were rendered a
    quarter turn from the client's projection (client/src/camera/projection.ts: the map's (n, n) corner at the bottom;
    the render's camera has its (0, n) there, as edge-format.md's corners), so the arms, the water's corner tiles and the
    bridges came out on the wrong axes: an S arm drawn where an E one goes, banks in teeth, bridges along the river.
    The frame the client asks for is made from the piece rendered for the turned direction (posts, rocks and fords look
    the same either way)."""
    if name.startswith("terrain_cliff_arm_"):
        d, v = name[len("terrain_cliff_arm_"):].rsplit("_", 1)
        return f"terrain_cliff_arm_{_TURN_ARM[d]}_{v}"
    if name.startswith("terrain_water_m"):
        m = int(name[len("terrain_water_m"):])
        return f"terrain_water_m{sum(_TURN_BIT[b] for b in (1, 2, 4, 8) if m & b)}"
    swap = {"terrain_bridge_deck_ns": "terrain_bridge_deck_ew", "terrain_bridge_deck_ew": "terrain_bridge_deck_ns",
            "terrain_bridge_rail_x": "terrain_bridge_rail_y", "terrain_bridge_rail_y": "terrain_bridge_rail_x"}
    return swap.get(name, name)


def terrain_prep(name, col, sh, anchor, s_anchor):
    """The water tiles cut to exactly their cell-sized square round the corner (shifted by the anchor's fraction of
    a pixel first, premultiplied, so neighbours meet edge to edge with no half-transparent seam; the render reaches
    a little past the square); the bridge decks with their own shadow drawn under them (the deck is on the ground
    layer, under the shadow layer); the other ground pieces without a shadow."""
    ax, ay = anchor
    if name.startswith("terrain_water_"):
        fx, fy = ax - math.floor(ax), ay - math.floor(ay)
        diamond = TILE_VIEW["view"] == "diamond"
        w, h = TILE_PX_D if diamond else TILE_PX
        x0, y0 = math.floor(ax) - w // 2, math.floor(ay) - h // 2
        pm = col.convert("RGBa").transform(col.size, Image.AFFINE, (1, 0, fx, 0, 1, fy), resample=Image.BICUBIC)
        tile = pm.convert("RGBA").crop((x0, y0, x0 + w, y0 + h))
        if diamond:
            # cut to the cell's rhombus round the corner (the 2:1 box of the square camera tiled wrong: R11-v7 PR2 r1)
            import numpy as np
            yy, xx = np.mgrid[0:h, 0:w].astype(np.float32) + 0.5
            d = np.abs(xx - w / 2) / (w / 2) + np.abs(yy - h / 2) / (h / 2)
            m = np.clip((1.0 - d) * (w / 2) + 0.5, 0, 1)
            a = np.asarray(tile.getchannel("A"), np.float32) * m
            tile.putalpha(Image.fromarray(a.astype(np.uint8), "L"))
        return tile, (w / 2, h / 2), False, False
    if name.startswith("terrain_bridge_deck_"):
        sax, say = s_anchor
        a = sh.getchannel("A").resize((sh.width * 2, sh.height * 2), Image.BILINEAR)
        ox, oy = int(round(ax - sax * 2)), int(round(ay - say * 2))     # the shadow's corner in the colour's pixels
        x0, y0 = min(0, ox), min(0, oy)
        x1, y1 = max(col.width, ox + a.width), max(col.height, oy + a.height)
        big = Image.new("RGBA", (x1 - x0, y1 - y0), (0, 0, 0, 0))
        big.paste(Image.merge("RGBA", (Image.new("L", a.size, 0),) * 3 + (a,)), (ox - x0, oy - y0))
        big.alpha_composite(col, (-x0, -y0))
        return big, (ax - x0, ay - y0), False, True
    if name.startswith("terrain_ford_"):
        return col, anchor, False, True
    return col, anchor, True, True


def node_table(crystal=True):
    """nodes.json's "nodes". crystal=False (art-v7.8 on, D-135/D-137: the sim has no crystal veins): without the
    CrystalVein entry and its frames (the renders stay; run.py's targets still name them)."""
    t = {
        "Tree": dict(kind=0, footprint=[1, 1], variants={c: [f"tree_{c}_v{v}" for v in range(3)] for c in CULTURES},
                     depleted={c: f"tree_{c}_stump" for c in CULTURES}),
        "GoldMine": dict(kind=1, footprint=[1, 1], variants=["gold_v0", "gold_v1"], stages=["full", "mined", "depleted"]),
        "Berries": dict(kind=2, footprint=[1, 1], variants=["berry_v0", "berry_v1"], stages=["full", "depleted"]),
        "CrystalVein": dict(kind=3, footprint=[1, 1], variants=["crystal_v0", "crystal_v1"], stages=["full", "depleted"]),
    }
    if not crystal:
        del t["CrystalVein"]
    return t


def node_frames(crystal=True):
    t = node_table(crystal)
    out = [n for c in CULTURES for n in t["Tree"]["variants"][c] + [t["Tree"]["depleted"][c]]]
    for k in [k for k in ("GoldMine", "Berries", "CrystalVein") if k in t]:
        out += [f"{v}_{s}" for v in t[k]["variants"] for s in t[k]["stages"]]
    return out


def _bbox(alpha, thr=TRIM):
    return alpha.point(lambda v: 255 if v > thr else 0).getbbox()


def _scaled(img, f):
    if f == 1:
        return img
    return img.resize((max(1, round(img.width * f)), max(1, round(img.height * f))), Image.LANCZOS)


def layers(name):
    """(colour, team, shadow, anchor, shadow anchor) at 3x for one rendered piece, smoke drawn in."""
    meta = json.loads((SRC / f"{name}_x3.json").read_text())
    if meta["px_per_m"] != PX_PER_M:
        raise SystemExit(f"{name}: px_per_m {meta['px_per_m']}")
    b = Image.open(SRC / f"{name}_x3_beauty.png").convert("RGBA")
    c = np.asarray(b, np.float32).copy()
    ao_p = SRC / f"{name}_x3_ao.png"
    if ao_p.exists():
        ao = np.asarray(Image.open(ao_p).convert("L"), np.float32) / 255.0
        c[..., :3] *= (0.7 + 0.3 * ao)[..., None]
    m = np.asarray(Image.open(SRC / f"{name}_x3_mask.png").convert("RGBA"), np.float32)
    w = (m[..., 0] / 255.0) * (m[..., 3] / 255.0) * (c[..., 3] / 255.0)
    ax, ay = meta["anchor"]
    proj.use_camera(meta.get("camera"))           # the smoke columns stand where this render's camera saw them
    colour = Image.fromarray(np.clip(c, 0, 255).astype(np.uint8), "RGBA")
    weight = Image.fromarray((w * 255).astype(np.uint8), "L")
    smokes = []
    for k, sm in enumerate(meta.get("smoke", [])):
        img, (sx, sy) = smoke2d.column(PX_PER_M, h=sm["h"], r0=sm["r0"], r1=sm["r1"], dark=sm["dark"], alpha=sm["alpha"],
                                       drift=tuple(sm["drift"]), seed=k)   # the seed of the approved boards
        px, py = proj.to_px(sm["pos"], (ax, ay), PX_PER_M)
        smokes.append((img, int(round(px - sx)), int(round(py - sy))))
    if smokes:
        # grow the canvas to hold the columns, then draw them over the building
        x0 = min([0] + [x for _, x, _ in smokes])
        y0 = min([0] + [y for _, _, y in smokes])
        x1 = max([colour.width] + [x + im.width for im, x, _ in smokes])
        y1 = max([colour.height] + [y + im.height for im, _, y in smokes])
        big = Image.new("RGBA", (x1 - x0, y1 - y0), (0, 0, 0, 0))
        big.paste(colour, (-x0, -y0))
        bw = Image.new("L", big.size, 0)
        bw.paste(weight, (-x0, -y0))
        cover = Image.new("RGBA", big.size, (0, 0, 0, 0))
        for im, x, y in smokes:
            big.alpha_composite(im, (x - x0, y - y0))
            cover.alpha_composite(im, (x - x0, y - y0))
        cov = np.asarray(cover, np.float32)[..., 3] / 255.0
        weight = Image.fromarray((np.asarray(bw, np.float32) * (1 - cov)).astype(np.uint8), "L")
        colour, ax, ay = big, ax - x0, ay - y0
    ca = np.asarray(colour, np.float32)
    team = np.zeros_like(ca)
    team[..., :3] = np.clip(ca[..., :3] * TEAM_GAIN, 0, 255)
    team[..., 3] = np.asarray(weight, np.float32)
    team = Image.fromarray(team.astype(np.uint8), "RGBA")
    s_p = SRC / f"{name}_x3_shadow.png"
    # (a building's front layer, art-v7.12's facings' too, outpost_<c>_<look>_front_f<f>: the piece under it has the shadow)
    if s_p.exists() and not (name.endswith("_front") or name.rsplit("_f", 1)[0].endswith("_front")):
        a = Image.open(s_p).convert("RGBA").getchannel("A")
        # softened a little before the floor: the half-size, few-sample pass cut at the floor read as scattered dots
        # (art-v7 PR2 review 2); the light is a big soft sky anyway
        a = a.filter(ImageFilter.GaussianBlur(1.4))
        a = a.point(lambda v: v if v >= SHADOW_FLOOR else 0)
    else:                                         # a wall's front layer (D-096): the wall's own render has the shadow
        a = Image.new("L", (1, 1), 0)
    shadow = Image.merge("LA", (Image.new("L", a.size, 0), a))
    return colour, team, shadow, (ax, ay), tuple(meta["shadow_anchor"])


def _anchor(ax, ay, bb, f):
    return dict(ax=round((ax - bb[0]) * f, 2), ay=round((ay - bb[1]) * f, 2))


def pack(frames, prefix, out, page, f, with_team=True, prep=None, source=None):
    """frames: list of names -> pages <prefix>_<layer>_<k>.png; returns (tables, pages, px, per-frame px).
    prep(name, colour, shadow, anchor, shadow anchor) -> (colour, anchor, keep the shadow, trim): a frame's own cut
    (the terrain's water tiles, the bridge decks). source(name): the rendered piece a frame is made from (default its
    own name; the diamond terrain's quarter turn, diamond_turn)."""
    todo = {"color": [], "team": [], "shadow": []} if with_team else {"color": [], "shadow": []}
    per = {}
    for name in frames:
        col, team, sh, (ax, ay), (sax, say) = layers(source(name) if source else name)
        keep_shadow, trim = True, True
        if prep:
            col, (ax, ay), keep_shadow, trim = prep(name, col, sh, (ax, ay), (sax, say))
        bb = _bbox(col.getchannel("A")) if trim else (0, 0, col.width, col.height)
        if bb is None:                           # nothing in it (a wall's front layer with nothing in front)
            continue
        im = _scaled(col.crop(bb), f)
        todo["color"].append((name, im, _anchor(ax, ay, bb, f)))
        per[name] = {"color": im.width * im.height}
        if with_team:
            tbb = _bbox(team.getchannel("A"))
            if tbb:
                ti = _scaled(team.crop(tbb), f)
                todo["team"].append((name, ti, _anchor(ax, ay, tbb, f)))
                per[name]["team"] = ti.width * ti.height
        sbb = _bbox(sh.getchannel("A")) if keep_shadow else None
        if sbb:
            si = _scaled(sh.crop(sbb), f)
            todo["shadow"].append((name, si, dict(_anchor(sax, say, sbb, f), half_res=True)))
            per[name]["shadow"] = si.width * si.height
    tables, pages, px = {}, {}, {}
    for layer, items in todo.items():
        packer, table = Packer(page), {}
        for name, im, anc in sorted(items, key=lambda t: (-t[1].height, -t[1].width, t[0])):
            k, x, y = packer.add(im)
            table[name] = dict(page=k, x=x, y=y, w=im.width, h=im.height, **anc)
        files, area = [], 0
        for k, content in enumerate(packer.pages):
            if not content:
                continue
            h = min(page, (packer.used_height(k) + 3) // 4 * 4)
            mode = "LA" if layer == "shadow" else "RGBA"
            pg = Image.new(mode, (page, h), (0, 0) if mode == "LA" else (0, 0, 0, 0))
            for x, y, im in content:
                pg.paste(im, (x, y))
            p = out / f"{prefix}_{layer}_{k}.png"
            pg.save(p, optimize=True)
            files.append(p.name)
            area += pg.width * pg.height
        tables[layer], pages[layer], px[layer] = dict(sorted(table.items())), files, area
    return tables, pages, px, per


def memory(px, tables):
    mem = {f"{k}_bytes": v * 4 for k, v in px.items()}
    mem["total_rgba8_bytes"] = sum(px.values()) * 4
    mem["total_astc_4x4_bytes"] = sum(px.values())
    mem["frames_px"] = {k: sum(v["w"] * v["h"] for v in t.values()) for k, t in tables.items()}
    return mem


def view_of(frames):
    """The camera every frame was rendered with, for the manifests' "view": "oblique" (方形斜看, D-088) or "diamond"
    (菱形斜看; D-118, art-v7 on: written out, the client switches on it; the art-v2 manifests had no "view").
    Frames from two cameras are an error."""
    views = set()
    for n in frames:
        cam = json.loads((SRC / f"{n}_x3.json").read_text()).get("camera") or proj.DIAMOND
        f = n.rsplit("_f", 1)
        if n.startswith("outpost_") and len(f) == 2 and f[1].isdigit():   # art-v7.12: a facing, the diamond turned
            if cam != dict(proj.DIAMOND, az=proj.DIAMOND["az"] - facing_yaw(int(f[1]))):
                raise SystemExit(f"{n}: camera {cam} is not its facing's")
            views.add("diamond")
        elif cam == proj.OBLIQUE:
            views.add("oblique")
        elif cam == proj.DIAMOND:
            views.add("diamond")
        else:
            raise SystemExit(f"{n}: camera {cam} is neither the diamond nor the oblique one")
    if len(views) != 1:
        raise SystemExit(f"frames from two cameras: {views}")
    return views.pop()


def run(scale=3.0, page=2048):
    f = scale / 3.0
    root = config.BUILD / f"atlas_x{scale:g}"
    shutil.rmtree(root, ignore_errors=True)
    report = {"scale": scale, "buildings": {}, "frames": {}}
    bdir = root / "buildings"
    bdir.mkdir(parents=True)
    mem_all = {}
    for c in CULTURES:
        table = building_table(c)
        frames = sorted({n for b in table.values() for n in building_frames(b)})
        missing = [n for n in frames if not (SRC / f"{n}_x3.json").exists()]
        if missing:
            raise SystemExit(f"missing renders: {missing}")
        view = view_of(frames)
        if view == "diamond":                    # art-v7.6: the points turned to the client's projection
            table = building_table(c, turn=True)
        tables, pages, px, per = pack(frames, f"buildings_{c}", bdir, page, f)
        man = {"format": "war-game buildings 1", "culture": c, "scale": scale, "px_per_m": PX_PER_M * f, "cell_m": 2,
               **({"view": view} if view else {}),
               "team_gain": TEAM_GAIN, "pages": pages, "buildings": table,
               "frames": tables["color"], "team": tables["team"], "shadows": tables["shadow"]}
        (bdir / f"buildings_{c}.json").write_text(json.dumps(man, separators=(",", ":")))
        mem_all[c] = memory(px, tables)
        report["frames"].update(per)
        # each building's own frames (the shared foundation and rubble counted once, under "shared")
        shared = {n for n in frames if n.startswith(("found_", "rubble_"))}
        for bname, b in table.items():
            own = sorted({n for n in building_frames(b) if n not in shared})
            report["buildings"][f"{bname}_{c}"] = sum(sum(per[n].values()) for n in own)
        report["buildings"][f"shared_{c}"] = sum(sum(per[n].values()) for n in shared)
    (bdir / "memory.json").write_text(json.dumps(dict(
        {f"buildings_{c}": m for c, m in mem_all.items()},
        total_rgba8_bytes=sum(m["total_rgba8_bytes"] for m in mem_all.values()),
        total_astc_4x4_bytes=sum(m["total_astc_4x4_bytes"] for m in mem_all.values())), indent=1))
    # the castles: one set of pages per culture, the floor tiles with them (no player colour on the tiles)
    cdir = root / "castle"
    cdir.mkdir()
    mem_c = {}
    for c in CULTURES:
        frames = castle_frames(c)
        missing = [n for n in frames if not (SRC / f"{n}_x3.json").exists()]
        if missing:
            raise SystemExit(f"missing renders: {missing}")
        view = view_of(frames)
        turn = view == "diamond"                 # art-v7.6: each piece drawn with the render a quarter turn from it
        if turn:
            frames = castle_frames(c, turn=True)
            missing = [n for n in frames if not (SRC / f"{n}_x3.json").exists()]
            if missing:
                raise SystemExit(f"missing renders: {missing}")
        tables, pages, px, per = pack(frames, f"castle_{c}", cdir, page, f)
        pieces, decor, layouts = castle_table(c, turn)
        for pc in pieces.values():               # a front layer with nothing in it (pack skips it) is not listed
            pc["frames"] = {k: v for k, v in pc["frames"].items() if v in tables["color"]}
        man = {"format": "war-game castle 2", "culture": c, "scale": scale, "px_per_m": PX_PER_M * f, "cell_m": 2,
               **({"view": view} if view else {}), "team_gain": TEAM_GAIN, "pages": pages,
               "pieces": pieces, "decor": decor, "decor_ruin": decor_ruin(c, turn), "layouts": layouts,
               "frames": tables["color"], "team": tables["team"], "shadows": tables["shadow"]}
        (cdir / f"castle_{c}.json").write_text(json.dumps(man, separators=(",", ":")))
        mem_c[c] = memory(px, tables)
        report["frames"].update(per)
    (cdir / "memory.json").write_text(json.dumps(dict(
        {f"castle_{c}": m for c, m in mem_c.items()},
        total_rgba8_bytes=sum(m["total_rgba8_bytes"] for m in mem_c.values()),
        total_astc_4x4_bytes=sum(m["total_astc_4x4_bytes"] for m in mem_c.values())), indent=1))
    # the terrain: one set of pages for both cultures, no player colour
    tdir = root / "terrain"
    tdir.mkdir()
    tf = TR.frames()
    missing = [n for n in tf if not (SRC / f"{n}_x3.json").exists()]
    if missing:
        raise SystemExit(f"missing renders: {missing}")
    view = view_of(tf)
    TILE_VIEW["view"] = view
    tables, pages, px, per = pack(tf, "terrain", tdir, page, f, with_team=False, prep=terrain_prep,
                                  source=diamond_turn if view == "diamond" else None)
    man = {"format": "war-game terrain 1", "scale": scale, "px_per_m": PX_PER_M * f, "cell_m": 2,
           **({"view": view} if view else {}), "pages": pages, "rules": terrain_table(),
           "frames": tables["color"], "shadows": tables["shadow"]}
    (tdir / "terrain.json").write_text(json.dumps(man, separators=(",", ":")))
    mem_t = memory(px, tables)
    (tdir / "memory.json").write_text(json.dumps(mem_t, indent=1))
    report["frames"].update(per)
    ndir = root / "nodes"
    ndir.mkdir()
    nf = node_frames(crystal=False)        # art-v7.8 (D-135/D-137): no crystal veins in the game
    view = view_of(nf)
    tables, pages, px, per = pack(nf, "nodes", ndir, page, f, with_team=False)
    man = {"format": "war-game nodes 1", "scale": scale, "px_per_m": PX_PER_M * f, "cell_m": 2,
           **({"view": view} if view else {}), "pages": pages,
           "nodes": node_table(crystal=False), "frames": tables["color"], "shadows": tables["shadow"]}
    (ndir / "nodes.json").write_text(json.dumps(man, separators=(",", ":")))
    mem_n = memory(px, tables)
    (ndir / "memory.json").write_text(json.dumps(mem_n, indent=1))
    report["frames"].update(per)
    report["pages"] = {**{f"buildings_{c}": mem_all[c]["total_rgba8_bytes"] for c in CULTURES},
                       **{f"castle_{c}": mem_c[c]["total_rgba8_bytes"] for c in CULTURES},
                       "nodes": mem_n["total_rgba8_bytes"], "terrain": mem_t["total_rgba8_bytes"]}
    (root / "report.json").write_text(json.dumps(report, indent=1))
    b = {k: v for k, v in report["buildings"].items() if not k.startswith("shared")}
    lo, hi = min(b, key=b.get), max(b, key=b.get)
    print(f"x{scale:g}: buildings {sum(m['total_rgba8_bytes'] for m in mem_all.values()) / 2 ** 20:.1f} MB RGBA8 "
          f"(E {mem_all['E']['total_rgba8_bytes'] / 2 ** 20:.1f}, W {mem_all['W']['total_rgba8_bytes'] / 2 ** 20:.1f}), "
          f"nodes {mem_n['total_rgba8_bytes'] / 2 ** 20:.1f} MB, terrain {mem_t['total_rgba8_bytes'] / 2 ** 20:.1f} MB; one building's frames: {lo} {b[lo] * 4 / 2 ** 20:.2f} MB "
          f"to {hi} {b[hi] * 4 / 2 ** 20:.2f} MB")
    return report


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--scale", type=float, default=3.0)
    ap.add_argument("--page", type=int, default=2048)
    a = ap.parse_args()
    run(a.scale, a.page)
