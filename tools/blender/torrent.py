"""Torrent V8 | Blender --background --factory-startup -P tools/blender/torrent.py
All dimensions in metres (lateral, up, forward). Wheel masters are instanced at runtime.
"""
from pathlib import Path
from math import sin, cos, pi, exp, sqrt
import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
out=Path(__file__).resolve().parents[2]/'assets'/'car_torrent.glb'
palette={
 'Paint':(0xffd23f,.22,.48),'Carbon':(0x111520,.39,.36),
 'Glass':(0x101e32,.125,.48),'Titanium':(0x727d88,.28,.82),
 'Accent':(0xff2d95,.32,.18),'HeadLamp':(0xe3faff,.2,.15),
 'TailLamp':(0xff0922,.2,.15),'Ember':(0xff6309,.34,.2),
 'Intake':(0x04060b,.85,0),'Screen':(0x233a52,.14,.32)}
P,D,G,T,A,H,L,E,I,S=palette
palette.update(Tyre=(0x171820,.85,0),Alloy=(0xc6cbd8,.25,.77),Vane=(0xc6cbd8,.25,.77))
data={m:([],[],[]) for m in palette}
sides=(-1,1)
def span(n):return [i/n for i in range(n+1)]
def mix(a,b,t):return a+(b-a)*t
def clamp(v):return min(1,max(0,v))
def grid(m,rows,smooth=True):
    vs,faces,flags=data[m]
    width=len(rows[0])
    for i,row in enumerate(rows):
        for j,(x,y,z) in enumerate(row):
            k=len(vs)
            vs.append((x,-z,y))
            if i and j:
                faces.append((k-width-1,k-1,k,k-width))
                flags.append(smooth)
def quad(m,a,b,c,d):grid(m,[[a,b],[d,c]],False)
def line(m,p,q,r,n=7):
    a,b=Vector(p),Vector(q)
    axis=(b-a).normalized()
    u=axis.orthogonal().normalized()*r
    v=axis.cross(u)
    grid(m,[[point+cos(2*pi*t)*u+sin(2*pi*t)*v for t in span(n)] for point in (a,b)])
def box(m,x,y,z,w,h,d):
    a,b=x-w/2,x+w/2
    c,e=y-h/2,y+h/2
    f,g=z-d/2,z+d/2
    grid(m,[[(a,j,f),(a,j,g),(b,j,g),(b,j,f),(a,j,f)] for j in [c,e]],False)
    for j in [c,e]:quad(m,(a,j,f),(b,j,f),(b,j,g),(a,j,g))
def ribbon(m,fn,n=16):grid(m,[fn(t) for t in span(n)])
def bump(z,c,w):return exp(-((z-c)/w)**2)

stages=[]
def stage(name):
    stages.append((name,{m:(len(v),len(f)) for m,(v,f,_) in data.items()}))
stage('01   WIDEBODY')
def section(z):
    rear=bump(z,-1.47,.68)
    front=bump(z,1.47,.56)
    w=.995+.161*rear+.118*front-.074*(abs(z)/2.45)**9
    h=.923-.038*z-.046*(z/2.45)**4
    ridge=h+.061+.067*front+.043*rear
    return w,h,ridge
def floor(z):
    d=abs(abs(z)-1.47)
    return .41+sqrt(.46**2-d*d) if d<.46 else .172
def cross(s,z):
    w,h,k=section(z)
    low=floor(z)
    b=max(low+.012,k-.108)
    def p(x,y):return (s*x,y,z)
    return [p(0,h+.018),p(.56*w,h),p(.704*w,h+.014),p(.82*w,k-.012),p(.902*w,k),
        p(.973*w,k-.022),p(w,b),p(w-.019,mix(low,b,.84)),p(w-.057,mix(low,b,.29)),p(w-.01,low)]
zs=sorted(set([round(4.9*t-2.45,6) for t in span(72)]+[round(s*1.47+.46*cos(pi*t),6) for s in sides for t in span(24)]+[s*1.47+a*.461 for s in sides for a in sides]))
for s in sides:
    rows=[cross(s,z) for z in zs]
    for i,j in [(0,3),(2,7),(6,8),(7,10)]:grid(P,[r[i:j] for r in rows])
    for f in sides:
        edge=cross(s,2.45*f)
        def cap(pt):
            x,top,z=pt
            t=abs(x)/section(z)[0]
            y=section(z)[1]
            return [(x,.174,z),(x,.273,f*(2.53-.08*t*t)),(x,y-.043,f*(2.515-.065*t*t)),
                    (x,mix(y-.043,top,.62),f*(2.498-.048*t*t)),pt]
        caprows=[]
        for a,b in zip(edge[:6],edge[1:7]):
            for v in [0,.25,.5,.75]:
                caprows.append(cap(tuple(mix(c,d,v) for c,d in zip(a,b))))
        caprows.append(cap(edge[6]))
        grid(P,[r[:3] for r in caprows])
        grid(P,[r[2:] for r in caprows])
    for a in [-1.47,1.47]:
        def arch(t):
            def p(r,d):
                z=a+r*cos(pi*t)
                return (s*(section(z)[0]+d),.41+r*sin(pi*t),z)
            return [p(.443,-.36),p(.443,.009),p(.464,.019),p(.49,-.012)]
        ribbon(I,lambda t:arch(t)[:2],24)
        ribbon(P,lambda t:arch(t)[1:],24)
        for d in sides:
            z=a+.46*d
            box(D,s*(section(z)[0]-.017),.284,z,.048,.255,.022)
box(I,0,.198,0,1.38,.12,4.82)

stage('02   FASTBACK')
def upper(x,z):
    row=cross(1,z)
    for a,b in zip(row,row[1:]):
        if a[0]<=abs(x)<=b[0]:return mix(a[1],b[1],(abs(x)-a[0])/(b[0]-a[0]))
    return row[5][1]
def roof(t,u):
    x=2*u-1
    return (x*(.688+.013*t),1.396+.05*(1-x*x)+.026*sin(pi*t),mix(-1.047+.078*x*x,-.065-.076*x*x,t))
def screen(front,t,u):
    x=2*u-1
    z=.696-.128*x*x if front else -1.968+.248*x*x
    bottom=(x*.862,upper(x*.862,z)-.009,z)
    return tuple(mix(a,b,t) for a,b in zip(bottom,roof(int(front),u)))
grid(P,[[roof(t,u) for u in span(20)] for t in span(10)])
for front in [True,False]:
    grid(G,[[screen(front,t,u) for u in span(20)] for t in span(8)])
    for u in [0,1]:line(P,screen(front,0,u),screen(front,1,u),.042,10)
    for t in [0,1]:
        for j in range(12):line(D,screen(front,t,j/12),screen(front,t,(j+1)/12),.016,6)
for s in sides:
    u=int(s>0)
    def side(t,v,d=0):
        x,y,z=[mix(a,b,v) for a,b in zip(screen(False,t,u),screen(True,t,u))]
        return (x+s*d,y,z)
    ribbon(G,lambda t:[side(t,0),side(t,1)],10)
    for a,b,m in [(0,.218,P),(.218,.236,D),(.395,.445,D),(.968,1,D)]:
        ribbon(m,lambda t:[side(t,a,.009),side(t,b,.009)],10)
    def shoulder(t):
        p=side(0,t)
        z=p[2]
        return [p,(s*.907*section(z)[0],section(z)[2]-.004,z)]
    ribbon(P,shoulder,38)
    line(T,side(0,0),side(0,1),.015)
    line(P,side(1,0),side(1,1),.027)
    line(D,side(.13,.916),(s*1.036,1.053,.358),.024)
    box(D,s*1.069,1.083,.348,.211,.077,.133)
    box(P,s*1.068,1.118,.347,.214,.023,.147)
    box(T,s*1.069,1.079,.278,.166,.05,.014)
    # Quarter-window slats
    for j in range(3):
        v=.234+.053*j
        line(D,side(.04,v,.022),side(.806,v+.041,.022),.018)
stage('03   SHAKER AND STRIPES')
for s in sides:
    # Pinstriped matte bands across hood, roof and deck lid
    for a,b in [(.043,.304),(.331,.351)]:
        for start,end in [(.651,2.449),(-2.447,-1.893)]:
            ribbon(D,lambda t:[(s*x,upper(x,z)+.006,z) for z in [mix(start,end,t)] for x in (a,b)],25)
        ribbon(D,lambda t:[(x,y+.005,z) for v in (a,b) for x,y,z in [roof(t,.5+s*v/1.39)]],16)
    def scoop(t):
        z=.763+.949*t
        y=section(z)[1]
        w=.307+.075*t
        h=.027+.126*sin(t*pi*.56)
        return [(s*x,y+v,z) for x,v in [(0,h+.018),(w*.79,h),(w*.955,h-.024),(w+.049,.004)]]
    ribbon(D,scoop,20)
    ribbon(I,lambda t:[(s*.359*t,.878,1.715),(s*.359*t,1.006-.023*t,1.715)],12)
    for j in range(3):
        box(T,s*.164,.909+.026*j,1.721,.322,.006,.011)
    for j in range(5):
        z=1.017+.108*j
        ribbon(D,lambda t:[(s*x,upper(x,v)+.009,v) for x in [.554+.203*t] for v in (z+.047*t,z+.047*t+.059)],8)
    box(D,s*1.003,.155,0,.106,.093,2.005)
    def flank(z,y,depth=.008):
        r=cross(1,z)
        for a,b in zip(r[6:],r[7:]):
            if a[1]>=y>=b[1]:
                return (s*(mix(a[0],b[0],(a[1]-y)/(a[1]-b[1]))+depth),y,z)
        return (s*(r[6][0]+depth),y,z)
    for a,b in [(.243,.345),(.364,.382)]:
        ribbon(D,lambda t:[flank(z,y+.065*(1-t)) for z in [mix(-1.002,1.002,t)] for y in (a,b)],36)
    for z in [-.913,.523]:
        for a,b in zip(span(6),span(6)[1:]):
            line(D,flank(z,.215+.596*a),flank(z,.215+.596*b),.005,4)
    line(T,flank(-.794,.768),flank(-.602,.768),.02,6)
    for j in range(3):
        z=.667+.099*j
        ribbon(I,lambda t:[flank(z+.069*t+v,.495+.245*t,.014) for v in [0,.045]],10)
# Rear window louvers and kick-up spoiler
for i in range(6):
    t=.087+i*.147
    ribbon(D,lambda u:[(x,y+d,z) for v,d in [(t,.042),(t+.068,.013)] for x,y,z in [screen(False,v,.079+.842*u)]],18)
ribbon(D,lambda t:[(x,y+.052*(2*t-1)**2,z+.101*(2*t-1)**2) for x in [2.012*t-1.006]
    for y,z in [(.944,-2.163),(1.064,-2.503),(1.118,-2.516),(1.087,-2.431),(.984,-2.163)]],32)
stage('04   BLACKOUT GRILLE')
for f in sides:
    def face(x,y,d=0):return x,y,f*(2.544-.078*(x/.95)**2+d)
    def band(m,a,b,y1,y2,h,d):
        ribbon(m,lambda t:[face(mix(a,b,t),mix(y1,y2,t)+v,d) for v in [0,h]],16)
    front=f>0
    band(I,-.922,.922,.48 if front else .584,.48 if front else .584,.265 if front else .29,.008)
    band(D,-.922,.922,.182,.182,.173,.006)
    band(T,-.908,.908,.747 if front else .875,.747 if front else .875,.015,.021)
    band(D,-.94,.94,.424 if front else .526,.424 if front else .526,.054,.024)
    for s in sides:
        def blade(m,a,b,y1,y2,h,d=.026):band(m,s*a,s*b,y1,y2,h,d)
        if front:
            for j in range(7):blade(T,0,.398,.501+j*.036,.501+j*.036,.006,.018)
            blade(I,0,.62,.218,.218,.178)
            for j in range(4):blade(D,0,.61,.24+j*.04,.24+j*.04,.012,.036)
            blade(E,.729,.871,.294,.294,.032,.032)
            blade(T,.639,.662,.218,.368,.019)
        else:
            blade(D,.318,.856,.36,.36,.04)
            blade(L,.668,.838,.388,.388,.025)
    ribbon(D,lambda t:[(x,y,f*(z-.118*(x/1.03)**2)) for x in [2.06*t-1.03] for y,z in [(.172,2.014),(.119,2.617),(.167,2.617),(.194,2.402)]],28)
    if front:
        for s in sides:blade(T,0,.094,.584,.652,.021,.042)
    else:
        band(D,-.186,.186,.631,.631,.188,.035)
        # Chrome V8 monogram, viewed from behind (-Z)
        for a,b,c,d in [(.14,.776,.089,.665),(.089,.665,.038,.776),
                         (-.013,.665,-.113,.665),(-.113,.665,-.113,.776),
                         (-.013,.776,-.113,.776),(-.013,.776,-.013,.665),
                         (-.013,.72,-.113,.72)]:
            line(T,face(a,b,.052),face(c,d,.052),.012,8)
        for j in range(-2,3):
            box(D,.151*j,.187,-2.436,.024,.136,.383)
stage('05   QUAD HALOS')
for s in sides:
    f=1
    for i in range(2):
        x=s*(.529+.239*i)
        def ring(m,profile):
            grid(m,[[face(x+r*cos(t*2*pi),.612+r*sin(t*2*pi),d) for r,d in profile] for t in span(28)])
        ring(T,[(.121,.012),(.115,.036),(.102,.039)])
        ring(H,[(.099,.04),(.081,.04)])
        ring(G,[(.081,.037),(.047,.049),(.015,.052)])
        ring(H,[(.032,.054),(.001,.055)])
    f=-1
    for j in range(3):
        x=.341+.184*j
        blade(L,x,x+.058,.634,.784,.056,.04)
        blade(L,x+.058,x+.121,.794,.794,.045,.04)
        blade(L,x+.068,x+.126,.627,.82,.028,.034)
    for x in [.529,.733]:
        def pipe(t):
            return [(s*x+r*cos(2*pi*t),.271+r*sin(2*pi*t),z) for r,z in
                    [(.092,-2.444),(.092,-2.61),(.081,-2.621),(.075,-2.608)]]
        ribbon(T,pipe,22)
        ribbon(I,lambda t:[pipe(t)[-1],(s*x,.271,-2.576)],22)


stage('06   DEEP DISH')
def lathe(m,profile,n=32):
    grid(m,[[(x,r*cos(a*2*pi),r*sin(a*2*pi)) for x,r in profile] for a in span(n)])
lathe('Tyre',[(-.151,.294),(-.168,.352),(-.163,.379),(-.14,.405),(-.119,.41),(-.061,.41),(-.055,.394),
    (-.049,.41),(.049,.41),(.055,.394),(.061,.41),(.119,.41),(.14,.405),(.163,.379),(.168,.352),(.151,.294)])
for s in sides:
    lathe('Alloy',[(s*.141,.302),(s*.17,.311),(s*.182,.304),(s*.183,.286),(s*.13,.268)])
    lathe('Alloy',[(s*.123,.077),(s*.169,.067),(s*.173,.025),(s*.177,.001)],16)
    lathe('Tyre',[(s*.112,.301),(s*.112,.001)],24)
    def vane(t):
        r=.057+.233*t
        a=.159*t
        def v(angle,d):return (s*(.151-.018*t+d),r*cos(angle),r*sin(angle))
        w=.278-.158*t
        return [v(a-w,-.018),v(a-w,0),v(a-w+.036,.009),v(a+w-.036,.009),v(a+w,0),v(a+w,-.018)]
    ribbon('Vane',vane,5)

for name,(vs,faces,flags) in data.items():
    if not faces: continue
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vs,[],faces)
    mesh.validate()
    mesh.update()
    for poly,flag in zip(mesh.polygons,flags):poly.use_smooth=flag
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    mat=bpy.data.materials.new(name)
    col,rough,metal=palette[name]
    mat.diffuse_color=tuple((((col>>k)&255)/255)**2.2 for k in [16,8,0])+(1,)
    mat.roughness=rough
    mat.metallic=metal
    mat.use_nodes=True
    bsdf=mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value=mat.diffuse_color[:]
    bsdf.inputs['Roughness'].default_value=rough
    bsdf.inputs['Metallic'].default_value=metal
    mat.use_backface_culling=False
    mesh.materials.append(mat)
bpy.ops.export_scene.gltf(filepath=str(out),export_format='GLB',export_yup=True,
    export_texcoords=False,export_tangents=False,export_animations=False,export_cameras=False)
print(out,out.stat().st_size)

def setup():
    from mathutils import Vector
    scene=bpy.context.scene
    scene.view_settings.view_transform='Standard'
    for area in bpy.context.screen.areas:
        if area.type=='VIEW_3D':
            space=area.spaces.active
            space.shading.type='SOLID'
            space.shading.color_type='MATERIAL'
            space.shading.show_cavity=True
            space.shading.cavity_type='WORLD'
            space.overlay.show_floor=False
            space.overlay.show_axis_x=False
            space.overlay.show_axis_y=False
            space.overlay.show_cursor=False
            rv=space.region_3d
            rv.view_location=(0,0,.74)
            rv.view_distance=7.85
            rv.view_rotation=Vector((-5,6,-2.16)).to_track_quat('-Z','Y')
            rv.view_perspective='PERSP'
setup()
bpy.context.preferences.filepaths.save_version=0

# Reassemble the editable project into build stages after exporting the batched mesh.
scene=bpy.context.scene
masters={ob.name:ob for ob in scene.objects}
materials={n:ob.data.materials[0] for n,ob in masters.items()}
scene.frame_start=1
scene.frame_end=560
scene.render.fps=24
scene.timeline_markers.new('WIRE',frame=1)
def appear(ob,frame):
    ob.hide_viewport=True
    ob.keyframe_insert(data_path='hide_viewport',frame=frame-1)
    ob.hide_viewport=False
    ob.keyframe_insert(data_path='hide_viewport',frame=frame)
for j,(label,first) in enumerate(stages):
    frame=49+64*j
    scene.timeline_markers.new(label,frame=frame)
    col=bpy.data.collections.new(label)
    scene.collection.children.link(col)
    for name,(vs,faces,flags) in data.items():
        i,k=first[name]
        end,stop=stages[j+1][1][name] if j+1<len(stages) else (len(vs),len(faces))
        if stop==k:continue
        geo=bpy.data.meshes.new(label+' / '+name)
        geo.from_pydata(vs[i:end],[],[tuple(a-i for a in face) for face in faces[k:stop]])
        geo.update()
        for poly,smooth in zip(geo.polygons,flags[k:stop]):poly.use_smooth=smooth
        geo.materials.append(materials[name])
        def part():
            ob=bpy.data.objects.new(name+' | '+label,geo)
            col.objects.link(ob)
            appear(ob,frame)
            return ob
        if name in ('Tyre','Vane','Alloy'):
            for side in sides:
                for rear in sides:
                    for turn in range(10 if name=='Vane' else 1):
                        ob=part()
                        ob.location=(side*(.978 if rear>0 else .939),rear*1.47,.41)
                        ob.scale.x=1.1 if rear>0 else 1
                        ob.rotation_euler.x=(turn//2)*2*pi/5+(.04 if turn%2 else 0)
                        if turn%2:ob.scale.y=-1
        else:
            ob=part()
            if not j:
                wire=bpy.data.objects.new('Wire | '+name,geo)
                col.objects.link(wire)
                wire.display_type='WIRE'
                wire.hide_viewport=False
                wire.keyframe_insert(data_path='hide_viewport',frame=1)
                wire.hide_viewport=True
                wire.keyframe_insert(data_path='hide_viewport',frame=frame)
for ob in masters.values():bpy.data.objects.remove(ob,do_unlink=True)
scene.frame_set(scene.frame_end)
bpy.ops.wm.save_as_mainfile(filepath=str(Path(__file__).with_name('Torrent.blend')),compress=True)
