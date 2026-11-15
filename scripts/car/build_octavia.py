"""
Builds the game version of the Skoda Octavia RS from the untouched source model.

Run by `node scripts/build-car.mjs` (do not run by hand):
    blender -b -P scripts/car/build_octavia.py -- <source.glb> <out dir>

The source (car-source/skoda-octavia-rs-2014.original.glb) is a Sketchfab export: 164 meshes named after their
MATERIAL ("body05", "gum12", "chrome28" ...), 1,017,801 triangles, millimetres, Z-up under a rotated root, nose
towards -Y, about 1.46x life size, no textures. Nothing is named by function, so every part below was identified by
where it is and what shape it has (renders of each mesh on its own; the `why` column records the evidence).

What this script does
  1. flattens the hierarchy, scales the car to its real length (4.69 m), turns it nose-forward for the game
     (glTF: -Z forward, +Y up, left = -X), puts the tyres on the ground and the origin under the centre;
  2. gives every source mesh a part (hood, door_fl, headlight_l ...) and a material named by function;
  3. finds the four wheels from the tyres, rebuilds each tyre as a clean lathe, sorts every wheel mesh into
     "spins with the wheel" or "stays with the brake", and hangs both under a pivot at the hub centre;
  4. cuts a sunroof panel out of the roof, adds the front splitter and the two number plates (none are in the model);
  5. lowers the body over the wheels until the arches sit on the tyres, as on the real car;
  6. writes three levels of detail (about 95k / 20k / 4.5k triangles) plus two convex collider hulls;
  7. writes a report (triangles before/after per part, what each mesh was taken to be).
"""
import bpy, bmesh, sys, json, math, os
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = argv[0], argv[1]
REAL_LENGTH = 4.69            # m, bumper to bumper (owner's figure)
WELD = 2e-5                   # m; the export splits vertices at every normal seam
CARBON_UV_SPAN = 5.12         # m covered by UV 0..1 on the carbon parts (longer than the car; the game sets the repeat)
SUNROOF_TILT = math.radians(4.0)   # the photo shows the panel tilted open
TUCK = 0.012                  # m the arch edge overlaps the top of the tyre once lowered

# ----------------------------------------------------------------------------------------------------------------
# Every non-wheel source mesh: part, material, triangle targets for (LOD0, LOD1, LOD2), flags, how it was identified.
# Flags: LR = both sides are in one mesh, split at x = 0 into <part>_l / <part>_r.
#        DOOR = split by side into door_f* / door_r* ; HANDLE = like DOOR, front/rear by position.
# A target of 0 leaves the mesh out of that level.
# ----------------------------------------------------------------------------------------------------------------
T = {
    # ---- painted panels
    'body00': ('door_f', 'paint', (2500, 650, 150), 'LR', 'two mirrored panels between the front arch and the B pillar, below the front side glass'),
    'body02': ('door_r', 'paint', (2500, 650, 150), 'LR', 'two panels between the B pillar and the rear arch'),
    'body03': ('door', 'paint', (320, 0, 0), 'HANDLE', 'four small grips on the door skins at belt height'),
    'body04': ('mirror', 'gloss_black', (560, 160, 40), 'LR', 'shells on stalks outboard of the A pillars: mirror caps (blue in the model, gloss black on the real car)'),
    'body05': ('hood', 'carbon', (2500, 600, 120), '', 'one panel from the grille to the windscreen base, between the fender tops'),
    'body01': ('roof', 'carbon', (1300, 380, 80), '', 'top panel between the windscreen and the rear window'),
    'body06': ('shell', 'paint', (4000, 1050, 230), '', 'left body side: A pillar, sill, rear quarter'),
    'body07': ('shell', 'paint', (4000, 1050, 230), '', 'right body side'),
    'body08': ('boot', 'paint', (950, 280, 60), '', 'upper tailgate skin under the rear window'),
    'body10': ('boot', 'paint', (760, 220, 50), '', 'lower tailgate skin with the plate recess'),
    'body16': ('boot', 'paint', (1300, 240, 40), '', 'lip spoiler on the tailgate edge'),
    'body09': ('bumper_rear', 'paint', (3000, 800, 190), '', 'rear bumper'),
    'body11': ('shell', 'paint', (2800, 760, 160), '', 'front fenders, both sides'),
    'body15': ('bumper_front', 'paint', (4000, 950, 210), '', 'front bumper'),
    # ---- grille
    'gum': ('grille', 'grille_black', (1, 1, 0), '', 'left half of the vertical slats inside the grille frame (rebuilt, see build_slats)'),
    'gum01': ('grille', 'grille_black', (1, 1, 0), '', 'right half of the vertical slats (rebuilt)'),
    'gum00': ('grille', 'grille_black', (850, 240, 60), '', 'grille frame'),
    'black00': ('grille', 'satin_black', (32, 32, 12), '', 'box closing the grille opening from behind'),
    'black01': ('grille', 'satin_black', (80, 0, 0), '', 'shelf behind the top of the grille'),
    'body12': ('grille_lower', 'grille_black', (1300, 180, 0), '', 'honeycomb in the centre lower intake'),
    'gum28': ('grille_lower', 'grille_black', (1400, 260, 40), '', 'frames and honeycomb of the three lower intakes'),
    'gum15': ('grille_lower', 'grille_black', (300, 60, 0), '', 'bars across the centre intake'),
    'chrome10': ('grille_lower', 'grille_black', (184, 0, 0), '', 'upright in the centre intake, left'),
    'chrome11': ('grille_lower', 'grille_black', (184, 0, 0), '', 'upright in the centre intake, right'),
    'gum30': ('grille_lower', 'satin_black', (300, 0, 0), '', 'box in the middle of the centre intake (radar sensor housing)'),
    # ---- headlights
    'glass00': ('headlight', 'lens_clear', (700, 200, 60), 'LR', 'clear cover over each headlight'),
    'chrome08': ('headlight', 'lamp_drl', (900, 120, 24), 'LR', 'ribbed light guide along the bottom edge of the headlight: the white strip'),
    'chrome28': ('headlight', 'lamp_amber', (700, 80, 16), 'LR', 'fine reflector grid in the outer corner of the headlight: the amber corner'),
    'o_glass00': ('headlight', 'lamp_amber', (120, 0, 0), 'LR', 'orange bulb in front of that corner reflector'),
    'd_glass03': ('headlight', 'lamp_head', (300, 80, 16), 'LR', 'projector lens (the dipped beam)'),
    'chrome12': ('headlight', 'smoked_chrome', (300, 60, 0), 'LR', 'ring round the projector lens'),
    'gum19': ('headlight', 'satin_black', (400, 80, 0), 'LR', 'projector shroud'),
    'chrome04': ('headlight', 'smoked_chrome', (200, 0, 0), 'LR', 'inner reflector bowl'),
    'chrome05': ('headlight', 'smoked_chrome', (500, 0, 0), 'LR', 'ribs on the headlight floor'),
    'chrome09': ('headlight', 'smoked_chrome', (200, 0, 0), 'LR', 'trim lines on the inner edge'),
    'chrome14': ('headlight', 'smoked_chrome', (120, 0, 0), 'LR', 'reflector step behind the projector'),
    'chrome15': ('headlight', 'smoked_chrome', (96, 0, 0), 'LR', 'two bands over the corner reflector'),
    'chrome27': ('headlight', 'smoked_chrome', (500, 100, 0), 'LR', 'headlight bezel'),
    'gum12': ('headlight', 'satin_black', (300, 80, 0), 'LR', 'headlight floor'),
    'gum13': ('headlight', 'satin_black', (300, 80, 0), 'LR', 'headlight surround'),
    'gum16': ('headlight', 'satin_black', (120, 0, 0), 'LR', 'shade over the inner reflector'),
    'gum18': ('headlight', 'satin_black', (60, 0, 0), 'LR', 'small cover behind the projector'),
    'chrome29': ('foglight', 'lamp_fog', (300, 60, 12), 'LR', 'reflector blocks in the upper part of the outer lower intakes: fog / cornering lights'),
    'glass02': ('foglight', 'lens_clear', (28, 28, 0), 'LR', 'flat cover over the fog light'),
    'gum29': ('foglight', 'satin_black', (400, 0, 0), 'LR', 'fog light housing'),
    # ---- tail lights
    'r_glass01': ('taillight', 'lens_red', (600, 200, 60), 'LR', 'red cover of each tail light'),
    'glass01': ('taillight', 'lens_clear', (200, 60, 0), 'LR', 'clear window in the middle of the tail light'),
    'silver00': ('taillight', 'lamp_tail', (700, 120, 24), 'LR', 'C-shaped light guide round the tail light: the tail lamp'),
    'chrome02': ('taillight', 'lamp_brake', (600, 60, 12), 'LR', 'row of six cells along the top of the tail light: brake lamp'),
    'chrome03': ('taillight', 'lamp_brake', (240, 0, 0), 'LR', 'the six LEDs in those cells'),
    'chrome01': ('taillight', 'chrome_dark', (80, 0, 0), 'LR', 'dividers between the brake cells'),
    'chrome19': ('taillight', 'lamp_reverse', (300, 40, 8), 'LR', 'lower reflector behind the clear window: reversing lamp'),
    'chrome20': ('taillight', 'chrome', (200, 0, 0), 'LR', 'upper reflector behind the clear window (indicator, not driven by the game)'),
    'chrome21': ('taillight', 'chrome_dark', (80, 0, 0), 'LR', 'divider between those two reflectors'),
    'chrome18': ('taillight', 'chrome_dark', (400, 0, 0), 'LR', 'trim round the clear window'),
    'chrome23': ('taillight', 'chrome_dark', (300, 0, 0), 'LR', 'frame of the clear window'),
    'chrome24': ('taillight', 'chrome_dark', (250, 0, 0), 'LR', 'reflector strip at the bottom of the tail light'),
    'chrome25': ('taillight', 'chrome_dark', (600, 160, 40), 'LR', 'tail light body'),
    'gum21': ('taillight', 'satin_black', (300, 80, 0), 'LR', 'tail light edge'),
    'r_glass00': ('bumper_rear', 'reflector_red', (200, 40, 0), '', 'two red reflectors low in the rear bumper'),
    'red00': ('bumper_rear', 'reflector_red', (300, 60, 0), '', 'red strip across the diffuser'),
    # ---- badges
    'chrome07': ('badge_front', 'gloss_black', (500, 60, 0), '', 'round emblem on the nose of the hood (black on the real car)'),
    'gum14': ('badge_front', 'satin_black', (120, 0, 0), '', 'disc behind the front emblem'),
    'chrome17': ('badge_rear', 'chrome', (500, 60, 0), '', 'round emblem on the tailgate'),
    'gum20': ('badge_rear', 'satin_black', (120, 0, 0), '', 'disc behind the rear emblem'),
    'chrome16': ('badge_rear', 'chrome', (350, 0, 0), '', 'lettering on the tailgate, left'),
    'chrome22': ('badge_rear', 'chrome', (450, 0, 0), '', 'lettering on the tailgate, right'),
    # ---- glass
    'd_glass00': ('windows', 'glass', (690, 300, 100), '', 'side windows'),
    'd_glass01': ('windows', 'glass', (264, 120, 40), '', 'rear window'),
    'd_glass02': ('windows', 'glass_windshield', (216, 120, 40), '', 'windscreen'),
    'black02': ('windows', 'frit', (132, 132, 0), '', 'black border printed on the windscreen'),
    'black03': ('windows', 'frit', (548, 200, 0), '', 'black border and heater band on the rear window'),
    # ---- trim
    'chrome00': ('trim', 'gloss_black', (800, 240, 0), '', 'strip round the side windows (chrome in the model; the RS has black window trim)'),
    'gum02': ('trim', 'satin_black', (500, 160, 0), '', 'window seals'),
    'gum03': ('trim', 'gloss_black', (400, 160, 40), '', 'B pillar covers'),
    'gum04': ('trim', 'satin_black', (240, 60, 0), '', 'divider bar in the rear door glass'),
    'gum05': ('wipers', 'satin_black', (200, 0, 0), '', 'wiper, left'),
    'gum06': ('wipers', 'satin_black', (200, 0, 0), '', 'wiper, right'),
    'gum07': ('trim', 'satin_black', (400, 100, 0), '', 'scuttle panel under the windscreen'),
    'gum08': ('trim', 'satin_black', (200, 40, 0), '', 'roof aerial'),
    # ---- mirrors
    'gum10': ('mirror', 'satin_black', (500, 160, 40), 'LR', 'mirror body and stalk'),
    'gum09': ('mirror', 'satin_black', (300, 80, 0), 'LR', 'lower mirror shell'),
    'gum11': ('mirror', 'satin_black', (100, 0, 0), 'LR', 'seam piece under the mirror'),
    'chrome06': ('mirror', 'gloss_black', (200, 0, 0), 'LR', 'strip across the mirror cap (indicator lens)'),
    'chrome13': ('mirror', 'mirror', (200, 60, 0), 'LR', 'the mirror glass'),
    # ---- under the car
    'black04': ('underbody', 'satin_black', (600, 300, 100), '', 'floor and wheel arch liners'),
    'black05': ('underbody', 'satin_black', (300, 0, 0), '', 'inside of the exhaust cut-outs'),
    'chrome30': ('underbody', 'chrome', (400, 80, 0), '', 'two exhaust trims in the diffuser'),
    'gum31': ('bumper_rear', 'satin_black', (600, 160, 40), '', 'rear diffuser'),
    # ---- cabin
    'gum23': ('steering_wheel', 'interior_dark', (632, 0, 0), '', 'ring on a column in front of the left seat (the car is left-hand drive)'),
    'gum24': ('cabin', 'interior', (1200, 260, 0), '', 'dashboard'),
    'gum25': ('cabin', 'interior_dark', (900, 260, 0), '', 'cabin floor and bulkheads'),
    'gum26': ('cabin', 'seat', (2400, 450, 0), '', 'five seats'),
    'gum27': ('cabin', 'interior', (112, 112, 0), '', 'inner door panels'),
    'gum22': ('cabin', 'interior_dark', (250, 0, 0), '', 'rear-view mirror housing'),
    'chrome26': ('cabin', 'mirror', (92, 0, 0), '', 'rear-view mirror glass'),
}

# Wheel meshes are recognised by position (inside a tyre's cylinder) and then told apart by source material and
# size. (source material, source triangles) -> role, material, targets. `spin` is checked against the shape: a
# spinning part is centred on the hub axis, a brake part is not.
W = [
    ('material', 28894, 'tyre', 'rubber', None, True),
    ('rim_black', 21620, 'rim face', 'rim', (2000, 480, 80), True),
    ('rim_black', 6240, 'rim barrel', 'rim', (480, 120, 0), True),
    ('rim_black', 1937, 'rim centre', 'rim', (200, 0, 0), True),
    ('rim_black', 54, 'centre cap', 'rim', (54, 0, 0), True),
    ('chrome', 8000, 'rim edge ring', 'rim', (160, 0, 0), True),
    ('chrome', 3360, 'rim lip', 'rim', (300, 60, 0), True),
    ('chrome', 4380, 'hub', 'disc', (160, 0, 0), True),
    ('chrome', 1714, 'cap emblem', 'chrome', (160, 0, 0), True),
    ('silver', 1530, 'wheel bolts', 'chrome_dark', (200, 0, 0), True),
    ('silver', 25772, 'brake disc', 'disc', None, True),
    ('material_9', 9184, 'brake caliper', 'caliper', (360, 60, 0), False),
    ('chrome', 2274, 'caliper bridge', 'chrome_dark', (120, 0, 0), False),
    ('silver', 1052, 'caliper pad carrier', 'chrome_dark', (100, 0, 0), False),
    ('silver', 176, 'caliper pin', 'chrome_dark', (80, 0, 0), False),
    ('material', 776, 'brake hose bracket', 'satin_black', (80, 0, 0), False),
    ('material', 412, 'brake line', 'satin_black', (60, 0, 0), False),
]

# name -> (base colour, metallic, roughness, alpha, emission). Only so the files look right in any viewer; the game
# replaces every one of these by name (src/entities/carMaterials.ts).
MATS = {
    'paint': ((0.012, 0.06, 0.42), 0.6, 0.3, 1, None), 'carbon': ((0.03, 0.03, 0.034), 0.2, 0.45, 1, None),
    'gloss_black': ((0.006, 0.006, 0.008), 0, 0.08, 1, None), 'grille_black': ((0.005, 0.005, 0.006), 0, 0.22, 1, None), 'splitter_black': ((0.006, 0.006, 0.008), 0, 0.12, 1, None), 'smoked_chrome': ((0.03, 0.03, 0.035), 1, 0.3, 1, None), 'satin_black': ((0.012, 0.012, 0.013), 0, 0.55, 1, None),
    'rubber': ((0.01, 0.01, 0.01), 0, 0.9, 1, None), 'rim': ((0.012, 0.012, 0.014), 0.7, 0.3, 1, None),
    'chrome': ((0.75, 0.76, 0.78), 1, 0.1, 1, None), 'chrome_dark': ((0.2, 0.2, 0.22), 1, 0.2, 1, None),
    'disc': ((0.3, 0.3, 0.31), 0.9, 0.4, 1, None), 'caliper': ((0.6, 0.015, 0.015), 0.2, 0.35, 1, None),
    'glass': ((0.02, 0.03, 0.035), 0, 0.05, 0.55, None), 'glass_windshield': ((0.03, 0.045, 0.05), 0, 0.05, 0.35, None),
    'sunroof_glass': ((0.005, 0.006, 0.008), 0, 0.03, 0.75, None), 'frit': ((0.004, 0.004, 0.004), 0, 0.5, 1, None),
    'lens_clear': ((0.9, 0.9, 0.9), 0, 0.05, 0.18, None), 'lens_red': ((0.45, 0.0, 0.0), 0, 0.08, 0.6, None),
    'reflector_red': ((0.5, 0.01, 0.01), 0.2, 0.25, 1, None), 'mirror': ((0.8, 0.82, 0.85), 1, 0.03, 1, None),
    'lamp_drl': ((0.9, 0.92, 1.0), 0, 0.3, 1, (1, 1, 1)), 'lamp_head': ((0.9, 0.9, 0.85), 0, 0.1, 1, (1, 0.95, 0.85)),
    'lamp_amber': ((0.9, 0.45, 0.05), 0.3, 0.3, 1, (1, 0.45, 0.02)), 'lamp_fog': ((0.9, 0.9, 0.9), 0.3, 0.3, 1, (1, 1, 0.95)),
    'lamp_tail': ((0.5, 0.02, 0.02), 0, 0.3, 1, (1, 0.03, 0.02)), 'lamp_brake': ((0.5, 0.02, 0.02), 0.3, 0.3, 1, (1, 0.03, 0.02)),
    'lamp_reverse': ((0.9, 0.9, 0.9), 0.5, 0.3, 1, (1, 1, 1)), 'plate': ((0.95, 0.75, 0.05), 0, 0.5, 1, None),
    'badge_rs': ((0.02, 0.02, 0.02), 0.5, 0.3, 1, None), 'interior': ((0.03, 0.03, 0.033), 0, 0.8, 1, None), 'interior_dark': ((0.012, 0.012, 0.013), 0, 0.8, 1, None),
    'seat': ((0.02, 0.02, 0.022), 0, 0.7, 1, None), 'collider': ((1, 0, 1), 0, 1, 1, None),
}

# ---------------------------------------------------------------------------------------------------------- helpers
scene = None
coll = None


def tri_count(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)


def coords(me):
    a = np.empty(len(me.vertices) * 3, dtype=np.float32)
    me.vertices.foreach_get('co', a)
    return a.reshape(-1, 3)


def bounds(me):
    a = coords(me)
    return a.min(axis=0), a.max(axis=0)


def new_obj(name, me):
    o = bpy.data.objects.new(name, me)
    coll.objects.link(o)
    return o


def dup(o, name=None):
    c = o.copy()
    c.data = o.data.copy()
    c.name = name or o.name
    coll.objects.link(c)
    return c


def kill(o):
    me = o.data
    bpy.data.objects.remove(o, do_unlink=True)
    if me and me.users == 0:
        bpy.data.meshes.remove(me)


def deselect_all():
    bpy.context.view_layer.update()
    for x in scene.objects:
        if x is not None and x.name in bpy.context.view_layer.objects:
            x.select_set(False)


def activate(o):
    deselect_all()
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def apply_mod(o, m):
    activate(o)
    bpy.ops.object.modifier_apply(modifier=m.name)


_mats = {}


def mat(name):
    if name in _mats:
        return _mats[name]
    col, metal, rough, alpha, emit = MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*col, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    b.inputs['Alpha'].default_value = alpha
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = 1.0
    if alpha < 1:
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            pass
    m.use_backface_culling = False
    _mats[name] = m
    return m


def set_mat(o, name):
    o.data.materials.clear()
    o.data.materials.append(mat(name))


def strip_attrs(me):
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    for a in list(me.color_attributes):
        me.color_attributes.remove(a)


def split_faces(o, keyfn):
    """Partition a mesh's faces by keyfn(face centre) into new objects. The source object is removed."""
    me = o.data
    bm = bmesh.new()
    bm.from_mesh(me)
    keys = {}
    for f in bm.faces:
        keys.setdefault(keyfn(f.calc_center_median()), set()).add(f.index)
    bm.free()
    out = {}
    for k, keep in keys.items():
        c = dup(o, f'{o.name}:{k}')
        bm = bmesh.new()
        bm.from_mesh(c.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index not in keep], context='FACES')
        bm.to_mesh(c.data)
        bm.free()
        out[k] = c
    kill(o)
    return out


_ref_cache = {}


def ref_data(ref):
    """Triangles of a pristine source mesh with their corner normals, and a search tree over them."""
    if ref.name in _ref_cache:
        return _ref_cache[ref.name]
    me = ref.data
    me.calc_loop_triangles()
    nt = len(me.loop_triangles)
    tl = np.empty(nt * 3, dtype=np.int32)
    me.loop_triangles.foreach_get('loops', tl)
    tv = np.empty(nt * 3, dtype=np.int32)
    me.loop_triangles.foreach_get('vertices', tv)
    cn = np.empty(len(me.loops) * 3, dtype=np.float32)
    me.corner_normals.foreach_get('vector', cn)
    cn = cn.reshape(-1, 3)[tl].reshape(nt, 3, 3).astype(np.float64)
    co = coords(me).astype(np.float64)
    tri = co[tv].reshape(nt, 3, 3)
    fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-20)
    bvh = BVHTree.FromPolygons(co.tolist(), tv.reshape(nt, 3).tolist())
    d = _ref_cache[ref.name] = (bvh, tri, cn, fn)
    return d


def transfer_normals(c, ref, radius):
    """Give every corner of the decimated mesh the shading normal the source has at that spot. Where the source
    has a crease or two skins close together, each face takes the normal from the source triangle that faces the
    same way as it does, so creases stay creases. (Blender's Data Transfer modifier smeared them.)"""
    bvh, tri, cn, fn = ref_data(ref)
    me = c.data
    for a in ('sharp_edge', 'sharp_face', 'custom_normal'):
        if a in me.attributes:
            me.attributes.remove(me.attributes[a])
    me.update()
    nl, npoly = len(me.loops), len(me.polygons)
    lv = np.empty(nl, dtype=np.int32)
    me.loops.foreach_get('vertex_index', lv)
    co = coords(me).astype(np.float64)
    pn = np.empty(npoly * 3, dtype=np.float32)
    me.polygons.foreach_get('normal', pn)
    pn = pn.reshape(-1, 3).astype(np.float64)
    lt = np.empty(npoly, dtype=np.int32)
    me.polygons.foreach_get('loop_total', lt)
    loop_poly = np.repeat(np.arange(npoly), lt)
    out = np.zeros((nl, 3), dtype=np.float64)
    order = np.argsort(lv, kind='stable')
    bounds_ = np.flatnonzero(np.diff(lv[order])) + 1
    for grp in np.split(order, bounds_):
        v = lv[grp[0]]
        p = Vector(co[v])
        cands = bvh.find_nearest_range(p, radius)
        if not cands:
            r = bvh.find_nearest(p)
            cands = [r] if r[0] is not None else []
        if not cands:
            out[grp] = pn[loop_poly[grp]]
            continue
        idx = np.array([cd[2] for cd in cands])
        dist = np.array([cd[3] for cd in cands])
        loc = np.array([cd[0] for cd in cands], dtype=np.float64)
        t = tri[idx]
        # barycentric weights of the nearest point in its triangle
        v0, v1, v2 = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0], loc - t[:, 0]
        d00, d01, d11 = (v0 * v0).sum(1), (v0 * v1).sum(1), (v1 * v1).sum(1)
        d20, d21 = (v2 * v0).sum(1), (v2 * v1).sum(1)
        den = np.where(np.abs(d00 * d11 - d01 * d01) < 1e-30, 1e-30, d00 * d11 - d01 * d01)
        w1 = np.clip((d11 * d20 - d01 * d21) / den, 0, 1)
        w2 = np.clip((d00 * d21 - d01 * d20) / den, 0, 1)
        w0 = np.clip(1 - w1 - w2, 0, 1)
        nrm = cn[idx, 0] * w0[:, None] + cn[idx, 1] * w1[:, None] + cn[idx, 2] * w2[:, None]
        score = fn[idx] @ pn[loop_poly[grp]].T - (dist / radius)[:, None] * 0.35      # candidates x loops
        out[grp] = nrm[np.argmax(score, axis=0)]
    ln = np.linalg.norm(out, axis=1, keepdims=True)
    out = np.where(ln > 1e-9, out / np.maximum(ln, 1e-9), pn[loop_poly])
    me.shade_smooth()
    me.normals_split_custom_set(out.tolist())
    me.update()


NORMAL_RADIUS = [0.008, 0.02, 0.05]     # m, per level: how far a decimated corner may be from the source surface


# Flat-sided parts (grille frame, honeycomb): first merge the faces that lie in one plane, which costs no shape at
# all, and only then collapse what is left. Collapsing them directly turns straight edges into zigzags.
PLANAR_FIRST = {'gum00': 3.0, 'gum28': 3.0, 'body12': 3.0, 'gum15': 3.0}


def reduce(o, target, ref, name, lod=0, planar=None):
    """Copy `o`, weld it, collapse it to about `target` triangles and take the shading normals from `ref`."""
    c = dup(o, name)
    me = c.data
    strip_attrs(me)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=WELD)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    n = len(bm.faces)
    bm.to_mesh(me)
    bm.free()
    if n == 0:
        kill(c)
        return None
    if planar and target < n * 0.97:
        m = c.modifiers.new('planar', 'DECIMATE')
        m.decimate_type = 'DISSOLVE'
        m.angle_limit = math.radians(planar)
        apply_mod(c, m)
        me = c.data
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.triangulate(bm, faces=bm.faces)
        n2 = len(bm.faces)
        bm.to_mesh(me)
        bm.free()
        if os.environ.get('CAR_DEBUG'):
            print(f'[car] planar {name}: {n} -> {n2} (target {target:.0f})')
        n = n2
    if target < n * 0.97:
        m = c.modifiers.new('collapse', 'DECIMATE')
        m.decimate_type = 'COLLAPSE'
        m.ratio = max(target / n, 0.0004)
        m.use_collapse_triangulate = True
        apply_mod(c, m)
    me = c.data
    if len(me.polygons) == 0:
        kill(c)
        return None
    if ref is not None:
        transfer_normals(c, ref, NORMAL_RADIUS[lod])
    else:
        me.shade_smooth()
    return c


def join(objs, name):
    objs = [o for o in objs if o is not None]
    if not objs:
        return None
    if len(objs) == 1:
        objs[0].name = name
        objs[0].data.name = name
        return objs[0]
    deselect_all()
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    o.data.name = name
    return o


def smooth_by_angle(me, deg):
    me.shade_smooth()
    try:
        me.set_sharp_from_angle(angle=math.radians(deg))
    except Exception:
        pass


def mesh_from(name, verts, faces, uvs=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.update()
    if uvs is not None:
        layer = me.uv_layers.new(name='UVMap')
        for poly in me.polygons:
            for li in poly.loop_indices:
                layer.data[li].uv = uvs[me.loops[li].vertex_index]
    return new_obj(name, me)


def empty(name, parent=None, loc=(0, 0, 0), rot=None):
    e = bpy.data.objects.new(name, None)
    coll.objects.link(e)
    e.location = loc
    if rot is not None:
        e.rotation_mode = 'QUATERNION'
        e.rotation_quaternion = rot
    if parent is not None:
        e.parent = parent
    return e


def parent_to(o, p, space=None):
    """Parent a mesh whose data is in car space under a pivot. `space` is the pivot's own placement in car space;
    without it the pivot's world placement is used (the mesh stays exactly where it is)."""
    bpy.context.view_layer.update()
    inv = (space if space is not None else p.matrix_world).inverted()
    o.data.transform(inv)
    o.parent = p
    o.matrix_parent_inverse = Matrix.Identity(4)
    o.matrix_basis = Matrix.Identity(4)


# ------------------------------------------------------------------------------------------------- 1. load, flatten
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
coll = scene.collection
bpy.ops.import_scene.gltf(filepath=SRC)
bpy.context.view_layer.update()

src = {}       # source name -> working object (car space, metres)
for o in [o for o in scene.objects if o.type == 'MESH']:
    name = o.parent.name
    mw = o.matrix_world.copy()
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
    o.data.transform(mw)
    o.name = name
    src[name] = o
for o in [o for o in scene.objects if o.type != 'MESH']:
    bpy.data.objects.remove(o, do_unlink=True)

source_tris = {n: tri_count(o.data) for n, o in src.items()}
source_mat = {n: o.data.materials[0].name for n, o in src.items()}
# the source's materials keep their names out of the way of the game's (Blender would rename ours to 'chrome.001')
for m in bpy.data.materials:
    m.name = 'src:' + m.name
lo = np.min([bounds(o.data)[0] for o in src.values()], axis=0)
hi = np.max([bounds(o.data)[1] for o in src.values()], axis=0)
# the body (bumper to bumper) sets the scale; mirrors do not count for the centre line, the tyres do
tyre_names = [n for n, o in src.items() if bounds(o.data)[0][2] < lo[2] + 0.005]
assert len(tyre_names) == 4, f'expected 4 tyres on the ground, found {tyre_names}'
cx = float(np.mean([(bounds(src[n].data)[0][0] + bounds(src[n].data)[1][0]) / 2 for n in tyre_names]))
scale = REAL_LENGTH / float(hi[1] - lo[1])
# source: nose -Y, left +X. Blender's exporter maps +Y to glTF -Z, so the nose has to point +Y here: turn 180 degrees.
M = Matrix.Scale(scale, 4) @ Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Translation((-cx, -float(lo[1] + hi[1]) / 2, -float(lo[2])))
for o in src.values():
    o.data.transform(M)
    o.data.update()
print(f'[car] source {sum(source_tris.values())} triangles in {len(src)} meshes; scale {scale:.5f}')

# pristine copies: shading normals are taken from these after decimation
ref = {n: dup(o, f'ref:{n}') for n, o in src.items()}

# ------------------------------------------------------------------------------------------------------ 3. wheels
tyres = []
for n in tyre_names:
    a, b = bounds(src[n].data)
    tyres.append({'name': n, 'hub': Vector(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)), 'radius': float(b[2] - a[2]) / 2, 'width': float(b[0] - a[0])})
# order: front-left, front-right, rear-left, rear-right (front = +Y here, left = -X)
tyres.sort(key=lambda t: (-round(t['hub'].y), t['hub'].x))
WHEEL_NAMES = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']
R = float(np.mean([t['radius'] for t in tyres]))


def wheel_of(name):
    a, b = bounds(src[name].data)
    for k, t in enumerate(tyres):
        h = t['hub']
        if abs((a[0] + b[0]) / 2 - h.x) < 0.25 and a[1] > h.y - R - 0.004 and b[1] < h.y + R + 0.004 and a[2] > h.z - R - 0.004 and b[2] < h.z + R + 0.004:
            return k
    return -1


def wheel_role(name):
    sm, st = source_mat[name], source_tris[name]
    for row in W:
        if row[0] == sm and abs(row[1] - st) <= max(2, row[1] * 0.01):
            return row
    return None


wheel_parts = [[] for _ in tyres]     # per wheel: (source name, role row, spins)
unidentified = []
for n in sorted(src):
    if n in T:
        continue
    k = wheel_of(n)
    row = wheel_role(n) if k >= 0 else None
    if k < 0 or row is None:
        unidentified.append(n)
        continue
    a, b = bounds(src[n].data)
    h = tyres[k]['hub']
    centred = abs((a[1] + b[1]) / 2 - h.y) < 0.03 * R and abs((a[2] + b[2]) / 2 - h.z) < 0.03 * R
    assert centred == row[5], f'{n}: table says spins={row[5]} but its shape says {centred}'
    wheel_parts[k].append((n, row, centred))
assert all(len(p) == len(W) for p in wheel_parts), [len(p) for p in wheel_parts]


def section_outline(name, hub, n_pts, start_deg, end_deg):
    """Outline of a turned part's cross-section as (axial offset, radius) points, by sweeping round the middle of
    the section and keeping the outermost vertex in each direction. Used for the tyre (28,894 triangles of tread
    blocks in the source) and the brake disc (25,772 triangles of drilled holes, which no decimator can thin
    out): the game versions are these outlines turned round the axle."""
    a = coords(src[name].data)
    ax = a[:, 0] - hub.x
    rad = np.hypot(a[:, 1] - hub.y, a[:, 2] - hub.z)
    r0, r1 = float(rad.min()), float(rad.max())
    a0, a1 = float(ax.min()), float(ax.max())
    hw, hh, ac, rc = (a1 - a0) / 2, (r1 - r0) / 2, (a0 + a1) / 2, (r0 + r1) / 2
    ang = np.arctan2((rad - rc) / hh, (ax - ac) / hw)       # 0 = +axial, pi/2 = outwards
    dist = np.hypot((rad - rc) / hh, (ax - ac) / hw)
    start, end = math.radians(start_deg), math.radians(end_deg)
    closed = end_deg - start_deg >= 360
    count = n_pts if closed else n_pts - 1
    pts = []
    for i in range(n_pts):
        c = start + (end - start) * i / count
        d = np.abs(np.arctan2(np.sin(ang - c), np.cos(ang - c)))
        near = d < (end - start) / count * 0.5
        if not near.any():
            near = d < (end - start) / count * 1.5
        j = np.argmax(np.where(near, dist, -1))
        pts.append((float(ax[j]), float(rad[j])))
    return pts, closed


def lathe(name, profile, segs, closed=False):
    verts, faces = [], []
    n = len(profile)
    for s in range(segs):
        t = 2 * math.pi * s / segs
        for (ax, r) in profile:
            verts.append((ax, r * math.cos(t), r * math.sin(t)))
    for s in range(segs):
        s2 = (s + 1) % segs
        for i in range(n if closed else n - 1):
            i2 = (i + 1) % n
            faces.append((s * n + i, s * n + i2, s2 * n + i2, s2 * n + i))
    o = mesh_from(name, verts, faces)
    # make the faces look outwards
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    smooth_by_angle(o.data, 50)
    return o


TYRE_RES = [(20, 32), (12, 24), (7, 12)]   # profile points, segments per level
DISC_RES = [(10, 24), (6, 14), None]


wheel_tris = [dict(), dict(), dict()]


def build_wheel(k, lod):
    """Returns (spin object, brake object or None), both centred on the hub."""
    h = tyres[k]['hub']
    spin, brake = [], []
    for (n, row, spins) in wheel_parts[k]:
        if row[2] == 'tyre':
            # leave out the part of the outline that faces the axle: the rim hides it
            pts, closed = section_outline(n, h, TYRE_RES[lod][0], -52, 232)
            o = lathe(f'tyre{k}', pts, TYRE_RES[lod][1])
            o.data.transform(Matrix.Translation(h))
        elif row[2] == 'brake disc':
            if DISC_RES[lod] is None:
                continue
            pts, closed = section_outline(n, h, DISC_RES[lod][0], -180, 180)
            o = lathe(f'disc{k}', pts, DISC_RES[lod][1], closed)
            o.data.transform(Matrix.Translation(h))
        else:
            target = row[4][lod]
            if target == 0:
                continue
            o = reduce(src[n], target, ref[n], f'w{k}:{n}', lod)
            if o is None:
                continue
        if k == 0:
            wheel_tris[lod][n] = tri_count(o.data)
        set_mat(o, row[3])
        (spin if spins else brake).append(o)
    s = join(spin, f'{WHEEL_NAMES[k]}_spin')
    b = join(brake, f'{WHEEL_NAMES[k]}_brake')
    return s, b


# -------------------------------------------------------------------------------------------- 2. parts of the body
half_w = max(abs(bounds(src[n].data)[0][0]) for n in ('body06', 'body07'))
door_split_y = (bounds(src['body00'].data)[0][1] + bounds(src['body02'].data)[1][1]) / 2   # front doors end where the rear ones start


def side(c):
    return 'l' if c.x < 0 else 'r'


work = []      # (object in car space, part name, material, targets, source name)
for n, (part, material, targets, flags, why) in T.items():
    o = src[n]
    if flags == 'LR':
        for k, c in split_faces(dup(o, n + ':w'), side).items():
            work.append((c, f'{part}{k}' if part.startswith('door_') else f'{part}_{k}', material, targets, n, 0.5))
    elif flags == 'HANDLE':
        for k, c in split_faces(dup(o, n + ':w'), lambda c: ('f' if c.y > door_split_y else 'r') + side(c)).items():
            work.append((c, f'door_{k}', material, targets, n, 0.25))
    else:
        work.append((o, part, material, targets, n, 1.0))

lod_tris = [dict(), dict(), dict()]   # per level: source name -> triangles kept


def build_parts(lod):
    """Decimate every body mesh for this level. Returns {part: [objects]}."""
    parts = {}
    for (o, part, material, targets, n, share) in work:
        target = targets[lod] * share
        if n in ('gum', 'gum01'):
            if SLAT_RES[lod] is None:
                continue
            c = build_slats(n, *SLAT_RES[lod])
        elif target <= 0:
            continue
        else:
            c = reduce(o, target, ref[n], f'L{lod}:{part}:{n}', lod, PLANAR_FIRST.get(n))
        if c is None:
            continue
        set_mat(c, material)
        lod_tris[lod][n] = lod_tris[lod].get(n, 0) + tri_count(c.data)
        parts.setdefault(part, []).append(c)
    return parts


def build_slats(name, levels, sides):
    """The grille slats. In the source each slat is a bar plus two thin side plates, about 3,500 triangles a slat,
    73,500 in all; collapsing them leaves zigzags. Each slat is rebuilt as a clean bar instead: its cross-section
    (seen from above) is sampled at a few heights and the sections are joined up."""
    bm = bmesh.new()
    bm.from_mesh(src[name].data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=WELD)
    seen, islands = set(), []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, pts = [v], []
        seen.add(v.index)
        while stack:
            x = stack.pop()
            pts.append(tuple(x.co))
            for e in x.link_edges:
                y = e.other_vert(x)
                if y.index not in seen:
                    seen.add(y.index)
                    stack.append(y)
        islands.append(np.array(pts))
    bm.free()
    mains = [i for i in islands if len(i) > 400]
    verts, faces = [], []
    for main in mains:
        x0, x1 = main[:, 0].min() - 0.006, main[:, 0].max() + 0.006
        pts = np.concatenate([i for i in islands if x0 < (i[:, 0].min() + i[:, 0].max()) / 2 < x1])
        z0, z1 = pts[:, 2].min(), pts[:, 2].max()
        base = len(verts)
        ev, evec = np.linalg.eigh(np.cov((pts[:, :2] - pts[:, :2].mean(0)).T))
        u = evec[:, 1] if evec[1, 1] > 0 else -evec[:, 1]      # front-to-back direction of the bar, pointing forwards
        w = np.array([-u[1], u[0]])
        sides = 4
        rings = []
        for k in range(levels):
            zk = z0 + (z1 - z0) * k / (levels - 1)
            d = np.abs(pts[:, 2] - zk)
            slab = pts[d < (z1 - z0) / (levels - 1) * 0.6]
            if len(slab) < 8:
                slab = pts[np.argsort(d)[:16]]
            # box section in the slat's own frame (u = back to front, w = across)
            pu, pw = slab[:, :2] @ u, slab[:, :2] @ w
            rings.append((zk, np.percentile(pu, 1), np.percentile(pu, 99), np.percentile(pw, 2), np.percentile(pw, 98)))
        # one depth and one width for the whole bar (its back steps in and out behind the frame, which reads as a
        # kink from the side); the front edge follows the source at every height
        depth = min(r[2] - r[1] for r in rings)
        wc = np.median([(r[3] + r[4]) / 2 for r in rings])
        wh = np.median([(r[4] - r[3]) / 2 for r in rings])
        for (zk, u0, u1, w0, w1) in rings:
            for (a_, b_) in ((u1 - depth, wc - wh), (u1, wc - wh), (u1, wc + wh), (u1 - depth, wc + wh)):
                q = u * a_ + w * b_
                verts.append((q[0], q[1], zk))
        for k in range(levels - 1):
            for j in range(sides):
                j2 = (j + 1) % sides
                faces.append((base + k * sides + j, base + k * sides + j2, base + (k + 1) * sides + j2, base + (k + 1) * sides + j))
        faces.append(tuple(base + j for j in range(sides))[::-1])
        faces.append(tuple(base + (levels - 1) * sides + j for j in range(sides)))
    o = mesh_from(f'slats:{name}', verts, faces)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    smooth_by_angle(o.data, 35)
    return o


SLAT_RES = [(9, 4), (3, 4), None]      # heights sampled (and 4 sides) per level


# ------------------------------------------------------------------------------------- 4. sunroof, splitter, plates
def carbon_uv(o):
    """Flat projection from above, in metres / CARBON_UV_SPAN, so the weave has one size and direction everywhere."""
    me = o.data
    layer = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index].co
            layer.data[li].uv = (v.x / CARBON_UV_SPAN + 0.5, v.y / CARBON_UV_SPAN + 0.5)


def cut_sunroof(roof):
    """The model's roof is one closed panel. Cut a rectangle out of its front half and return it as the glass."""
    a, b = bounds(roof.data)
    x1 = 0.60 * float(b[0] - a[0]) / 2
    yf = float(b[1]) - 0.10 * float(b[1] - a[1])      # front edge of the glass (front = +Y)
    yr = float(b[1]) - 0.47 * float(b[1] - a[1])      # rear edge
    bm = bmesh.new()
    bm.from_mesh(roof.data)
    for co, no in (((x1, 0, 0), (1, 0, 0)), ((-x1, 0, 0), (1, 0, 0)), ((0, yf, 0), (0, 1, 0)), ((0, yr, 0), (0, 1, 0))):
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no)
    inside = [f for f in bm.faces if abs(f.calc_center_median().x) < x1 and yr < f.calc_center_median().y < yf]
    glass_bm = bmesh.new()
    vmap = {}
    for f in inside:
        vs = []
        for v in f.verts:
            if v.index not in vmap:
                vmap[v.index] = glass_bm.verts.new(v.co)
            vs.append(vmap[v.index])
        glass_bm.faces.new(vs)
    bmesh.ops.delete(bm, geom=inside, context='FACES')
    bm.to_mesh(roof.data)
    bm.free()
    me = bpy.data.meshes.new('sunroof_glass')
    # tilt open about the front edge, as in the photo
    zf = max(v.co.z for v in glass_bm.verts if v.co.y > yf - 0.02)
    bmesh.ops.transform(glass_bm, matrix=Matrix.Translation((0, yf, zf)) @ Matrix.Rotation(-SUNROOF_TILT, 4, 'X') @ Matrix.Translation((0, -yf, -zf)), verts=glass_bm.verts)
    glass_bm.normal_update()
    glass_bm.to_mesh(me)
    glass_bm.free()
    g = new_obj('sunroof_glass', me)
    m = g.modifiers.new('thick', 'SOLIDIFY')
    m.thickness = 0.006
    m.offset = -1
    apply_mod(g, m)
    smooth_by_angle(g.data, 40)
    set_mat(g, 'sunroof_glass')
    return g


def build_splitter(bumper, res):
    """Gloss black lip under the front bumper (the real car has one, the model does not). It follows the outline
    of the bumper's lower edge seen from above."""
    a = coords(bumper.data)
    zmin = float(a[:, 2].min())
    band = a[a[:, 2] < zmin + 0.05]
    hw = float(np.abs(band[:, 0]).max()) * 0.97
    xs = np.linspace(-hw, hw, res)
    step = xs[1] - xs[0]
    yf = np.array([band[np.abs(band[:, 0] - x) < step, 1].max() if (np.abs(band[:, 0] - x) < step).any() else np.nan for x in xs])
    ok = ~np.isnan(yf)
    yf = np.interp(xs, xs[ok], yf[ok])
    yf = (yf + yf[::-1]) / 2
    yf = np.convolve(np.pad(yf, 2, mode='edge'), np.ones(5) / 5, mode='valid')
    top, bot = zmin + 0.006, zmin - 0.010
    verts, faces = [], []
    for i, x in enumerate(xs):
        e = abs(x) / hw
        reach = 0.05 * (1 - 0.55 * e ** 4)            # sticks out 5 cm in the middle, less at the corners
        depth = 0.16
        verts += [(x, yf[i] + reach, top), (x, yf[i] + reach, bot), (x, yf[i] - depth, bot), (x, yf[i] - depth, top)]
    for i in range(res - 1):
        p, q = i * 4, (i + 1) * 4
        for j in range(4):
            j2 = (j + 1) % 4
            faces.append((p + j, q + j, q + j2, p + j2))
    faces.append((0, 3, 2, 1))
    e = (res - 1) * 4
    faces.append((e, e + 1, e + 2, e + 3))
    # an upturned end plate on each corner
    for sgn in (-1, 1):
        i = 0 if sgn < 0 else res - 1
        x, y = xs[i], yf[i]
        n0 = len(verts)
        for dx in (0, sgn * 0.008):
            verts += [(x + dx, y + 0.02, bot), (x + dx, y - 0.16, bot), (x + dx, y - 0.16, top + 0.05), (x + dx, y - 0.02, top + 0.05)]
        faces += [(n0, n0 + 1, n0 + 2, n0 + 3), (n0 + 4, n0 + 7, n0 + 6, n0 + 5)]
        for j in range(4):
            j2 = (j + 1) % 4
            faces.append((n0 + j, n0 + 4 + j, n0 + 4 + j2, n0 + j2))
    o = mesh_from('splitter', verts, faces)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    smooth_by_angle(o.data, 35)
    set_mat(o, 'splitter_black')
    return o


PLATE_W, PLATE_H = 0.560, 0.158       # plate plus its frame (the plate itself is 520 x 114 mm)


def build_plate(name, surfaces, z, facing):
    """A framed plate standing 12 mm off the body at height z, facing +Y (front) or -Y (rear), leaning with the
    panel behind it. One textured face (the game draws the plate onto it) on a thin black backing."""
    bvh = [BVHTree.FromPolygons([tuple(v.co) for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]) for o in surfaces]

    def hit(zz):
        best = None
        for t in bvh:
            for x in (-0.18, 0, 0.18):
                loc, _n, _i, _d = t.ray_cast(Vector((x, facing * 5.0, zz)), Vector((0, -facing, 0)))
                if loc is not None and (best is None or loc.y * facing > best * facing):
                    best = loc.y
        return best

    if os.environ.get('CAR_DEBUG'):
        print(f'[car] {name} surface profile', [(round(zz, 2), None if hit(zz) is None else round(hit(zz), 3)) for zz in np.arange(0.2, 1.2, 0.04)])
    ym = hit(z)
    assert ym is not None, f'{name}: nothing behind the plate at z={z:.2f}'
    y0, y1 = hit(z - PLATE_H / 2 + 0.01), hit(z + PLATE_H / 2 - 0.01)
    y0 = ym if y0 is None else y0
    y1 = ym if y1 is None else y1
    up = Vector((0, (y1 - y0), PLATE_H - 0.02)).normalized()
    if abs(up.y) > 0.35:                              # do not lean more than about 20 degrees
        up = Vector((0, math.copysign(0.35, up.y), 0.937)).normalized()
    n = Vector((0, facing * up.z, -facing * up.y)).normalized()
    c = Vector((0, max(y0 * facing, y1 * facing, ym * facing) * facing, z)) + n * 0.012
    r = up.cross(n)
    hw, hh, th = PLATE_W / 2, PLATE_H / 2, 0.010
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    verts = [c + r * (sx * hw) + up * (sy * hh) for sx, sy in corners]
    uvs = [((sx + 1) / 2, (sy + 1) / 2) for sx, sy in corners]
    face = mesh_from(name, verts, [(0, 1, 2, 3)], uvs)
    set_mat(face, 'plate')
    back = [c + r * (sx * hw) + up * (sy * hh) - n * 0.0005 for sx, sy in corners] + [c + r * (sx * hw) + up * (sy * hh) - n * th for sx, sy in corners]
    bfaces = [(4, 7, 6, 5)] + [(i, (i + 1) % 4, (i + 1) % 4 + 4, i + 4) for i in range(4)]
    box = mesh_from(name + '_frame', back, bfaces)
    bm = bmesh.new()
    bm.from_mesh(box.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(box.data)
    bm.free()
    set_mat(box, 'satin_black')
    return join([face, box], name)


def build_rs_badge(slats):
    """The model designation plaque on the grille (the photo shows one on the right as you look at the car; the
    model has none). A 100 x 32 mm face just proud of the slats; the game draws the letters."""
    a = np.concatenate([coords(o.data) for o in slats])
    x = float(a[:, 0].min()) * 0.62                     # the car's left = right-hand side seen from the front
    z = float(a[:, 2].min()) + 0.3 * float(a[:, 2].max() - a[:, 2].min())
    near = a[(np.abs(a[:, 0] - x) < 0.07) & (np.abs(a[:, 2] - z) < 0.03)]
    y = float(near[:, 1].max()) + 0.004
    lo_, hi_ = a[(np.abs(a[:, 0] - x) < 0.07) & (a[:, 2] < z - 0.02)], a[(np.abs(a[:, 0] - x) < 0.07) & (a[:, 2] > z + 0.02)]
    lean = (float(hi_[:, 1].max()) - float(lo_[:, 1].max())) / max(1e-3, float(hi_[:, 2].mean()) - float(lo_[:, 2].mean())) if len(lo_) and len(hi_) else 0
    up = Vector((0, lean, 1)).normalized()
    n = Vector((0, up.z, -up.y))
    r = up.cross(n)
    c = Vector((x, y, z))
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    o = mesh_from('badge_rs', [c + r * (sx * 0.05) + up * (sy * 0.016) for sx, sy in corners], [(0, 1, 2, 3)], [((sx + 1) / 2, (sy + 1) / 2) for sx, sy in corners])
    set_mat(o, 'badge_rs')
    return o


def steering_pivot(o):
    """Centre of the steering wheel's rim and the axis it turns about (the direction the rim is thinnest in)."""
    a = coords(o.data).astype(np.float64)
    # the rim is the widest part: keep the vertices far from the column
    c = a.mean(axis=0)
    for _ in range(3):
        d = np.linalg.norm(a - c, axis=1)
        rim = a[d > np.percentile(d, 55)]
        c = (rim.min(axis=0) + rim.max(axis=0)) / 2
    w, v = np.linalg.eigh(np.cov((rim - c).T))
    axis = Vector(v[:, 0]).normalized()
    if axis.y > 0:
        axis = -axis          # points back at the driver
    return Vector(c), axis


# ------------------------------------------------------------------------------------------ 5. ride height (drop)
def arch_gap():
    """Gap between the top of each tyre and the edge of the wheel arch above it (the outer skin only)."""
    gaps = []
    for t in tyres:
        h = t['hub']
        best = 1e9
        for n in ('body06', 'body07', 'body11', 'body09', 'body15'):
            a = coords(src[n].data)
            sel = a[(np.abs(a[:, 1] - h.y) < 0.05) & (np.abs(a[:, 0]) > abs(h.x) + t['width'] / 2 - 0.005) & (a[:, 2] > h.z + R * 0.6)]
            if len(sel):
                best = min(best, float(sel[:, 2].min()))
        gaps.append(best - (h.z + R))
    return gaps


gaps = arch_gap()
drop_front = float(min(max(min(gaps[0], gaps[1]) + TUCK, 0.0), 0.085))
drop_rear = float(min(max(min(gaps[2], gaps[3]) + TUCK, 0.0), 0.085))
# lower each axle by its own amount: the body comes down and tips forward a fraction of a degree
_yf, _yr = tyres[0]['hub'].y, tyres[2]['hub'].y
_slope = (drop_front - drop_rear) / (_yf - _yr)
ride_pitch = -math.atan(_slope)                 # rotation about +X (nose down is negative)
ride_drop = drop_front - _slope * _yf           # drop at the middle of the car
print(f'[car] arch gaps {[round(g, 3) for g in gaps]} m -> front lowered {drop_front:.3f} m, rear {drop_rear:.3f} m')

# -------------------------------------------------------------------------------------------------- 6. assemble
MAT_ORDER = list(MATS)


def assemble(lod):
    parts = build_parts(lod)
    extra = 0
    if lod == 0:
        roof = join(parts['roof'], 'roof:tmp')
        glass = cut_sunroof(roof)
        parts['roof'] = [roof]
        parts['sunroof_glass'] = [glass]
        parts['badge_rs'] = [build_rs_badge([o for o in parts['grille'] if o.name.startswith('slats:')])]
        parts['splitter'] = [build_splitter(join(parts['bumper_front'], 'bumper_front:tmp'), 41)]
        parts['bumper_front'] = [bpy.data.objects['bumper_front:tmp']]
    else:
        # the roof keeps its opening at every level; the glass is a flat lid
        roof = join(parts['roof'], 'roof:tmp')
        parts['sunroof_glass'] = [cut_sunroof(roof)]
        parts['roof'] = [roof]
        if lod == 1:
            parts['splitter'] = [build_splitter(join(parts['bumper_front'], 'bumper_front:tmp'), 13)]
            parts['bumper_front'] = [bpy.data.objects['bumper_front:tmp']]
    if lod == 0:
        # the model has no roof lining: from the driver's seat the underside of the roof panel would show as carbon.
        # A copy of the (already cut) roof panel, dropped 2 cm, is the headliner.
        liner = dup(parts['roof'][0], 'headliner')
        liner.data.transform(Matrix.Translation((0, 0, -0.02)))
        set_mat(liner, 'interior')
        parts['cabin'].append(liner)
    for p in ('hood', 'roof'):
        for o in parts[p]:
            carbon_uv(o)
    # plates: front between the grille and the lower intake, rear in the tailgate recess
    g0 = bounds(src['gum00'].data)[0][2]
    l1 = bounds(src['body12'].data)[1][2]
    parts['plate_front'] = [build_plate('plate_front', parts['bumper_front'], (g0 + l1) / 2 - 0.05, 1)]
    b10 = bounds(src['body10'].data)
    parts['plate_rear'] = [build_plate('plate_rear', parts['boot'], float(b10[0][2] + b10[1][2]) / 2 - 0.02, -1)]

    root = empty('octavia')
    body = empty('body', root, (0, 0, -ride_drop), Matrix.Rotation(ride_pitch, 4, 'X').to_quaternion())
    counts = {}
    if lod == 0:
        for part, objs in parts.items():
            if part == 'steering_wheel':
                continue
            o = join(objs, part)
            counts[part] = tri_count(o.data)
            parent_to(o, body, Matrix.Identity(4))      # the body node carries the lowering
        sw = join(parts['steering_wheel'], 'steering_wheel_mesh')
        c, axis = steering_pivot(sw)
        piv = empty('steering_wheel', body, c, Vector((0, 0, 1)).rotation_difference(axis))
        counts['steering_wheel'] = tri_count(sw.data)
        parent_to(sw, piv, Matrix.Translation(c) @ Vector((0, 0, 1)).rotation_difference(axis).to_matrix().to_4x4())
    else:
        o = join([x for objs in parts.values() for x in objs], 'body_mesh')
        counts['body'] = tri_count(o.data)
        parent_to(o, body, Matrix.Identity(4))
    for k in range(4):
        piv = empty(WHEEL_NAMES[k], root, tyres[k]['hub'])
        s, b = build_wheel(k, lod)
        counts[WHEEL_NAMES[k]] = tri_count(s.data) + (tri_count(b.data) if b else 0)
        parent_to(s, piv)
        if b is not None:
            parent_to(b, piv)
    return root, counts


def collider_hulls(root):
    """Two convex hulls from the finished shape: everything up to the window line, and the cabin above it.
    Mirrors, aerial and wipers are left out so the car is not wider or taller to the world than its body."""
    belt = float(bounds(src['d_glass00'].data)[0][2]) + 0.02
    lower, upper = [], []
    for n in ('body00', 'body02', 'body05', 'body06', 'body07', 'body08', 'body09', 'body10', 'body11', 'body15', 'black04'):
        a = coords(src[n].data)
        lower.append(a[a[:, 2] <= belt])
    for n in ('body01', 'd_glass00', 'd_glass01', 'd_glass02', 'body06', 'body07'):
        a = coords(src[n].data)
        upper.append(a[a[:, 2] >= belt - 0.03])
    out = []
    for name, pts in (('collider_lower', np.concatenate(lower)), ('collider_upper', np.concatenate(upper))):
        pts = pts[::max(1, len(pts) // 6000)]
        bm = bmesh.new()
        for p in pts:
            bm.verts.new(p)
        res = bmesh.ops.convex_hull(bm, input=bm.verts)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        o = new_obj(name, me)
        m = o.modifiers.new('collapse', 'DECIMATE')
        m.ratio = min(1.0, 110 / max(1, tri_count(me)))
        apply_mod(o, m)
        set_mat(o, 'collider')
        o.parent = [c for c in root.children if c.name.startswith('body')][0]
        o.matrix_parent_inverse = Matrix.Identity(4)
        out.append(o)
    return out


def select_tree(root):
    deselect_all()

    def rec(o):
        o.select_set(True)
        for c in o.children:
            rec(c)
    rec(root)
    bpy.context.view_layer.objects.active = root


def tree_names(root, suffix):
    def rec(o):
        o.name = o.name.split('.')[0]
        for c in o.children:
            rec(c)
    rec(root)


report = {
    'source': {'file': os.path.basename(SRC), 'triangles': int(sum(source_tris.values())), 'meshes': len(src)},
    'scale': scale, 'length': REAL_LENGTH, 'rideDrop': ride_drop, 'dropFront': drop_front, 'dropRear': drop_rear, 'archGaps': gaps,
    'wheelRadius': R, 'wheelbase': float(tyres[0]['hub'].y - tyres[2]['hub'].y), 'trackFront': float(tyres[1]['hub'].x - tyres[0]['hub'].x),
    'trackRear': float(tyres[3]['hub'].x - tyres[2]['hub'].x), 'tyreWidth': float(tyres[0]['width']),
    'unidentified': unidentified, 'lods': [], 'parts': [], 'wheelParts': [],
}
os.makedirs(OUT, exist_ok=True)
for lod in range(3):
    root, counts = assemble(lod)
    root['lod'] = lod
    root['wheelRadius'] = R
    root['rideDrop'] = ride_drop
    root['tyreWidth'] = float(tyres[0]['width'])
    if lod == 2:
        collider_hulls(root)
    bpy.context.view_layer.update()
    select_tree(root)
    path = os.path.join(OUT, f'octavia-lod{lod}.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
                              export_extras=True, export_materials='EXPORT', export_normals=True, export_texcoords=True,
                              export_animations=False, export_cameras=False, export_lights=False)
    total = int(sum(counts.values()))
    report['lods'].append({'lod': lod, 'triangles': total, 'parts': {k: int(v) for k, v in sorted(counts.items())}})
    print(f'[car] LOD{lod}: {total} triangles -> {path}')
    # clear this level out of the scene before building the next (names must stay free)

    def rec(o):
        for c in list(o.children):
            rec(c)
        if o.type == 'MESH':
            kill(o)
        else:
            bpy.data.objects.remove(o, do_unlink=True)
    rec(root)

for n in sorted(T):
    part, material, targets, flags, why = T[n]
    report['parts'].append({'source': n, 'sourceMaterial': source_mat[n], 'sourceTriangles': int(source_tris[n]), 'part': part + ('_l/_r' if flags else ''), 'material': material,
                            'kept': [int(lod_tris[i].get(n, 0)) for i in range(3)], 'why': why})
for (n, row, spins) in wheel_parts[0]:
    report['wheelParts'].append({'source': n, 'sourceMaterial': row[0], 'sourceTriangles': int(row[1]), 'role': row[2], 'material': row[3], 'spins': bool(spins),
                                 'kept': [int(wheel_tris[i].get(n, 0)) for i in range(3)]})
with open(os.path.join(OUT, 'report.json'), 'w') as f:
    json.dump(report, f, indent=1)
print('[car] done')
