# NEON STREET RUN — per-car hero bodies. Run inside Blender (bridge or --python):
#   exec(open(build_cars.py).read(), g); g['build']('apex'); g['export']('apex')
# Game space: +z = front, y up, ground y=0, wheel centres at (±track, R, ±L*.30).
# Blender space: P(x,y,z) = (x+DX, -z, y); glTF export (+Y up) maps it back exactly.
import bpy, math, bmesh
from mathutils import Euler

ASSETS = r"C:\Users\Harsh Tiwari\neon-street-run\assets"

def clamp(v, a=0.0, b=1.0): return max(a, min(b, v))
def lerp(a, b, t): return a + (b - a) * t
def smooth(t): t = clamp(t); return t * t * (3 - 2 * t)

def pchip(pts):
    """Monotone cubic through [(z, v)] sorted by z; flat outside the range."""
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]; n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0: m[i] = 0.0
        else:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    def f(x):
        if x <= xs[0]: return ys[0]
        if x >= xs[-1]: return ys[-1]
        i = 0
        while xs[i + 1] < x: i += 1
        t = (x - xs[i]) / h[i]; t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
                + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1])
    return f

# ---------------------------------------------------------------- materials
def mat(name, color, metal=0.0, rough=0.5, coat=0.0, emit=None, strength=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)  # name = Base.carid
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    b.inputs['Coat Weight'].default_value = coat
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = strength
    return m

def materials(paint, accent, tag=""):
    return {
        'paint': mat('Paint' + tag, paint, .55, .22, 1),
        'glass': mat('Glass' + tag, (.01, .02, .025), .4, .04, 1),
        'trim': mat('Trim' + tag, (.012, .013, .015), .1, .45),
        'carbon': mat('Carbon' + tag, (.02, .022, .026), .35, .3, .8),
        'chrome': mat('Chrome' + tag, (.9, .9, .92), 1, .08),
        'lens': mat('LampGlass' + tag, (.02, .025, .03), .6, .05, 1),
        'head': mat('HeadLamp' + tag, (.9, .95, 1), 0, .2, 0, (.75, .92, 1), 12),
        'tail': mat('TailLamp' + tag, (.6, 0, .02), 0, .3, 0, (1, .02, .06), 10),
        'accent': mat('Accent' + tag, accent, 0, .3, 0, accent, 8),
    }

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((v / 12.92) if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in c)

# ---------------------------------------------------------------- scene helpers
CTX = {'dx': 0.0, 'coll': None}

def P(x, y, z): return (x + CTX['dx'], -z, y)

def link(o):
    for c in o.users_collection: c.objects.unlink(o)
    CTX['coll'].objects.link(o)
    return o

def new_mesh_obj(name, verts, faces, mats, face_mats=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    for m in mats: me.materials.append(m)
    if face_mats:
        for p, i in zip(me.polygons, face_mats): p.material_index = i
    me.update()
    o = bpy.data.objects.new(name, me)
    CTX['coll'].objects.link(o)
    return o

def _obj_from_bm(name, bm, m):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    me.materials.append(m)
    o = bpy.data.objects.new(name, me); CTX['coll'].objects.link(o)
    return o

def cube(name, m, loc, size, bevel=.01, rot=(0, 0, 0)):
    """loc/size/rot in game space (rot = rotation about game x, y, z)."""
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=(size[0], size[2], size[1]), verts=bm.verts)  # bake size: bevel stays even
    o = _obj_from_bm(name, bm, m)
    o.location = P(*loc)
    o.rotation_euler = Euler((rot[0], -rot[2], rot[1]), 'XYZ')
    bevel = min(bevel, min(size) * .45)
    if bevel > .0005:
        b = o.modifiers.new('bev', 'BEVEL'); b.width = bevel; b.segments = 2
        b.limit_method = 'ANGLE'
    return o

def cyl(name, m, loc, r, depth, axis='z', verts=24, r2=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=verts, radius1=r,
                          radius2=r if r2 is None else r2, depth=depth)
    o = _obj_from_bm(name, bm, m)
    for p in o.data.polygons: p.use_smooth = True
    o.location = P(*loc)
    # game z is blender -y; game x is blender x; game y is blender z
    o.rotation_euler = {'z': (-math.pi / 2, 0, 0), 'x': (0, math.pi / 2, 0), 'y': (0, 0, 0)}[axis]
    return o

def tube(name, m, xc, yc, prof, sides=20, sx=1.0, cap=True):
    """Round tube along game z. prof = [(z, r)] rear->front; sx squashes x."""
    verts, faces = [], []
    for (z, r) in prof:
        for k in range(sides):
            a = 2 * math.pi * k / sides
            verts.append(P(xc + math.cos(a) * r * sx, yc + math.sin(a) * r, z))
    for i in range(len(prof) - 1):
        for k in range(sides):
            a, b = i * sides + k, i * sides + (k + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    if cap:
        faces.append(tuple(range(sides))[::-1])
        faces.append(tuple(range((len(prof) - 1) * sides, len(prof) * sides)))
    o = new_mesh_obj(name, verts, faces, [m])
    for p in o.data.polygons: p.use_smooth = True
    return o

# ---------------------------------------------------------------- per-car shapes
# width = base half width (before arch flare); flare tops it up near the axles to
# cover the tyres; deck = beltline/hood/deck height; roof = cabin top (cabin exists
# where roof > deck); gh = glasshouse half width at the belt / at the roof.
SPEC = {
  'apex': dict(dx=-5.4, zf=2.35, zr=-2.35, R=.45, track=1.06, axles=(-1.41, 1.41),
    paint='22e3ff', accent='ff2d6b',
    width=[(-2.35, .84), (-2.05, .93), (-1.2, .97), (1.2, .96), (1.95, .86), (2.35, .62)],
    bot=[(-2.35, .30), (-2.0, .19), (1.9, .16), (2.35, .22)],
    deck=[(-2.35, .74), (-2.0, .84), (-1.2, .86), (-.2, .84), (.9, .76), (1.8, .60), (2.35, .44)],
    roof=[(-1.75, .80), (-1.2, .98), (-.5, 1.15), (.1, 1.19), (.55, 1.08), (1.05, .78), (1.3, .70)],
    flare=.22, flare_w=.82, shoulder=.20, gh=(.72, .50),
    side_glass=(-.95, .72), screen=.22, rear_glass=-.62),
  'torrent': dict(dx=-1.8, zf=2.48, zr=-2.48, R=.50, track=1.08, axles=(-1.47, 1.47),
    paint='ffd23f', accent='ff8a1f',
    width=[(-2.48, .92), (-2.2, .99), (-1.2, 1.0), (1.4, 1.0), (2.2, .97), (2.48, .90)],
    bot=[(-2.48, .36), (-2.2, .27), (2.1, .25), (2.48, .34)],
    deck=[(-2.48, .92), (-2.25, .98), (-1.5, .97), (-.6, .95), (.4, .94), (1.6, .90), (2.3, .86), (2.48, .78)],
    roof=[(-1.75, .95), (-1.35, 1.14), (-.85, 1.36), (-.35, 1.43), (.05, 1.40), (.55, 1.05), (.85, .92)],
    flare=.20, flare_w=.85, shoulder=.14, gh=(.76, .56),
    side_glass=(-1.25, .30), screen=.0, rear_glass=-.80),
  'drifter': dict(dx=1.8, zf=2.2, zr=-2.2, R=.45, track=1.0, axles=(-1.32, 1.32),
    paint='f2f4f8', accent='22e3ff',
    width=[(-2.2, .86), (-1.9, .91), (-1.0, .92), (1.2, .92), (1.95, .88), (2.2, .80)],
    bot=[(-2.2, .40), (-1.9, .33), (1.85, .32), (2.2, .40)],
    deck=[(-2.2, .98), (-2.0, 1.00), (-1.0, 1.0), (.2, .99), (.8, .95), (1.7, .84), (2.2, .72)],
    roof=[(-2.12, 1.00), (-2.0, 1.40), (-1.75, 1.56), (-.9, 1.60), (.1, 1.60), (.5, 1.46), (1.0, 1.02), (1.15, .96)],
    flare=.20, flare_w=.74, shoulder=.10, gh=(.74, .62), boxy=True,
    side_glass=(-1.85, .55), screen=.45, rear_glass=-1.85),
  'vector': dict(dx=5.4, zf=2.3, zr=-2.3, R=.46, track=None, axles=(-1.35, 1.35),
    paint='ff2d6b', accent='22e3ff',
    width=[(-2.3, .52), (-1.9, .70), (-1.0, .78), (.6, .76), (1.6, .62), (2.3, .30)],
    bot=[(-2.3, .48), (-1.8, .40), (1.8, .40), (2.3, .50)],
    deck=[(-2.3, .80), (-1.8, .88), (-1.0, .90), (.1, .86), (1.1, .76), (1.9, .62), (2.3, .54)],
    roof=[(-1.6, .86), (-1.0, 1.06), (-.3, 1.24), (.3, 1.25), (.9, 1.04), (1.4, .80)],
    flare=0.0, flare_w=.8, shoulder=0.0, gh=(.56, .34),
    side_glass=(-1.1, 1.2), screen=-1.1, rear_glass=-1.2, canopy=True),
}

def profiles(S):
    S['f_w'], S['f_bot'] = pchip(S['width']), pchip(S['bot'])
    S['f_deck'], S['f_roof'] = pchip(S['deck']), pchip(S['roof'])
    r0, r1 = S['roof'][0][0], S['roof'][-1][0]
    S['f_roofv'] = lambda z: S['f_roof'](z) if r0 < z < r1 else -9

def flare(S, z):
    return max(smooth(1 - abs(z - a) / S['flare_w']) for a in S['axles'])

def half_ring(S, z):
    fl = flare(S, z)
    w = S['f_w'](z) + S['flare'] * fl
    bot = S['f_bot'](z)
    d = S['f_deck'](z)
    sh = d + S['shoulder'] * fl
    rf = max(S['f_roofv'](z), d + .02)
    c = clamp((rf - d - .02) / .10)
    gb, gt = S['gh']
    if S.get('boxy'):   # rally hatch: flat sides, crisp shoulder, upright glass
        pts = [(0, bot), (w * .90, bot), (w * .985, bot + .04), (w, bot + .16),
               (w, max(sh - .10, bot + .20)), (w * .99, sh - .03), (w * .93, sh), (w * .86, d + .01),
               (lerp(w * .5, gb, c), d + .012), (lerp(w * .3, gt, c), rf - .025 * c), (0, rf)]
    else:
        y4 = max(sh - .15, bot + .26)
        pts = [(0, bot), (w * .84, bot), (w * .97, bot + .06), (w, bot + .24),
               (w, y4), (w * .975, max(sh - .04, y4 + .02)), (w * .88, sh), (w * .80, d + .03 * fl + .005),
               (lerp(w * .40, gb, c), d + .012), (lerp(w * .18, gt, c), rf - .035 * c), (0, rf)]
    return pts, c

def body_loft(S, M, N=72):
    zs = [S['zr'] + (S['zf'] - S['zr']) * (1 - math.cos(math.pi * t / (N - 1))) / 2 for t in range(N)]
    verts, faces, fm, cabs = [], [], [], []
    for z in zs:
        half, c = half_ring(S, z)
        ring = half + [(-x, y) for (x, y) in reversed(half[1:-1])]
        K = len(ring)
        for (x, y) in ring: verts.append(P(x, y, z))
        cabs.append(c)
    hidx = lambda i: i if i <= 10 else K - i
    order = ['paint', 'glass', 'trim', 'carbon']
    for i in range(N - 1):
        zm = (zs[i] + zs[i + 1]) / 2; cab = min(cabs[i], cabs[i + 1])
        for j in range(K):
            a, b = i * K + j, i * K + (j + 1) % K
            faces.append((a, b, b + K, a + K))
            band = min(hidx(j), hidx((j + 1) % K))
            m = 'paint'
            if band == 0: m = 'trim'
            elif band == 1: m = 'carbon'
            elif band == 8 and cab > .55 and S['side_glass'][0] < zm < S['side_glass'][1]: m = 'glass'
            elif band in (8, 9) and cab > .35 and (zm > S['screen'] or zm < S['rear_glass']): m = 'glass'
            if S.get('canopy') and band in (8, 9) and cab > .3: m = 'glass'
            fm.append(order.index(m))
    faces.append(tuple(range(K))[::-1]); fm.append(0)
    faces.append(tuple(range((N - 1) * K, N * K))); fm.append(0)
    o = new_mesh_obj('Body', verts, faces, [M[k] for k in order], fm)
    for p in o.data.polygons: p.use_smooth = True
    sub = o.modifiers.new('sub', 'SUBSURF'); sub.levels = sub.render_levels = 2
    apply_mods(o)
    return o

def apply_mods(o):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    old = o.data; o.modifiers.clear(); o.data = me
    if old.users == 0: bpy.data.meshes.remove(old)

def cut_arches(S, M, body):
    if not S['track']: return
    for a in S['axles']:
        for s in (-1, 1):
            k = cyl('ArchCut', M['trim'], (s * (S['track'] + .38), S['R'], a), S['R'] + .07, 1.0, 'x', 64)
            bo = body.modifiers.new('arch', 'BOOLEAN'); bo.operation = 'DIFFERENCE'
            bo.solver = 'EXACT'; bo.object = k; bo.material_mode = 'TRANSFER'
            apply_mods(body)
            bpy.data.objects.remove(k, do_unlink=True)

# ---------------------------------------------------------------- detail helpers
def deck_at(S, z):
    d = S['f_deck'](z); s = (S['f_deck'](z + .04) - S['f_deck'](z - .04)) / .08
    return d, -math.atan(s)

def wid(S, z): return S['f_w'](z) + S['flare'] * flare(S, z)

def mirror(name, M, S, x, y, z):
    for s in (-1, 1):
        cube(name + 'Arm', M['carbon'], (s * (x - .06), y - .02, z), (.12, .03, .05), .008)
        cube(name, M['paint'], (s * x, y, z - .02), (.11, .085, .13), .03, (0, s * .25, 0))
        cube(name + 'Glass', M['glass'], (s * x, y, z - .09), (.09, .065, .01), .004, (0, s * .25, 0))

def side_skirt(S, M, h=.09):
    a, b = S['axles']
    for s in (-1, 1):
        zm = (a + b) / 2; L = (b - a) - 2 * S['R'] - .2
        x = s * (wid(S, zm) - .02)
        cube('Skirt', M['carbon'], (x, S['f_bot'](zm) + .03, zm), (.08, h, L), .02)

def splitter(S, M, depth=.34, w=None):
    z = S['zf'] - .12; w = w or S['f_w'](z) * 2 * .96
    cube('Splitter', M['carbon'], (0, S['f_bot'](z) - .025, z + .06), (w, .035, depth), .01)

def diffuser(S, M, fins=5):
    z = S['zr'] + .18; y = S['f_bot'](z) + .03; w = S['f_w'](z) * 2 * .82
    cube('Diffuser', M['carbon'], (0, y, z), (w, .05, .44), .01, (.18, 0, 0))
    for i in range(fins):
        x = (i - (fins - 1) / 2) * w / fins
        cube('Fin', M['carbon'], (x, y + .07, z - .04), (.02, .13, .40), .004, (.18, 0, 0))

def wing(S, M, z, y, span, chord=.30, upright_h=.30, endplate=True, swan=False):
    cube('Wing', M['carbon'], (0, y, z), (span, .035, chord), .012, (.10, 0, 0))
    cube('WingFlap', M['carbon'], (0, y + .05, z - chord * .42), (span * .98, .025, .12), .008, (.45, 0, 0))
    if endplate:
        for s in (-1, 1):
            cube('Endplate', M['carbon'], (s * span / 2, y + .02, z - .02), (.02, .20, chord + .12), .01)
    for s in (-1, 1):
        cube('Upright', M['carbon'], (s * span * .30, y - upright_h / 2 - .02, z + (.06 if swan else -.02)),
             (.035, upright_h, .12), .008, (.25 if swan else 0, 0, 0))

def exhaust(S, M, x, y, r=.05, depth=.22):
    z = S['zr'] + .02
    tube('Exhaust', M['chrome'], x, y, [(z - .02, r), (z + depth, r)], 16)
    tube('ExhaustIn', M['trim'], x, y, [(z - .025, r * .72), (z + .05, r * .72)], 16)

# ---------------------------------------------------------------- surface placement
from mathutils import Vector, Matrix
_C = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))       # game -> blender rotation

def hit(body, x, y, z, d):
    """Ray from game point along game dir d; returns (loc, outward normal, material) in game space."""
    ok, loc, n, idx = body.ray_cast(Vector(P(x, y, z)), Vector((d[0], -d[2], d[1])))
    if not ok: return None
    g = Vector((loc[0] - CTX['dx'], loc[2], -loc[1]))
    gn = Vector((n[0], n[2], -n[1])).normalized()
    if gn.dot(Vector(d)) > 0: gn = -gn
    me = body.data
    mname = me.materials[me.polygons[idx].material_index].name
    return g, gn, mname

def front(S, b, x, y): return hit(b, x, y, S['zf'] + 1, (0, 0, -1))
def rear(S, b, x, y):  return hit(b, x, y, S['zr'] - 1, (0, 0, 1))
def top(S, b, x, z):   return hit(b, x, 3, z, (0, -1, 0))
def side(S, b, s, y, z): return hit(b, s * 3, y, z, (-s, 0, 0))

def basis(n, axis):
    """Game-space frame whose `axis` follows the surface normal n."""
    n = Vector(n).normalized(); up, fw = Vector((0, 1, 0)), Vector((0, 0, 1))
    if axis == 'z':
        if n.z < 0: n = -n
        ez = n; ex = up.cross(ez).normalized(); ey = ez.cross(ex)
    elif axis == 'y':
        if n.y < 0: n = -n
        ey = n; ex = ey.cross(fw).normalized(); ez = ex.cross(ey)
    else:
        if n.x < 0: n = -n
        ex = n; ez = ex.cross(up).normalized(); ey = ez.cross(ex)
    return ex, ey, ez

def _set_rot(o, frame):
    G = Matrix((frame[0], frame[1], frame[2])).transposed()
    o.rotation_euler = (_C @ G @ _C.transposed()).to_euler('XYZ')

def plate(name, m, h, size, axis, off=0.0, bevel=.006):
    loc, n, _ = h
    o = cube(name, m, tuple(loc + n * off), size, bevel)
    _set_rot(o, basis(n, axis))
    return o

THICK = {'x': 0, 'y': 1, 'z': 2}

def lamp(name, M, h, size, axis, kind='head', bezel='trim'):
    """Dark bezel sunk into the surface + emissive core standing just proud of it."""
    if not h: return
    t = size[THICK[axis]]
    plate(name + 'Bezel', M[bezel], h, size, axis, .2 * t, .008)
    core = [s * .82 for s in size]; core[THICK[axis]] = t * .5
    plate(name, M[kind], h, tuple(core), axis, .45 * t + .004, .004)

def disc(name, m, h, r, t, off, verts=24):
    loc, n, _ = h
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=verts, radius1=r, radius2=r, depth=t)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(-math.pi / 2, 3, 'X'))
    o = _obj_from_bm(name, bm, m)
    for p in o.data.polygons: p.use_smooth = True
    o.location = P(*(loc + n * off))
    _set_rot(o, basis(n, 'z'))
    return o

def round_lamp(name, M, h, r, t=.05, kind='head', ring='chrome'):
    if not h: return
    disc(name + 'Ring', M[ring], h, r * 1.18, t, .2 * t, 28)
    disc(name, M[kind], h, r, t * .5, .45 * t + .004, 28)

def ribbon(name, m, b, pairs, off=.004, skip_glass=True, keep=None):
    """Strip laid on the body: pairs = [((origin), (dir), (origin), (dir)), ...]."""
    verts, faces, last, n0 = [], [], False, None
    for (oa, da, ob, db) in pairs:
        ha, hb = hit(b, *oa, da), hit(b, *ob, db)
        good = ha and hb and not (skip_glass and ('Glass' in ha[2] or 'Glass' in hb[2]))
        if good and keep: good = keep(ha) and keep(hb)
        if good:
            verts += [P(*(ha[0] + ha[1] * off)), P(*(hb[0] + hb[1] * off))]
            if last:
                k = len(verts)
                faces.append((k - 4, k - 3, k - 1, k - 2))
                if n0 is None: n0 = ha[1]
        last = bool(good)
    if not faces: return None
    o = new_mesh_obj(name, verts, faces, [m])
    for p in o.data.polygons: p.use_smooth = True
    bn = Vector((n0.x, -n0.z, n0.y))                       # face the strip outwards
    if o.data.polygons[0].normal.dot(bn) < 0: o.data.flip_normals()
    return o

def top_strip(name, m, S, b, x0, x1, z0, z1, n=48, **kw):
    zs = [z0 + (z1 - z0) * i / (n - 1) for i in range(n)]
    return ribbon(name, m, b, [((x0, 3, z), (0, -1, 0), (x1, 3, z), (0, -1, 0)) for z in zs], **kw)

def side_strip(name, m, S, b, s, y0, y1, z0, z1, n=48, **kw):
    zs = [z0 + (z1 - z0) * i / (n - 1) for i in range(n)]
    return ribbon(name, m, b, [((s * 3, y0, z), (-s, 0, 0), (s * 3, y1, z), (-s, 0, 0)) for z in zs], **kw)

def exh(S, M, b, x, y, r=.055, out=.05):
    h = rear(S, b, x, y)
    z = h[0].z if h else S['zr']
    tube('Exhaust', M['chrome'], x, y, [(z - out, r), (z - out + .03, r * 1.04), (z + .28, r)], 20)
    tube('ExhaustIn', M['trim'], x, y, [(z - out - .004, r * .74), (z + .05, r * .74)], 20)

def common(S, M, b):
    splitter(S, M); diffuser(S, M); side_skirt(S, M)
    zm = S['roof'][-1][0] - .30
    mirror('Mirror', M, S, wid(S, zm) * .86 + .10, S['f_deck'](zm) + .10, zm)

# ---------------------------------------------------------------- more placement
import os

def shift(h, axis, v):
    if not h: return None
    loc = h[0].copy(); loc[THICK[axis]] += v
    return (loc, h[1], h[2])

def fake(x, y, z, n):
    return (Vector((x, y, z)), Vector(n).normalized(), '')

def front_strip(name, m, S, b, x0, x1, y0, y1, n=32, **kw):
    z = S['zf'] + 1; xs = [x0 + (x1 - x0) * i / (n - 1) for i in range(n)]
    return ribbon(name, m, b, [((x, y0, z), (0, 0, -1), (x, y1, z), (0, 0, -1)) for x in xs], **kw)

def rear_strip(name, m, S, b, x0, x1, y0, y1, n=32, **kw):
    z = S['zr'] - 1; xs = [x0 + (x1 - x0) * i / (n - 1) for i in range(n)]
    return ribbon(name, m, b, [((x, y0, z), (0, 0, 1), (x, y1, z), (0, 0, 1)) for x in xs], **kw)

def cross_strip(name, m, S, b, x0, x1, z0, z1, n=32, **kw):
    """Strip on the top surface running ACROSS the car (rays sweep x)."""
    xs = [x0 + (x1 - x0) * i / (n - 1) for i in range(n)]
    return ribbon(name, m, b, [((x, 3, z0), (0, -1, 0), (x, 3, z1), (0, -1, 0)) for x in xs], **kw)

def door_line(S, M, b, s, z, y0, y1, w=.008):
    ys = [y0 + (y1 - y0) * i / 15 for i in range(16)]
    return ribbon('DoorLine', M['trim'], b,
                  [((s * 3, y, z - w / 2), (-s, 0, 0), (s * 3, y, z + w / 2), (-s, 0, 0)) for y in ys],
                  off=.002, keep=lambda h: abs(h[0].x) > .8 * wid(S, h[0].z))

def on_side(S):
    return lambda h: abs(h[0].x) > .8 * wid(S, h[0].z)

def underglow(S, M, x, y, z0, z1):
    for s in (-1, 1):
        cube('Glow', M['accent'], (s * x, y, (z0 + z1) / 2), (.04, .012, z1 - z0), .004)

# ---------------------------------------------------------------- per-car details
def d_apex(S, M, b):
    for s in (-1, 1):
        lamp('Head', M, top(S, b, s * .50, 2.02), (.28, .05, .18), 'y')
        h = top(S, b, s * .50, 2.15)
        if h: plate('DRL', M['accent'], h, (.30, .02, .025), 'y', .022, .004)
        lamp('Tail', M, rear(S, b, s * .58, .62), (.26, .07, .04), 'z', 'tail')
        exh(S, M, b, s * .13, .42, .05)
        h = side(S, b, s, .34, 2.0)
        if h: plate('Canard', M['carbon'], h, (.18, .016, .22), 'x', .06, .004)
        h = side(S, b, s, .44, 2.05)
        if h: plate('Canard', M['carbon'], h, (.14, .016, .18), 'x', .05, .004)
        h = side(S, b, s, .55, -.75)
        if h:
            plate('Intake', M['trim'], h, (.05, .18, .46), 'x', 0, .02)
            for k in range(3): plate('IntakeVane', M['carbon'], shift(h, 'y', -.06 + .06 * k), (.07, .012, .44), 'x', .005, .003)
        h = top(S, b, s * .34, 1.15)
        if h:
            plate('Vent', M['trim'], h, (.24, .03, .32), 'y', 0, .01)
            for k in range(4): plate('VentSlat', M['carbon'], shift(h, 'z', -.12 + .08 * k), (.22, .025, .015), 'y', .012, .003)
        side_strip('Stripe', M['accent'], S, b, s, .50, .525, -1.95, 1.95, 64, off=.003, keep=on_side(S))
        door_line(S, M, b, s, .55, .34, .78); door_line(S, M, b, s, -.70, .34, .80)
    rear_strip('TailBar', M['trim'], S, b, -.74, .74, .58, .70, 40, off=.002)
    rear_strip('TailLine', M['tail'], S, b, -.70, .70, .63, .655, 40, off=.006)
    cross_strip('NoseLine', M['accent'], S, b, -.40, .40, 2.24, 2.26, 24, off=.004)
    wing(S, M, -2.0, 1.20, 1.80, .30, .38)
    underglow(S, M, .70, S['f_bot'](0) - .02, -1.0, 1.0)

def d_torrent(S, M, b):
    front_strip('Grille', M['trim'], S, b, -.78, .78, .48, .70, 40, off=.003)
    front_strip('GrilleBar', M['chrome'], S, b, -.76, .76, .585, .60, 40, off=.006)
    for s in (-1, 1):
        round_lamp('Head', M, front(S, b, s * .38, .60), .095)
        round_lamp('Head', M, front(S, b, s * .62, .60), .13)
        rear_strip('Tail', M['tail'], S, b, s * .34, s * .76, .73, .83, 16, off=.006)
        for x in (.45, .62): exh(S, M, b, s * x, .42, .048)
        top_strip('Stripe', M['trim'], S, b, s * .08, s * .20, -2.45, 2.45, 96, off=.003)
        door_line(S, M, b, s, .45, .40, .90); door_line(S, M, b, s, -.85, .40, .92)
        side_strip('BodyLine', M['chrome'], S, b, s, .62, .632, -1.9, 1.9, 64, off=.003, keep=on_side(S))
    rear_strip('TailPanel', M['trim'], S, b, -.84, .84, .70, .86, 40, off=.002)
    front_strip('Bumper', M['chrome'], S, b, -.88, .88, .37, .45, 40, off=.012)
    rear_strip('Bumper', M['chrome'], S, b, -.88, .88, .37, .45, 40, off=.012)
    h = top(S, b, 0, 1.15)
    if h:
        plate('Scoop', M['paint'], h, (.52, .12, .72), 'y', .05, .04)
        hs = shift(h, 'z', .36)
        plate('ScoopMouth', M['trim'], (hs[0] + Vector((0, .09, 0)), Vector((0, 0, 1)), ''), (.42, .07, .02), 'z', 0, .01)
    z = -2.40; d = S['f_deck'](z)
    cube('Ducktail', M['paint'], (0, d + .04, z), (1.72, .05, .26), .02, (.25, 0, 0))

def d_drifter(S, M, b):
    rf = S['f_roof'](.35)
    cube('LightBar', M['carbon'], (0, rf + .09, .36), (1.04, .07, .10), .02)
    for s in (-1, 1):
        cube('LightLeg', M['carbon'], (s * .42, rf + .04, .33), (.04, .08, .08), .01)
        for x in (.13, .39): round_lamp('Pod', M, fake(s * x, rf + .17, .41, (0, 0, 1)), .07, .05)
        lamp('Head', M, front(S, b, s * .58, .60), (.30, .13, .04), 'z')
        round_lamp('Fog', M, front(S, b, s * .56, .48), .07)
        lamp('Tail', M, rear(S, b, s * .70, .84), (.13, .30, .04), 'z', 'tail')
        for a in S['axles']:
            cube('Mudflap', M['trim'], (s * S['track'], .27, a - S['R'] - .10), (.30, .26, .02), .006)
        side_strip('Pin', M['accent'], S, b, s, .68, .71, -1.85, 1.85, 64, off=.003, keep=on_side(S))
        door_line(S, M, b, s, .60, .44, .96); door_line(S, M, b, s, -.45, .44, .96)
        h = side(S, b, s, .62, .08)
        if h:
            disc('Roundel', M['trim'], h, .17, .006, .002)
            disc('RoundelIn', M['paint'], h, .14, .006, .004)
    front_strip('Grille', M['trim'], S, b, -.40, .40, .54, .68, 24, off=.003)
    h = front(S, b, .42, .44)
    if h: plate('TowHook', M['accent'], h, (.05, .10, .12), 'z', .05, .01)
    h = top(S, b, 0, -.30)
    if h:
        plate('RoofScoop', M['paint'], h, (.34, .08, .42), 'y', .035, .03)
        plate('ScoopMouth', M['trim'], (h[0] + Vector((0, .07, .20)), Vector((0, 0, 1)), ''), (.26, .05, .02), 'z', 0, .008)
    exh(S, M, b, .50, .50, .065)
    wing(S, M, -2.02, 1.64, 1.45, .28, .24)

POD = [(-1.75, .12), (-1.70, .17), (-1.0, .22), (.6, .21), (1.3, .15), (1.7, .04)]

def d_vector(S, M, b):
    for s in (-1, 1):
        tube('Pod', M['paint'], s * .86, .40, POD, 24, .9)
        disc('PodGlow', M['accent'], fake(s * .86, .40, -1.75, (0, 0, -1)), .14, .03, -.005)
        cube('PodBelly', M['carbon'], (s * .86, .22, -.2), (.22, .03, 2.6), .012)
        for z in (-1.0, .9): cube('Strut', M['carbon'], (s * .70, .46, z), (.24, .05, .30), .015)
        round_lamp('Thruster', M, rear(S, b, s * .26, .64), .10, .06, 'accent')
        lamp('Head', M, top(S, b, s * .30, 1.95), (.20, .04, .12), 'y')
        h = side(S, b, s, .56, 1.85)
        if h: plate('Canard', M['carbon'], h, (.16, .014, .20), 'x', .05, .004)
    cross_strip('NoseLine', M['accent'], S, b, -.22, .22, 2.12, 2.15, 20, off=.004)
    rear_strip('TailLine', M['accent'], S, b, -.46, .46, .72, .745, 32, off=.005)
    underglow(S, M, .86, .17, -1.4, 1.4)
    wing(S, M, -1.95, 1.10, 1.30, .26, .26, True, True)

DETAILS = {'apex': d_apex, 'torrent': d_torrent, 'drifter': d_drifter, 'vector': d_vector}

def preview_wheels(S, M):
    if not S['track']: return
    for a in S['axles']:
        for s in (-1, 1):
            t = cyl('Tyre', M['trim'], (s * S['track'], S['R'], a), S['R'], .26, 'x', 32); t['preview'] = True
            r = cyl('Rim', M['chrome'], (s * (S['track'] + .01), S['R'], a), S['R'] * .66, .27, 'x', 24); r['preview'] = True

# ---------------------------------------------------------------- build / finalize / export
def begin(id):
    name = 'NSR_' + id
    coll = bpy.data.collections.get(name)
    if coll:
        for o in list(coll.objects): bpy.data.objects.remove(o, do_unlink=True)
    else:
        coll = bpy.data.collections.new(name); bpy.context.scene.collection.children.link(coll)
    for me in list(bpy.data.meshes):
        if me.users == 0: bpy.data.meshes.remove(me)
    S = dict(SPEC[id]); CTX['dx'] = S['dx']; CTX['coll'] = coll
    return S

def tri_count(objs):
    dg = bpy.context.evaluated_depsgraph_get(); n = 0
    for o in objs:
        me = o.evaluated_get(dg).to_mesh(); me.calc_loop_triangles(); n += len(me.loop_triangles)
        o.evaluated_get(dg).to_mesh_clear()
    return n

def build(id, N=64):
    S = begin(id); profiles(S)
    M = materials(srgb(S['paint']), srgb(S['accent']), '.' + id)
    b = body_loft(S, M, N); b.name = 'Body_' + id
    cut_arches(S, M, b)
    bpy.context.view_layer.update()
    if not S.get('canopy'): common(S, M, b)
    DETAILS[id](S, M, b)
    preview_wheels(S, M)
    bpy.context.view_layer.update()
    parts = [o for o in CTX['coll'].objects if not o.get('preview')]
    return {'car': id, 'objects': len(parts), 'tris': tri_count(parts)}

def finalize(id, sharp=40):
    coll = bpy.data.collections['NSR_' + id]; CTX['coll'] = coll; CTX['dx'] = SPEC[id]['dx']
    dg = bpy.context.evaluated_depsgraph_get()
    parts = [o for o in coll.objects if o.type == 'MESH' and not o.get('preview')]
    bm, mats = bmesh.new(), []
    for o in parts:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
        me.transform(o.matrix_world)
        if o.matrix_world.determinant() < 0: me.flip_normals()
        remap = []
        for m in me.materials:
            if m not in mats: mats.append(m)
            remap.append(mats.index(m))
        for p in me.polygons: p.material_index = remap[p.material_index] if remap else 0
        bm.from_mesh(me); bpy.data.meshes.remove(me)
    lim = math.radians(sharp)
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > lim: e.smooth = False
    me = bpy.data.meshes.new('CarBody_' + id); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    for o in parts: bpy.data.objects.remove(o, do_unlink=True)
    o = bpy.data.objects.new('CarBody_' + id, me); coll.objects.link(o)
    return {'car': id, 'tris': sum(len(p.vertices) - 2 for p in me.polygons), 'mats': [m.name for m in mats]}

def export(id):
    o = bpy.data.objects['CarBody_' + id]
    tmp = bpy.data.objects.new('car_' + id, o.data.copy())
    bpy.context.scene.collection.objects.link(tmp)
    tmp.data.transform(Matrix.Translation((-SPEC[id]['dx'], 0, 0)))
    vl = bpy.context.scene.view_layers[0]; vl.update()
    for x in bpy.context.scene.objects:
        if x is not None and x.name != tmp.name: x.select_set(False, view_layer=vl)
    tmp.select_set(True, view_layer=vl); vl.objects.active = tmp
    path = os.path.join(ASSETS, 'car_%s.glb' % id)
    wm = bpy.context.window_manager
    with bpy.context.temp_override(window=wm.windows[0], view_layer=vl, selected_objects=[tmp], active_object=tmp):
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                                  export_apply=True, export_yup=True, export_animations=False)
    me = tmp.data; bpy.data.objects.remove(tmp, do_unlink=True); bpy.data.meshes.remove(me)
    return {'car': id, 'path': path, 'bytes': os.path.getsize(path)}
