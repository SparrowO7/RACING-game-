"""Apex Wedge. Original cab-forward supercar. Blender -b --factory-startup -P tools/blender/apex.py
All dimensions in metres (lateral, up, forward). Wheel masters are instanced at runtime.
"""
from pathlib import Path
from math import sin, cos, pi, exp, sqrt
import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
out=Path(__file__).resolve().parents[2]/'assets'/'car_apex.glb'
palette={
 'Paint':(0x22e3ff,.22,.48),'Carbon':(0x111520,.39,.36),
 'Glass':(0x10192c,.125,.48),'Titanium':(0x727d88,.28,.82),
 'Accent':(0xff2d95,.32,.18),'HeadLamp':(0xe3faff,.2,.15),
 'TailLamp':(0xff0922,.2,.15),'Ember':(0xff8041,.34,.2),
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

# Chisel nose, flared front pods and an upswept rear shoulder.
def profile(z):
    front=bump(z,1.41,.55)
    back=bump(z,-1.41,.67)
    w=.958+.159*front+.19*back-.075*(abs(z)/2.35)**9
    h=.687-.144*z-.063*max(-z-1,0)**2
    ridge=.818-.064*z+.159*front+.056*back-.282*clamp((z-1.76)/.59)
    return w,h,ridge
def section(s,z):
    w,h,k=profile(z)
    d=abs(abs(z)-1.41)
    bottom=.38+sqrt(.429**2-d*d) if d<.429 else .152+.232*clamp((-z-1.837)/.42)
    belt=max(bottom+.018,k-.121)
    cut=.19*bump(z,-.367,.63)
    def p(x,y):return s*x,y,z
    return [p(0,h+.046),p(.426*w,h),p(.576*w,h-.01),p(w*(.79-.123*bump(z,1.41,.6)),k-.025),p(.89*w,k),
            p(w,k-.066),p(w-.011,belt),p(w-.074-cut,mix(bottom,belt,.3)),p(w-.014,bottom)]
def top(x,z):
    row=section(1,z)
    for a,b in zip(row,row[1:6]):
        if a[0]<=abs(x)<=b[0]:
            return mix(a[1],b[1],(abs(x)-a[0])/(b[0]-a[0]))
    return row[5][1]
def sheet(m,rows):
    for i in range(len(rows[0])-1):
        grid(m,[r[i:i+2] for r in rows])
def blade(m,pts):
    for i in range(len(pts)-2):
        # Fan of flat triangles
        v,f,sm=data[m]
        n=len(v)
        v.extend((x,-z,y) for x,y,z in (pts[0],pts[i+1],pts[i+2]))
        f.append((n,n+1,n+2));sm.append(False)
zs=sorted(set([round(4.7*t-2.35,6) for t in span(78)]+
   [round(s*1.41+.429*cos(pi*t),6) for t in span(20) for s in sides]+
   [s*1.41+a*.43 for s in sides for a in sides]))
box(I,0,.14,0,1.32,.105,4.43)
for s in sides:
    rows=[section(s,z) for z in zs]
    sheet(P,[r[:7] for r in rows])
    sheet(D,[r[6:] for r in rows])
    for az in [-1.41,1.41]:
        def lip(t):
            def point(r,d):
                z=az+r*cos(t*pi)
                return (s*(profile(z)[0]+d),.38+r*sin(t*pi),z)
            inner=point(.415,-.42)
            outer=point(.414,.005)
            def lining(u):
                x=mix(inner[0],outer[0],u)
                return (x,min(outer[1],top(x,inner[2])-.046),inner[2])
            return [lining(0),lining(.27),lining(.55),outer,point(.428,.013),point(.448,-.004)]
        ribbon(I,lambda t:lip(t)[:4],24)
        ribbon(D,lambda t:lip(t)[3:],24)
        for side in sides:
            z=az+.429*side
            if z>-1.83:box(D,s*(profile(z)[0]-.014),.257,z,.032,.228,.026)
    # Blade running through a recessed triangular door intake.
    def flank(t):
        z=mix(-.978,.978,t)
        w,h,k=profile(z)
        x=w-.01
        return [(s*x,k-.115,z),(s*(x+.016),mix(.66,.234,t),z),(s*(x+.038),mix(.598,.208,t),z),
            (s*(x-.086),mix(.475,.174,t),z)]
    for j,m in enumerate([P,P,D]):
        ribbon(m,lambda t:flank(t)[j:j+2],32)
    def intake(t):
        z=mix(-.978,.978,t)
        return [flank(t)[2],(s*(profile(z)[0]-.035),.155,z)]
    ribbon(I,intake,31)
    for i in range(3):
        z=-.906+i*.128
        x=profile(z)[0]
        blade(T,[(s*x,.19,z),(s*(x+.026),.51-i*.041,z),(s*x,.37,z+.102)])
    def sill(t):
        z=mix(-.985,.985,t)
        w=profile(z)[0]
        return [(s*(w-.1),.108,z),(s*(w+.061),.098,z),(s*(w+.057),.158+.061*(1-t)**5,z),(s*(w-.084),.181,z)]
    sheet(D,[sill(t) for t in span(20)])
    ribbon(A,lambda t:[sill(t)[2],(sill(t)[2][0],sill(t)[2][1]-.015,sill(t)[2][2])],20)
    # V-shaped pressure outlets on the hood.
    def vent(t):
        z=mix(1.135,2.316,t)
        x=.072+.411*(1-t)
        return [(s*u,top(u,z)+.008,z) for u in [x,x+.017,x+.026+.126*sin(pi*t)]]
    ribbon(D,vent,28)
    ribbon(A,lambda t:[(x,y+.006,z) for x,y,z in vent(t)[:2]],28)
    for i in range(3):
        z=1.218+i*.094
        ribbon(D,lambda t:[(s*x,top(x,v)+.008,v) for x in [.864+.156*t] for v in [z-.097*t,z-.097*t+.039]],8)
# Dark panoramic glass with chamfered corners and a continuous roof strip.
def roof(t,u):
    x=2*u-1
    return (.594*x,1.126+.053*(1-x*x)+.036*sin(pi*t),mix(-.712+.093*x*x,.241-.095*x*x,t))
def window(front,v,u):
    x=u*2-1
    z=1.358-.502*x*x if front else -1.599+.433*x*x
    base=(x*.763,top(.763*x,z)-.008,z)
    return tuple(mix(a,b,v) for a,b in zip(base,roof(int(front),u)))
grid(G,[[roof(t,u) for u in span(16)] for t in span(10)])
for front in [True,False]:
    grid(G,[[window(front,t,u) for u in span(24)] for t in span(12)])
    for u in (0,1):line(D,window(front,0,u),window(front,1,u),.025)
for s in sides:
    def side(t,v):
        return tuple(mix(a,b,v) for a,b in zip(window(False,t,int(s>0)),window(True,t,int(s>0))))
    ribbon(G,lambda t:[side(t,0),side(t,1)],12)
    def ledge(t):
        p=side(0,t)
        z=p[2]
        w,h,k=profile(z)
        return [p,(s*.895*w,k-.006,z)]
    ribbon(P,ledge,38)
    line(P,side(1,0),side(1,1),.019,6)
    # Floating C pillars form ducts on either side of the glass engine cover.
    def fin(t):
        z=mix(-1.991,-.582,t)
        x=mix(.877,.592,t)
        y=mix(.924,1.134,t)
        return [(s*(x-.034),y-.047,z),(s*x,y,z),(s*(x+.093),y-.021,z),(s*(x+.18),y-.165,z)]
    sheet(P,[fin(t) for t in span(16)])
    line(D,side(.154,.821),(s*.99,.882,.416),.017)
    blade(P,[(s*.938,.875,.437),(s*1.125,.902,.421),(s*1.14,.93,.516),(s*.954,.914,.553)])
    line(D,(s*.944,.869,.422),(s*1.124,.894,.409),.024)
for j in range(6):
    z=-1.462-j*.115
    ribbon(D,lambda t:[(x,top(x,z)+h,v) for x in [(2*t-1)*(.3+.055*j)] for h,v in [(.027,z),(.064,z-.081)]],16)
# Front splitter and inset paired white arrowheads.
for s in sides:
    def mirrored(m,*points):blade(m,[(s*x,y,z) for x,y,z in points])
    for f in sides:
        row=section(s,f*2.35)
        def end(t):
            x=t*profile(2.35*f)[0]
            h=top(x,f*2.35)
            if f>0:
                return [(s*x,h,2.35),(s*x,.333+.055*t,2.56-.21*t),(s*x,.122,2.504-.154*t),(s*x,.121,2)]
            return [(s*x,h,-2.35),(s*x,.861-.089*t,-2.421+.071*t),
                (s*x,.551,-2.401+.051*t),(s*x,.245+.168*t,-2.343),(s*x,.135,-2.061)]
        for j in range(len(end(0))-1):
            m=([P,I,D] if f>0 else [P,I,D,I])[j]
            ribbon(m,lambda t:end(t)[j:j+2],32)
    def splitter(t):
        x=1.053*t
        z=2.579-.349*t
        return [(s*x,.077,1.949),(s*x,.088,z),(s*x,.121,z),(s*x,.156,z-.069),(s*x,.136,1.941)]
    sheet(D,[splitter(t) for t in span(12)])
    mirrored(P,(0,.343,2.568),(.459,.362,2.476),(.246,.131,2.513),(0,.097,2.562))
    mirrored(P,(.917,.423,2.346),(.746,.107,2.358),(.997,.12,2.256))
    mirrored(T,(.601,.123,2.421),(.739,.367,2.411),(.703,.329,2.414))
    for j in range(2):
        mirrored(D,(.862,.168+j*.065,2.359),(1.088,.134+j*.065,2.284),(1.043,.256+j*.065,2.018))
    # Side closing cheeks at each end, with the wheel openings kept clear.
    for f in sides:
        ribbon(P,lambda t:[section(s,z)[i] for z in [f*mix(1.842,2.35,t)] for i in (6,8)],18)
    def eye(t):
        x=.486+.352*t
        z=2.469-.092*t
        y=.35+.049*t
        return [(s*x,y+d,z) for d in [-.069,-.032,.004,.018]]
    ribbon(D,eye,12)
    ribbon(H,lambda t:[(x,y,z+.009) for x,y,z in eye(t)[1:3]],12)
    mirrored(H,(.825,.362,2.389),(.861,.391,2.379),(.735,.189,2.408),(.708,.184,2.409))
    def streak(t):
        z=2.348-.526*t
        x=.816+.078*t
        return [(s*u,top(u,z)+.012,z) for u in [x-.068,x-.018,x+.012,x+.028]]
    ribbon(D,streak,22)
    ribbon(H,lambda t:[(x,y+.009,z) for x,y,z in streak(t)[1:3]],22)
    # Twin outboard wing planes with vertical tip blades.
    def wing(t):
        x=mix(.131,1.138,t)
        y=1.083+.126*t
        z=-2.196-.212*t
        return [(s*x,y,z),(s*x,y+.034,z),(s*x,y+.023,z+.11),(s*x,y-.061,z+.363),(s*x,y,z)]
    sheet(D,[wing(t) for t in span(12)])
    ribbon(P,lambda t:wing(t)[:2],12)
    mirrored(P,(1.136,1.027,-2.414),(1.136,1.326,-2.428),(1.136,1.147,-2.028))
    mirrored(D,(.533,.829,-2.19),(.588,1.154,-2.273),(.61,1.086,-1.993),(.549,.837,-1.925))
    line(T,(s*.528,.824,-2.19),(s*.588,1.153,-2.273),.014)
    # Segmented scarlet lightning signature
    def led(x,y):return (s*x,y,-2.454+.072*x)
    for a,b,c,d in [(.045,.77,.904,.706),(.897,.706,.634,.536),(.636,.537,.361,.634)]:
        quad(L,led(a,b),led(c,d),led(c,d+.034),led(a,b+.034))
    for i in range(4):
        x=.117+i*.097
        line(L,led(x,.701-i*.01),led(x+.036,.653-i*.01),.009,5)
    mirrored(P,(.938,.701,-2.375),(.734,.393,-2.408),(.927,.255,-2.274))
    mirrored(D,(.926,.691,-2.356),(.916,.302,-2.284),(.771,.408,-2.399))
    for i in range(3):
        z=-2.28+i*.099
        ribbon(D,lambda t:[(s*(profile(v)[0]+.004),.474+.251*t,v) for v in (z+.069*t,z+.069*t+.044)],7)
    # Polygonal jet outlets, inset black bore and turned titanium rim.
    contour=[(.218,.478),(.627,.457),(.542,.305),(.307,.296),(.218,.478)]
    def rim(scale,z):
        return [(s*(.423+(x-.423)*scale),.38+(y-.38)*scale,z) for x,y in contour]
    grid(T,[rim(1.08,-2.349),rim(1.03,-2.46),rim(.874,-2.473)],False)
    grid(I,[rim(.874,-2.473),rim(.727,-2.36)],False)
    blade(I,rim(.744,-2.416)[:-1])
    for j in range(4):
        x=.108+.202*j
        mirrored(D,(x,.103,-1.965),(x,.071,-2.499+.174*x),(x,.289+.163*x,-2.423+.158*x),(x,.186,-1.966))
        line(T,(s*x,.079,-2.499+.174*x),(s*x,.286+.163*x,-2.423+.158*x),.009,5)
    mirrored(D,(0,.091,-2.506),(.918,.244,-2.341),(.933,.203,-1.959),(0,.103,-1.971))
    line(A,(0,.11,-2.512),(s*.893,.248,-2.354),.009,5)
    line(T,(0,.557,-2.458),(s*.078,.483,-2.448),.013)
box(L,0,.265,-2.461,.034,.148,.029)
# One forged rim master, radially repeated in the garage.
def lathe(m,profile,n=32):
    grid(m,[[(x,r*cos(a*2*pi),r*sin(a*2*pi)) for x,r in profile] for a in span(n)])
lathe('Tyre',[(-.151,.302),(-.165,.341),(-.146,.372),(-.12,.38),(-.037,.38),(-.03,.365),
    (-.023,.38),(.023,.38),(.03,.365),(.037,.38),(.12,.38),(.146,.372),(.165,.341),(.151,.302)])
for s in sides:
    lathe('Alloy',[(s*.144,.307),(s*.166,.313),(s*.177,.305),(s*.177,.294),(s*.121,.285)])
    lathe('Alloy',[(s*.12,.074),(s*.186,.055),(s*.186,.025),(s*.174,.024)],8)
    lathe('Tyre',[(s*.099,.319),(s*.099,.001)],24)
    def vane(t):
        r=.051+.251*t
        a=.159*t+.184*max(0,t-.57)
        w=.224-.113*t
        def v(angle,d):return (s*(.153+.016*t+d),r*cos(angle),r*sin(angle))
        return [v(a-w,-.023),v(a-w,0),v(a+.023,.021),v(a+w,0),v(a+w,-.023)]
    sheet('Vane',[vane(t) for t in [0,.45,.57,1]])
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

# The Blender file displays the assembled car, the GLB keeps wheel masters.
scene=bpy.context.scene
for name in ['Tyre','Alloy','Vane']:
    ob=scene.objects[name]
    for side in sides:
        for rear in sides:
            for i in range(10 if name=='Vane' else 1):
                obj=ob.copy()
                scene.collection.objects.link(obj)
                obj.location=(side*(.964 if rear>0 else .938),rear*1.41,.38)
                obj.rotation_euler.x=(i//2)*2*pi/5+(.04 if i%2 else 0)
                obj.scale.x=1.12 if rear>0 else 1
                if i%2:obj.scale.y=-1
    bpy.data.objects.remove(ob,do_unlink=True)
bpy.ops.wm.save_as_mainfile(filepath=str(Path(__file__).with_name('Apex.blend')),compress=True)