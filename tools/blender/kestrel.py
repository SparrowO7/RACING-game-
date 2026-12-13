"""Kestrel R / 07. Run with Blender -b --factory-startup --python this_file.
Original GT body, in metres. Input coordinates are game X, height and forward.
The four wheels stay dynamic in the game and mount at (+/-.92,.382,+/-1.38).
"""
from pathlib import Path
from math import sin, cos, pi, exp, sqrt
import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
out=Path(__file__).resolve().parents[2]/'assets'/'car_kestrel.glb'
palette={
 'Paint':(0x8aff6b,.22,.48),'Carbon':(0x111520,.39,.36),
 'Glass':(0x101e32,.125,.48),'Titanium':(0x727d88,.28,.82),
 'Accent':(0xffffff,.32,.18),'HeadLamp':(0xe3faff,.2,.15),
 'TailLamp':(0xff0922,.2,.15),'Ember':(0xff4610,.34,.2),
 'Intake':(0x04060b,.85,0),'Screen':(0x233a52,.14,.32)}
P,D,G,T,A,H,L,E,I,S=palette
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
            # Contract the valance below the shoulder to leave the wide tyres clear.
            blend=clamp((-z-1.775)/.154)*clamp((.68-y)/.43)
            edge=clamp((abs(x)-.43)/.49)
            vs.append((x*(1-.277*blend*edge),-z,y+.104*blend*edge))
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
def shape(z):
    f,r=bump(z,1.38,.56),bump(z,-1.38,.68)
    w=.948+.146*f+.204*r-.074*(abs(z)/2.28)**8
    h=.758-.057*z-.108*max(0,z/2.28)**4+.036*r
    ridge=h+.234*f+.072*r+.026
    return w,h,ridge
def top(x,z):
    w,h,r=shape(z)
    t=abs(x)/w
    if t<=.48:return h+.025-.018*t/.48
    return mix(h+.007,r,clamp((t-.48)/.34))
def dz(z):return abs(abs(z)-1.38)
def arch(z):
    d=dz(z)
    return .382+sqrt(max(0,.434**2-d*d)) if d<.434 else .156
zs=sorted(set([round(4.56*t-2.28,5) for t in span(80)]+
    [round(s*1.38+.434*cos(pi*t),5) for s in sides for t in span(24)]+
    [s*1.38+a*.435 for s in sides for a in sides]))
def section(s,z):
    w,h,r=shape(z)
    lo=arch(z)
    p=lambda x,y:(s*x,y,z)
    belt=max(lo+.028,r-.114)
    return [p(0,h+.025),p(w*.48,h+.007),p(w*.82,r),p(w*.905,r-.009),
        p(w*.974,r-.04),p(w,belt),p(w-.019,mix(lo,belt,.83)),
        p(w-.034,mix(lo,belt,.23)),p(w,lo)]
box(I,0,.168,0,1.38,.08,4.42)
for s in sides:
    rows=[section(s,z) for z in zs]
    for i,j in [(0,2),(1,6),(5,7),(6,9)]:grid(P,[row[i:j] for row in rows])
    for axle in [-1.38,1.38]:
        def lip(t):
            a=pi*t
            def pt(rad,extra):
                z=axle+rad*cos(a)
                return (s*(shape(z)[0]+extra),.382+rad*sin(a),z)
            return [pt(.423,.005),pt(.437,.013),pt(.453,-.003)]
        ribbon(P,lip,24)
        ribbon(I,lambda t:[lip(t)[0],(s*.605,*lip(t)[0][1:])],24)
        for sign in sides:
            z=axle+sign*.434
            if z < -1.79:continue
            box(D,s*shape(z)[0],.261,z,.035,.234,.023)
    # Rear quarter extractor slashes.
    for j in range(3):
        start=-2.238+.084*j
        def extractor(t):
            def corner(z):
                y=.44+.266*t
                w,h,r=shape(z)
                u=clamp((y-.156)/(r-.114-.156))
                return (s*(w-.033+.016*u+.012),y,z)
            return [corner(start+t*.139),corner(start+.044+t*.139)]
        ribbon(D,extractor,9)
    # Door blades, sill, intake and a cut-back rear quarter.
    box(D,s*.958,.133,0,.155,.092,1.865)
    box(E,s*1.032,.131,.016,.014,.016,1.77)
    def side(z,y,depth=.0):
        w,h,r=shape(z)
        t=clamp((y-.156)/(r-.114-.156))
        x=w+(-.034*min(1,t/.23) if t<.23 else mix(-.034,-.019,(t-.23)/.60) if t<=.83 else -.019*(1-t)/.17)
        return (s*(x+depth),y,z)
    def sweep(m,z1,z2,a,b,c,d,off):
        ribbon(m,lambda t:[side(mix(z1,z2,t),mix(a,b,t),off),side(mix(z1,z2,t),mix(c,d,t),off)],24)
    sweep(D,-.942,.94,.165,.163,.483,.194,.009)
    sweep(A,-.938,.86,.486,.215,.51,.23,.011)
    sweep(I,-.927,-.49,.277,.375,.758,.401,.019)
    sweep(E,-.932,-.545,.752,.445,.776,.46,.02)
    for j in range(3):
        z=.635+j*.089
        sweep(D,z,z+.055,.465,.51,.56,.605,.01)
    for z in [-.492,.605]:
        for a,b in zip(span(6),span(6)[1:]):
            line(D,side(z,.216+.444*a,.006),side(z,.216+.444*b,.006),.005,4)
    box(D,s*.976,.677,-.301,.03,.023,.149)
    # Front arch pressure relief and twin recessed hood extractors.
    for j in range(5):
        z=1.22+.075*j
        ribbon(D,lambda t:[(s*x,top(x,v)+.009,v) for v in [z,z+.042] for x in [.74+.153*t]],5)
    def bonnet(m,a,b,x1,x2,offset):
        ribbon(m,lambda t:[(s*x,top(x,z)+offset,z) for z in [mix(a,b,t)] for x in (x1,x2)],12)
    bonnet(I,1.077,1.618,.225,.434,.008)
    for j in range(5):bonnet(T,1.1+j*.103,1.13+j*.103,.234,.428,.014)
    bonnet(D,.88,2.28,.463,.474,.009)
# Offset racing stripe
for m,a,b in [(D,.012,.143),(A,.15,.18),(E,.185,.202)]:
    for start,end in [(.897,2.28),(-2.28,-1.43)]:
        ribbon(m,lambda t:[(x,top(x,z)+.007,z) for z in [mix(start,end,t)] for x in [a,b]],32)
# Curved, tapering greenhouse. Roof and screens share all perimeter points.
def roof(t,u):
    x=2*u-1
    return (x*(.6+.038*t),1.232+.045*(1-x*x)+.034*sin(pi*t),mix(-.855+.08*x*x,.019-.082*x*x,t))
def screen(front,v,u):
    x=2*u-1
    z=(1.026-.244*x*x) if front else (-1.641+.232*x*x)
    base=(x*(.791 if front else .764),top(.5*x,z)-.008,z)
    p=roof(int(front),u)
    return tuple(mix(a,b,v) for a,b in zip(base,p))
grid(D,[[roof(t,u) for u in span(16)] for t in span(10)])
for front in [True,False]:
    grid(S,[[screen(front,t,u) for u in span(20)] for t in span(10)])
    for u in (0,1):line(P,screen(front,0,u),screen(front,1,u),.034,10)
    for v in [0,1]:
        for j in range(16):line(D,screen(front,v,j/16),screen(front,v,(j+1)/16),.015,5)
for s in sides:
    u=int(s>0)
    def sideglass(t,v,extra=0):
        a,b=screen(False,t,u),screen(True,t,u)
        x,y,z=[mix(i,j,v) for i,j in zip(a,b)]
        return x+s*extra,y,z
    ribbon(G,lambda t:[sideglass(t,0),sideglass(t,1)],10)
    for a,b,m in [(0,.19,P),(.19,.245,D),(.94,1,D)]:
        ribbon(m,lambda t:[sideglass(t,a,.008),sideglass(t,b,.008)],10)
    def shoulder(t):
        a=sideglass(0,t)
        z=a[2]
        return [a,(s*shape(z)[0]*.91,shape(z)[2]-.014,z)]
    ribbon(P,shoulder,32)
    for v in (0,1):line(D if not v else P,sideglass(v,0),sideglass(v,1),.022,8)
    line(P,(s*.58,.782,-1.414),(-s*.472,1.189,-.827),.022)
    line(D,(s*.57,.33,-.65),(s*.55,1.18,-.688),.038)
    box(I,s*.38,.863,-.504,.384,.532,.216)
    line(D,sideglass(.17,.895),(s*1.016,.935,.503),.023)
    box(D,s*1.044,.947,.518,.207,.074,.147)
    box(P,s*1.044,.982,.518,.211,.026,.146)
    box(T,s*1.044,.947,.439,.166,.049,.009)
# Door race panels, block numerals oriented for reading from either side.
def number(proj,ink):
    def bar(x,y,w,h,dx=0):
        ribbon(ink,lambda t:[proj(x+t*dx+v,y+t*h) for v in (0,w)],6)
    bar(-.207,-.144,.17,.049);bar(-.207,.095,.17,.049)
    bar(-.207,-.1,.052,.2);bar(-.089,-.1,.052,.2)
    bar(.008,.095,.187,.049);bar(.013,-.144,.062,.242,.121)
for s in sides:
    def panel(x,y,depth=.027):return side(-s*(x+y*.182)+.041,.483+y,depth)
    for m,a,b in [(D,-.217,.218),(A,-.179,.18),(E,.18,.207)]:
        ribbon(m,lambda t:[panel(.572*t-.286,y,.023 if m==D else .028) for y in (a,b)],14)
    number(lambda x,y:panel(x,y,.048),D)
# Radiused endcaps and inset duct graphics.
for f in sides:
    end=2.28*f
    w,h,r=shape(end)
    def face(x,y,d=0):return x,y,f*(2.28+.097*(1-(x/w)**2)+d)
    def band(m,a,b,lo,hi,height,depth):
        ribbon(m,lambda t:[face(mix(a,b,t),mix(lo,hi,t)+v,depth) for v in [0,height]],10)
    for s in sides:
        pts=section(s,end)
        for a,b in zip(pts[:5],pts[1:6]):
            def strip(t):
                x=mix(a[0],b[0],t)
                return [(x,mix(a[1],b[1],t),end),face(x,r-.133),face(x,.173),(x,.155,end-f*.14)]
            ribbon(P,strip,6)
        def blade(m,a,b,lo,hi,height,depth=.026):
            band(m,s*a,s*b,lo,hi,height,depth)
        if f>0:
            blade(D,0,.325,.38,.398,.058,.024)
            blade(A,0,.064,.394,.425,.012,.035)
            # Recessed central air opening, paired light blades, dive planes
            ribbon(I,lambda t:[face(s*t*.575,.142,.011),face(s*t*.413,.365,.011)],12)
            blade(I,.592,.85,.151,.177,.171)
            for j in range(3):blade(T,.624,.842,.179+j*.044,.196+j*.044,.009,.036)
            blade(D,.344,.85,.362,.382,.117,.019)
            blade(H,.373,.829,.421,.458,.022,.033)
            blade(H,.714,.829,.375,.458,.024,.034)
            for j in range(3):blade(H,.482+.061*j,.518+.061*j,.389,.418,.013,.035)
            for j in range(2):
                quad(D,(s*.82,.168+j*.071,2.347),(s*1.014,.167+j*.071,2.354),
                    (s*1.034,.242+j*.071,2.077),(s*.903,.219+j*.071,2.05))
            blade(E,0,.884,.106,.115,.015,.036)
        else:
            # Continuous black tail panel and three red feather-shaped LED elements.
            blade(D,0,.922,.568,.605,.189,.015)
            blade(L,.078,.875,.69,.755,.022,.032)
            for j in range(3):
                x=.37+.154*j
                blade(L,x,x+.118,.608+j*.01,.708+j*.01,.032,.036)
            blade(I,0,.885,.221,.274,.292,.018)
            blade(E,.01,.888,.517,.568,.012,.028)
            for j in range(4):blade(T,.508,.853,.294+.051*j,.325+.051*j,.009,.028)
            # Twin upswept exhaust outlets, with recessed bore.
            for mat,rad,z0,z1 in [(T,.087,-2.297,-2.451),(I,.073,-2.319,-2.454)]:
                grid(mat,[[(s*.302+rad*cos(t*2*pi),.393+rad*sin(t*2*pi),z) for t in span(24)] for z in (z0,z1)])
            ribbon(T,lambda t:[(s*.302+rad*cos(t*2*pi),.393+rad*sin(t*2*pi),-2.453) for rad in (.073,.087)],24)
    if f<0:
        band(I,-.064,.064,.234,.234,.128,.028)
        band(L,-.048,.048,.273,.273,.047,.037)
        for j in range(-3,4):
            x=.189*j
            box(D,x,.18,-2.185,.031,.19,.539)
            box(T,x,.18,-2.458,.029,.144,.012)
        for s in sides:
            band(A,0,.068*s,.628,.669,.015,.044)
    ribbon(D,lambda t:[(x,y,f*z) for x in [(t*2-1)*1.014] for y,z in [(.103,1.925),(.094,2.444-.114*x*x),(.139,2.444-.114*x*x),(.163,1.925)]],22)
# Swept high wing with end plates, uprights and orange tips
for s in sides:
    for x in [.508,.539]:
        quad(D,(s*x,.86,-2.153),(s*x,.86,-1.779),(s*x,1.381,-2.071),(s*x,1.381,-2.192))
    line(T,(s*.521,.876,-2.17),(s*.521,1.382,-2.185),.018)
    line(D,(s*.522,.869,-1.793),(s*.522,1.38,-2.079),.019)
    quad(D,(s*1.102,1.268,-2.372),(s*1.102,1.505,-2.372),(s*1.102,1.419,-1.919),(s*1.102,1.331,-1.919))
    line(E,(s*1.102,1.503,-2.374),(s*1.102,1.42,-1.923),.012)
    box(E,s*1.096,1.394,-2.365,.03,.223,.018)
ribbon(D,lambda t:[(2.2*t-1.1,y+.029*(2*t-1)**2,z) for y,z in [(1.38,-1.955),(1.375,-2.17),(1.43,-2.36),(1.393,-2.36),(1.335,-2.161),(1.38,-1.955)]],24)
box(A,0,1.414,-2.367,1.28,.012,.012)
# Single mesh per material, assembled in Blender and exported without textures.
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
    if name=='Screen':
        bsdf.inputs['Alpha'].default_value=.79
        mat.surface_render_method='BLENDED'
    mat.use_backface_culling=False
    mesh.materials.append(mat)
bpy.ops.export_scene.gltf(filepath=str(out),export_format='GLB',export_yup=True,
    export_texcoords=False,export_tangents=False,export_animations=False,export_cameras=False)
print(out,out.stat().st_size)
