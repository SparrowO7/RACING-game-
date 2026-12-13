"""Vector Zero. Original mid-engine hypercar. Blender -b --factory-startup -P tools/blender/vector_zero.py
All dimensions in metres (lateral, up, forward). Wheel masters are instanced at runtime.
"""
from pathlib import Path
from math import sin, cos, pi, exp, sqrt
import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
out=Path(__file__).resolve().parents[2]/'assets'/'car_vector.glb'
palette={
 'Paint':(0xff2d6b,.22,.48),'Carbon':(0x111520,.39,.36),
 'Glass':(0x101e32,.125,.48),'Titanium':(0x727d88,.28,.82),
 'Accent':(0x22e3ff,.32,.18),'HeadLamp':(0xe3faff,.2,.15),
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
# Two raised fender crests flowing into a low central spine.
def shape(z):
    f=bump(z,1.36,.57)
    r=bump(z,-1.39,.72)
    nose=clamp((z-1.6)/.68)
    tail=clamp((-z-1.86)/.42)
    w=.925+.205*f+.252*r-.074*nose*nose+.026*tail
    h=.655-.105*z-.13*nose**2-.13*tail
    crest=.716+.222*f+.253*r-.277*nose*nose+.04*tail
    return w,h,crest
def floor(z):
    d=abs(abs(z)-1.37)
    if d<.433:return .386+sqrt(.433**2-d*d)
    return .138+.34*clamp((-z-1.802)/.24)
zs=sorted(set([round(mix(-2.28,2.28,t),6) for t in span(92)]+
   [round(s*1.37+.433*cos(t*pi),6) for s in sides for t in span(26)]+
   [s*1.37+u*.434 for s in sides for u in sides]))
def section(s,z):
    w,h,k=shape(z)
    y=floor(z)
    q=max(y+.026,k-.141)
    inset=.156*bump(z,-.22,.633)
    def p(x,v):return s*x,v,z
    return [p(0,h+.046),p(w*.29,h+.028),p(w*.506,h-.01),p(w*.63,mix(h,k,.41)),
        p(w*.773,k-.009),p(w*.846,k),p(w*.932,k-.027),p(w*.991,k-.078),
        p(w,q),p(w-.035-inset*.3,mix(y,q,.798)),p(w-.066-inset,mix(y,q,.317)),p(w-.011,y)]
def upper(x,z):
    row=section(1,z)
    for a,b in zip(row,row[1:]):
        if a[0]<=abs(x)<=b[0]:return mix(a[1],b[1],(abs(x)-a[0])/(b[0]-a[0]))
    return row[7][1]
def strip(m,p,q,n=18):
    ribbon(m,lambda t:[p(t),q(t)],n)
box(I,0,.157,0,1.314,.087,3.94)
for s in sides:
    rows=[section(s,z) for z in zs]
    for a,b in [(0,3),(2,9),(8,10),(9,12)]:
        grid(P,[r[a:b] for r in rows])
    # Rolled carbon lips and dark wheel wells.
    for az in (-1.37,1.37):
        def arch(t):
            def p(r,extra):
                z=az+r*cos(pi*t)
                return s*(shape(z)[0]+extra),.386+r*sin(pi*t),z
            return [p(.416,-.39),p(.417,.003),p(.433,.008),p(.446,-.005)]
        ribbon(I,lambda t:arch(t)[:2],26)
        ribbon(D,lambda t:arch(t)[1:],26)
        for end in sides:
            z=az+.433*end
            if z> -1.8:box(D,s*(shape(z)[0]-.014),.261,z,.037,.246,.021)
    # Swept hollow scallop with a floating door blade.
    def door(t):
        z=mix(-.935,.933,t)
        w,h,k=shape(z)
        y=.189+.316*(1-t)**2+.159*t**6
        return [(s*(w-.013),.139,z),(s*(w+.048),.108,z),
                (s*(w+.057),.159,z),(s*(w+.018),y,z),
                (s*(w-.067),y+.026,z)]
    ribbon(D,door,32)
    ribbon(A,lambda t:[door(t)[2],(door(t)[2][0],.177,door(t)[2][2])],32)
    def scoop(t):
        z=mix(-.932,.767,t)
        w,h,k=shape(z)
        return [(s*(w+.019),door(t*.91)[3][1],z),
                (s*(w-.015),mix(k-.066,.195,t**.8),z)]
    ribbon(I,scoop,30)
    def slash(t):
        z=mix(-.931,.794,t)
        w,h,k=shape(z)
        v=mix(k-.064,.212,t**.8)
        return [(s*(w+.011),v,z),(s*(w+.019),v+.034,z),(s*(w-.105),v+.081,z)]
    ribbon(P,slash,32)
    ribbon(A,lambda t:[slash(t)[0],(slash(t)[0][0],slash(t)[0][1]-.011,slash(t)[0][2])],32)
    for j in range(3):
        z=-.836+j*.081
        line(T,(s*(shape(z)[0]+.013),.448-j*.031,z),(s*(shape(z)[0]-.013),.627-j*.046,z+.081),.009,5)
    # Nose channels taper at the badge, flare into the windscreen.
    def bonnet(t):
        z=mix(1.135,2.253,t)
        a=.109+.264*(1-t)**.77
        return [(s*x,upper(x,z)+.009,z) for x in [a,a+.021,a+.044+.134*sin(pi*t)]]
    ribbon(D,lambda t:bonnet(t)[1:],28)
    ribbon(A,lambda t:bonnet(t)[:2],28)
    for j in range(4):
        z=1.331+j*.082
        ribbon(D,lambda t:[(s*x,upper(x,v)+.008,v) for x in [.78+.174*t] for v in (z+.058*t,z+.058*t+.035)],7)
# One-piece bubble canopy with split roof keel. Horizontal loops taper to a point.
def glass(t,a):
    z=mix(-1.596,1.269,t)
    w=.757*max(.001,sin(pi*t))**.378
    h=.545*max(.001,sin(pi*t))**1.52*(.8+.4*t)
    x=w*sin(a)
    return (x,upper(x,z)-.016+h*max(0,cos(a))**.71,z)
ts=span(52)
grid(G,[[glass(t,pi*(a-.5)) for a in span(32)] for t in ts])
for s in sides:
    for angle,m,width in [(.014,D,.026),(.829,P,.069),(.916,A,.016)]:
        ribbon(m,lambda t:[(x,y+.012,z) for a in [angle,angle+width] for x,y,z in [glass(t,s*a)]],52)
    # Flying buttresses bridge the roof to the rear shoulders.
    def bridge(t):
        z=mix(-1.956,-.412,t)
        x=mix(.891,.46,t)
        y=.952+.183*t-.091*sin(pi*t)
        return [(s*(x-.08),y-.075,z),(s*(x-.058),y,z),(s*x,y+.013,z),
                (s*(x+.062),y-.011,z),(s*(x+.067),y-.061,z)]
    ribbon(P,bridge,24)
    ribbon(D,lambda t:[bridge(t)[0],bridge(t)[-1]],24)
    line(D,(s*.727,.716,.646),(s*.993,.893,.52),.019)
    ribbon(P,lambda t:[(s*(.947+.197*t),.895+.043*sin(pi*t),.46),(s*(.947+.197*t),.897,.604-.093*t)],10)
    box(G,s*1.044,.883,.47,.182,.046,.045)
# Vented engine deck
for j in range(6):
    z=-1.565-j*.1
    w=.318+j*.046
    ribbon(D,lambda t:[(x,upper(x,v)+lift,v) for x in [mix(-w,w,t)] for v,lift in [(z,.031),(z-.083,.008)]],14)
# Deep V front fascia. Two concave inlets frame a central floating nose.
for s in sides:
    def front(t):
        x=shape(2.28)[0]*t
        y=upper(x,2.28)
        return [(s*x,y,2.28),(s*x,y-.038,2.473-.193*t*t),
                (s*x,.225+.039*t,2.457-.18*t*t),(s*x,.123,2.411-.156*t*t)]
    ribbon(P,front,26)
    def duct(t):
        x=.124+.724*t
        z=2.476-.181*(x/.87)**2
        return [(s*x,.139,z-.038),(s*x,.196+.055*sin(t*pi)+.121*t,z)]
    ribbon(I,duct,20)
    def lip(t):
        x=1.031*t
        z=2.506-.214*t*t
        return [(x*s,.091,1.886),(x*s,.092,z),(x*s,.129,z),(x*s,.147,z-.043),(x*s,.136,1.933)]
    ribbon(D,lip,20)
    ribbon(A,lambda t:[lip(t)[2],lip(t)[3]],20)
    # Two radius-matched blades sweep back over the front wheels.
    def lamp(t):
        x=.447+.435*t
        z=2.224-.356*t
        return [(s*x,upper(x,v)+.011,v) for v in [z,z-.039,z-.088,z-.119]]
    ribbon(I,lamp,22)
    for i in [0,2]:
        ribbon(H,lambda t:[(x,y+.01,z) for x,y,z in lamp(t)[i:i+2]],22)
    def running(t):
        x=.548+.256*t
        z=2.484-.193*(x/shape(2.28)[0])**2
        y=.267+.054*t
        return [(s*x,y,z),(s*x,y+.024,z)]
    ribbon(H,running,14)
    for j in range(3):
        x=.532+j*.097
        line(T,(s*x,.156,2.451-.193*(x/.87)**2),
            (s*(x+.041),.277,2.465-.193*((x+.041)/.87)**2),.009,5)
    for i in range(3):
        z=2.012+i*.071
        def gill(t):
            a=z+.113*t
            return [(s*(shape(u)[0]+.006),.199+.121*t,u) for u in [a,a+.037]]
        ribbon(D,gill,6)
    # Rear: wraparound light bridge and inset tunnels with turbine-like strakes.
    def tail(t):
        x=s*shape(-2.28)[0]*t
        z=-2.401+.121*t**3
        y=.762+.082*t*t-.062*cos(pi*t)
        return [(x,upper(x,-2.28),-2.28),(x,y+.029,z+.048),(x,y,z),
                (x,y-.139,z+.015),(x,.492,-2.277)]
    ribbon(P,lambda t:tail(t)[:3],28)
    ribbon(I,lambda t:tail(t)[2:],28)
    def neon(t):
        x,y,z=tail(t)[2]
        return [(x,y-.042,z-.012),(x,y-.074,z-.012)]
    ribbon(L,neon,28)
    def hook(t):
        x,y,z=neon(.978-.317*t)[1]
        return [(x,y-.096*t,z-.009),(x,y-.096*t-.026,z-.009)]
    ribbon(L,hook,18)
    def tunnel(t):
        a=pi*2*t
        x=.593+.364*cos(a)
        y=.424+.164*sin(a)+.094*cos(a)
        return [(s*(.562+.237*cos(a)),.482+.102*sin(a),-1.793),
                (s*x,y,-2.309+.071*cos(a)),(s*(x+.039*cos(a)),y+.034*sin(a),-2.314+.071*cos(a))]
    ribbon(D,lambda t:tunnel(t)[:2],32)
    ribbon(P,lambda t:tunnel(t)[1:],32)
    box(I,s*.568,.439,-1.832,.699,.471,.067)
    for j in range(4):
        x=.401+.132*j
        line(T,(s*x,.247+.041*j,-2.217),(s*(x-.103),.573+.027*j,-2.044),.012,5)
    # Dihedral undertray and longitudinal diffuser runners.
    def tray(t):
        x=t*1.012
        y=.132+.221*t**3
        return [(s*x,.097,-1.647),(s*x,y,-2.425+.323*t*t),
                (s*x,y+.033,-2.425+.323*t*t),(s*x,y+.079,-1.866)]
    ribbon(D,tray,26)
    ribbon(A,lambda t:[tray(t)[1],tray(t)[2]],26)
    for j in range(4):
        x=.112+.206*j
        quad(D,(s*x,.093,-1.82),(s*x,.087,-2.452+.328*x*x),
             (s*x,.272+.114*x,-2.414+.319*x*x),(s*x,.196,-1.811))
    # Raised airfoil with upswept tips, floating over the tail.
    def aero(t):
        y=.87+.127*t**3
        z=-2.387+.256*t*t
        return [(s*t*1.114,y,z),(s*t*1.114,y+.037,z),(s*t*1.114,y+.018,z+.081),
                (s*t*1.114,y-.066,z+.259),(s*t*1.114,y-.038,z+.11),(s*t*1.114,y,z)]
    ribbon(P,aero,22)
    ribbon(D,lambda t:aero(t)[:2],22)
    tip=aero(1)
    quad(D,tip[0],tip[1],tip[2],tip[3])
    quad(D,(s*.35,.725,-2.239),(s*.35,.725,-2.033),(s*.35,.871,-2.235),(s*.35,.877,-2.315))
    # Faceted central tail spine
    grid(D,[[(s*x,y,z),(0,y,z-.014)] for x,y,z in [(.263,.701,-2.364),(.196,.558,-2.385),(.26,.19,-2.39)]])
# High hexagonal centre outlet with a hot inner liner.
for m,r1,r2,z1,z2 in [(T,.188,.158,-2.436,-2.451),(E,.158,.146,-2.451,-2.45),(I,.146,.122,-2.45,-2.37)]:
    grid(m,[[(r*cos(t*2*pi),.45+.71*r*sin(t*2*pi),z) for t in span(6)] for r,z in [(r1,z1),(r2,z2)]],False)
box(L,0,.243,-2.421,.056,.073,.017)
# One tyre, one forged barrel, and a swept aero vane. The runtime repeats
# the vane for the selected garage rim and shares the result across wheels.
def lathe(m,profile,n=36):
    grid(m,[[(x,r*cos(a*2*pi),r*sin(a*2*pi)) for x,r in profile] for a in span(n)])
lathe('Tyre',[(-.151,.3),(-.16,.35),(-.145,.378),(-.122,.386),(-.061,.386),(-.054,.371),
    (-.047,.386),(.047,.386),(.054,.371),(.061,.386),(.122,.386),(.145,.378),(.16,.35),(.151,.3)])
for s in sides:
    lathe('Alloy',[(s*.147,.317),(s*.166,.321),(s*.17,.3),(s*.113,.294)])
    lathe('Alloy',[(s*.119,.068),(s*.179,.062),(s*.179,.026),(s*.16,.024)],12)
    lathe('Tyre',[(s*.1,.318),(s*.1,.001)],24)
    # Vane faces sweep from a recessed hub into the bright lip.
    def vane(t):
        a=.225*t
        r=.047+.267*t
        def v(angle,d):return (s*(.168-.036*sin(t*pi)+d),r*cos(angle),r*sin(angle))
        w=.255-.159*t
        return [v(a-w,-.014),v(a-w,0),v(a-.017,.013),v(a+w,0),v(a+w,-.014)]
    ribbon('Vane',vane,6)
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
