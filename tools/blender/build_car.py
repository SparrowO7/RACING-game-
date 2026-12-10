# NEON STREET RUN hero car: run with
#   blender --background --python tools/blender/build_car.py
# Builds the body shell (no wheels; the game keeps its own rolling wheels), exports
# assets/car_body.glb, saves assets/car.blend and renders preview PNGs.
# Game space: metres, +Y up, +Z forward. P() maps that into Blender (forward = -Y),
# so the glTF exporter's Y-up conversion lands the car facing +Z in three.js.
import bpy, bmesh, math, os, sys
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'assets')
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

L, HW, Y, R = 4.5, 0.97, 0.52, 0.46
AXLES = (-1.50, 1.48)            # rear, front: trackWidth 1.02 * (-1.47, 1.45)


def P(x, y, z):
    return (x, -z, y)


def clamp(v, a=0.0, b=1.0):
    return max(a, min(b, v))


def smooth(t):
    t = clamp(t)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


# ---------- materials ----------
def mat(name, color, metal=0.0, rough=0.5, coat=0.0, emit=None, strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Roughness'].default_value = rough
    if coat and 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = coat
        bsdf.inputs['Coat Roughness'].default_value = 0.05
    if emit:
        bsdf.inputs['Emission Color'].default_value = (*emit, 1)
        bsdf.inputs['Emission Strength'].default_value = strength
    return m


M = {
    'Paint': mat('Paint', (0.80, 0.02, 0.10), 0.55, 0.22, coat=1.0),
    'Glass': mat('Glass', (0.01, 0.02, 0.025), 0.4, 0.04, coat=1.0),
    'Trim': mat('Trim', (0.012, 0.013, 0.015), 0.1, 0.45),
    'Carbon': mat('Carbon', (0.02, 0.022, 0.026), 0.35, 0.3, coat=0.8),
    'Chrome': mat('Chrome', (0.9, 0.9, 0.92), 1.0, 0.08),
    'LampGlass': mat('LampGlass', (0.02, 0.025, 0.03), 0.6, 0.05, coat=1.0),
    'HeadLamp': mat('HeadLamp', (0.9, 0.97, 1.0), 0, 0.2, emit=(0.75, 0.92, 1.0), strength=12),
    'TailLamp': mat('TailLamp', (1.0, 0.05, 0.08), 0, 0.3, emit=(1.0, 0.02, 0.06), strength=10),
}

parts = []          # exported objects


def link(obj, export=True):
    bpy.context.collection.objects.link(obj)
    if export:
        parts.append(obj)
    return obj


# ---------- lofted body ----------
def flare(z):
    return max(smooth(1 - abs(z - a) / 0.78) for a in AXLES)


def deck(z):
    f, r = clamp(z / (L / 2)), clamp(-z / (L / 2))
    return Y + 0.40 - 0.31 * f ** 1.9 - 0.04 * r ** 4 + 0.05 * clamp(-z / 1.2) * (1 - r ** 6)


def roof(z):
    peak = Y + 0.80
    if z > 0.05:            # windscreen falls to the scuttle at z=0.78
        return lerp(peak, deck(z), smooth((z - 0.05) / 0.73) ** 0.9)
    if z < -0.50:           # fastback to the deck lid at z=-1.30
        return lerp(peak, deck(z), ((-0.50 - z) / 0.80) ** 1.15 if z > -1.30 else 1)
    return peak


def half_ring(z):
    e = abs(z / (L / 2)) ** 5
    if z > 0:               # sharper, wedge-like nose instead of a rounded bulb
        e = (z / (L / 2)) ** 3.2
    w = HW * (1 - e * (0.26 if z > 0 else 0.18)) + 0.13 * flare(z)
    bot = 0.20 + (0.06 if z > 0 else 0.10) * e
    d = deck(z)
    sh = d + (0.25 if z > 0 else 0.16) * flare(z)   # taller front fenders over the low nose
    rf = max(roof(z), d + 0.02)
    c = clamp((rf - d - 0.02) / 0.10)
    return [
        (0.0, bot), (w * 0.84, bot), (w * 0.97, bot + 0.06), (w, bot + 0.24),
        (w, sh - 0.15), (w * 0.975, sh - 0.04), (w * 0.88, sh), (w * 0.80, d + 0.03 * flare(z) + 0.005),
        (lerp(w * 0.40, 0.73, c), d + 0.012), (lerp(w * 0.18, 0.57, c), rf - 0.035 * c),
        (0.0, rf),
    ], c


def build_body():
    N = 60
    zs = [-L / 2 + L * i / N for i in range(N + 1)]
    bm = bmesh.new()
    rings, cab = [], []
    for z in zs:
        half, c = half_ring(z)
        pts = half + [(-x, y) for (x, y) in reversed(half[1:-1])]
        rings.append([bm.verts.new(P(x, y, z)) for (x, y) in pts])
        cab.append(c)
    K = len(rings[0])
    mats = ['Paint', 'Glass', 'Trim']
    for i in range(N):
        zm = (zs[i] + zs[i + 1]) / 2
        cabin = min(cab[i], cab[i + 1]) > 0.55
        for j in range(K):
            jn = (j + 1) % K
            f = bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][jn], rings[i][jn]))
            band = min(j, K - 1 - j) if j < K - 1 else 0     # mirrored band index
            band = j if j <= 10 else K - 1 - jn
            name = 'Paint'
            if band == 0:
                name = 'Trim'
            elif cabin and band == 8 and -1.12 < zm < 0.62:
                name = 'Glass'                                 # side windows
            elif cabin and band == 9 and (zm > 0.12 or zm < -0.58):
                name = 'Glass'                                 # wind- and rear screen
            f.material_index = mats.index(name)
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('Body')
    bm.to_mesh(me)
    bm.free()
    for n in mats:
        me.materials.append(M[n])
    ob = link(bpy.data.objects.new('Body', me))
    sub = ob.modifiers.new('Sub', 'SUBSURF')
    sub.levels = sub.render_levels = 2
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier='Sub')
    # Wheel openings: boolean out a cylinder per axle.
    for a, sx in [(a, sx) for a in AXLES for sx in (-1, 1)]:
        bpy.ops.mesh.primitive_cylinder_add(radius=R + 0.06, depth=0.8, vertices=64,
                                            location=P(sx * 1.10, R, a), rotation=(0, math.pi / 2, 0))
        cut = bpy.context.active_object
        b = ob.modifiers.new('Arch', 'BOOLEAN')
        b.operation, b.object, b.solver = 'DIFFERENCE', cut, 'EXACT'
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.modifier_apply(modifier='Arch')
        bpy.data.objects.remove(cut)
    for p in me.polygons:
        p.use_smooth = True
    return ob


body = build_body()


# ---------- details ----------
def cube(name, m, loc, size, bevel=0.01, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=P(*loc))
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = (size[0], size[2], size[1])
    ob.rotation_euler = rot
    bpy.ops.object.transform_apply(scale=True, rotation=True)
    if bevel:
        bv = ob.modifiers.new('B', 'BEVEL')
        bv.width, bv.segments = bevel, 3
        bpy.ops.object.modifier_apply(modifier='B')
    ob.data.materials.append(M[m])
    bpy.context.collection.objects.unlink(ob)
    return link(ob)


def cyl(name, m, loc, r, depth, axis='z', verts=32):
    rot = {'z': (math.pi / 2, 0, 0), 'x': (0, math.pi / 2, 0), 'y': (0, 0, 0)}[axis]
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, vertices=verts, location=P(*loc), rotation=rot)
    ob = bpy.context.active_object
    ob.name = name
    ob.data.materials.append(M[m])
    bpy.context.collection.objects.unlink(ob)
    return link(ob)


zf, zr = L / 2, -L / 2
hy = deck(zf - 0.25) - 0.07
for s in (-1, 1):
    # headlamp: glass housing + bright LED strip
    cube('HeadHousing', 'LampGlass', (s * 0.62, hy, zf - 0.20), (0.40, 0.07, 0.22), 0.02, rot=(0.25, 0, 0))
    cube('HeadLED', 'HeadLamp', (s * 0.62, hy + 0.012, zf - 0.11), (0.36, 0.018, 0.04), 0.005)
    # tail lamps: full-width-ish bar halves
    cube('TailLED', 'TailLamp', (s * 0.46, Y + 0.27, zr - 0.02), (0.56, 0.05, 0.10), 0.008)
    cube('TailHousing', 'LampGlass', (s * 0.46, Y + 0.27, zr - 0.005), (0.62, 0.10, 0.10), 0.015)
    # side intakes ahead of the rear wheels + carbon blade
    cube('SideIntake', 'Trim', (s * 0.95, Y + 0.12, -0.70), (0.10, 0.20, 0.42), 0.03, rot=(0, 0, 0))
    cube('IntakeBlade', 'Carbon', (s * 1.00, Y + 0.02, -0.55), (0.03, 0.04, 0.70), 0.008)
    # hood vents
    cube('HoodVent', 'Trim', (s * 0.32, deck(1.35) + 0.005, 1.35), (0.26, 0.03, 0.34), 0.012)
    # mirrors
    cube('Mirror', 'Paint', (s * 0.99, Y + 0.45, 0.52), (0.17, 0.085, 0.12), 0.03)
    cube('MirrorGlass', 'Chrome', (s * 0.99, Y + 0.45, 0.455), (0.14, 0.065, 0.01), 0.0)
    cube('MirrorArm', 'Trim', (s * 0.85, Y + 0.41, 0.55), (0.16, 0.05, 0.05), 0.01)
    # exhausts
    cyl('Exhaust', 'Chrome', (s * 0.42, 0.33, zr + 0.02), 0.055, 0.18, 'y')
    # side skirt
    cube('Skirt', 'Carbon', (s * 1.05, 0.25, 0.0), (0.05, 0.06, 1.85), 0.01)
    # wing uprights
    cube('WingPost', 'Carbon', (s * 0.55, Y + 0.48, zr + 0.32), (0.04, 0.20, 0.14), 0.006)
for a in AXLES:
    for s in (-1, 1):
        cyl('ArchLiner', 'Trim', (s * 0.70, R + 0.01, a), R + 0.06, 0.02, 'x', 48)
cube('TailBar', 'TailLamp', (0, Y + 0.27, zr - 0.02), (0.40, 0.025, 0.06), 0.004)
cube('TailPanel', 'LampGlass', (0, Y + 0.27, zr - 0.008), (1.50, 0.12, 0.06), 0.01)
cube('Grille', 'Trim', (0, 0.42, zf - 0.04), (1.10, 0.16, 0.08), 0.03)
cube('Splitter', 'Carbon', (0, 0.22, zf - 0.02), (1.70, 0.03, 0.22), 0.01)
cube('Diffuser', 'Carbon', (0, 0.27, zr + 0.05), (1.40, 0.10, 0.20), 0.01)
cube('Wing', 'Carbon', (0, Y + 0.59, zr + 0.30), (1.70, 0.035, 0.30), 0.012, rot=(-0.10, 0, 0))
for s in (-1, 1):
    cube('Endplate', 'Carbon', (s * 0.86, Y + 0.56, zr + 0.30), (0.02, 0.14, 0.34), 0.005)

# ---------- export ----------
for o in bpy.data.objects:
    o.select_set(o in parts)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
body.name = 'CarBody'
bpy.ops.object.shade_auto_smooth(angle=0.6) if hasattr(bpy.ops.object, 'shade_auto_smooth') else None
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'car_body.glb'), export_format='GLB',
                          use_selection=True, export_apply=True, export_yup=True)
print('TRIS', sum(len(p.vertices) - 2 for p in body.data.polygons))

# ---------- display wheels (preview only; NOT in the GLB, the game rolls its own) ----------
Rubber = mat('Rubber', (0.015, 0.015, 0.017), 0.0, 0.75)
Rim = mat('Rim', (0.85, 0.86, 0.88), 0.8, 0.28)
Disc = mat('Disc', (0.35, 0.35, 0.36), 1.0, 0.4)
Caliper = mat('Caliper', (0.95, 0.75, 0.05), 0.2, 0.35)


def wpart(m, loc, r, depth, verts=48, bevel=0.0):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, vertices=verts, location=P(*loc),
                                        rotation=(0, math.pi / 2, 0))
    ob = bpy.context.active_object
    ob.data.materials.append(m)
    if bevel:
        bv = ob.modifiers.new('B', 'BEVEL')
        bv.width, bv.segments = bevel, 4
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


for a in AXLES:
    for s in (-1, 1):
        x = s * 0.90
        wpart(Rubber, (x, R, a), R, 0.27, 64, bevel=0.06)                 # tyre
        wpart(Disc, (x + s * 0.140, R, a), 0.31, 0.012, 64)               # dark rim barrel face
        wpart(Rim, (x + s * 0.150, R, a), 0.33, 0.02, 64)                 # rim lip
        wpart(Rubber, (x + s * 0.152, R, a), 0.30, 0.022, 64)             # rim well (dark)
        wpart(Rim, (x + s * 0.170, R, a), 0.06, 0.03, 24)                 # hub cap
        for k in range(5):                                                # 10-arm spokes
            ang = k * 2 * math.pi / 5
            bpy.ops.mesh.primitive_cube_add(size=1, location=P(x + s * 0.165, R, a),
                                            rotation=(ang, 0, 0))
            sp = bpy.context.active_object
            sp.scale = (0.02, 0.05, 0.60)
            sp.data.materials.append(Rim)
        bpy.ops.mesh.primitive_cube_add(size=1, location=P(x + s * 0.158, R + 0.20, a - 0.10))
        cal = bpy.context.active_object                                   # caliper peeking
        cal.scale = (0.01, 0.07, 0.10)
        cal.data.materials.append(Caliper)

# ---------- preview renders ----------
world = bpy.data.worlds.new('W')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.09, 0.10, 0.13, 1)
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0))
floor = bpy.context.active_object
floor.data.materials.append(mat('Floor', (0.03, 0.03, 0.035), 0.2, 0.35))
for loc, e, c in [((4, 3, 5), 600, (1, 0.95, 0.9)), ((-5, -2, 3), 400, (0.5, 0.7, 1)), ((0, 6, 2), 300, (1, 0.3, 0.5))]:
    ld = bpy.data.lights.new('A', 'AREA')
    ld.energy, ld.size, ld.color = e, 3, c
    lo = bpy.data.objects.new('A', ld)
    lo.location = loc
    lo.rotation_euler = (Vector((0, 0, 0.5)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(lo)
cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
cam.data.lens = 50
scene.collection.objects.link(cam)
scene.camera = cam
scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
scene.render.resolution_x, scene.render.resolution_y = 1280, 720
for name, loc in [('front34', (5.2, -5.6, 1.9)), ('rear34', (-5.0, 5.4, 2.2)), ('side', (8.5, 0, 1.0))]:
    cam.location = loc
    cam.rotation_euler = (Vector((0, 0, 0.6)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = os.path.join(OUT, 'preview_' + name + '.png')
    bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'car.blend'))
print('DONE')
