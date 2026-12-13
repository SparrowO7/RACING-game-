"""Tandem RX. Original widebody drift coupe. Blender -b --factory-startup -P tools/blender/tandem.py
All dimensions in metres (lateral, up, forward). Wheel masters are instanced at runtime.
"""
from pathlib import Path
from math import sin, cos, pi, exp, sqrt
import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
out=Path(__file__).resolve().parents[2]/'assets'/'car_drifter.glb'
palette={
 'Paint':(0xf0f4ff,.22,.48),'Carbon':(0x111520,.39,.36),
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

# Long hood, compact notchback glasshouse and bolt-on overfenders.
axle=1.35
radius=.36
def profile(z):
    bulge=bump(abs(z),axle,.53)
    width=.934+.06*bulge-.067*(abs(z)/2.27)**9
    crown=.936-.039*z-.105*clamp((z-1.67)/.6)
    return width,crown
def section(s,z):
    w,h=profile(z)
    d=abs(abs(z)-axle)
    floor=radius+sqrt(max(0,.414**2-d*d)) if d<=.414 else .145
    def p(x,y):return s*x,y,z
    return [p(0,h+.031),p(.532,h+.019),p(.708,h),p(w*.9,h+.017),
            p(w,h-.041),p(w+.005,max(floor+.018,h-.142)),p(w-.025,floor)]
def top(x,z):
    row=section(1,z)
    for a,b in zip(row,row[1:]):
        if a[0]<=abs(x)<=b[0]:return mix(a[1],b[1],(abs(x)-a[0])/(b[0]-a[0]))
    return row[-1][1]
def sheet(m,rows):
    for i in range(len(rows[0])-1):grid(m,[r[i:i+2] for r in rows])
def plate(m,points):
    v,f,sm=data[m]
    k=len(v)
    v.extend((x,-z,y) for x,y,z in points)
    for i in range(1,len(points)-1):
        f.append((k,k+i,k+i+1));sm.append(False)
def circle(x,y,z,r,n=24):
    return [(x+r*cos(2*pi*t),y+r*sin(2*pi*t),z) for t in span(n)]
def disk(m,x,y,z,r,n=24):plate(m,circle(x,y,z,r,n)[:-1])
zs=sorted(set([round(4.54*t-2.27,6) for t in span(52)]+
    [round(s*axle+.414*cos(pi*t),6) for t in span(18) for s in sides]+
    [s*axle+a*.415 for s in sides for a in sides]))
box(I,0,.152,0,1.38,.11,4.45)
for s in sides:
    sheet(P,[section(s,z) for z in zs])
    for az in [-axle,axle]:
        # Wrapped, riveted fender extensions. Keep the inner wheelhouse dark.
        def flare(t):
            a=t*pi
            def point(r,x):
                z=az+r*cos(a)
                w=profile(z)[0]
                return (s*(w+x),radius+r*sin(a),z)
            return [point(.4,-.32),point(.4,.102),point(.414,.13),point(.448,.124),point(.508,.055),point(.538,-.008)]
        ribbon(I,lambda t:flare(t)[:2],20)
        ribbon(D,lambda t:flare(t)[1:3],20)
        sheet(P,[flare(t)[2:] for t in span(20)])
        for a in sides:
            z=az+a*.415
            w=profile(z)[0]
            grid(P,[[ (s*(profile(v)[0]+dx),y,v) for v,dx in [(z,.129),(z+a*.1,.058),(z+a*.135,-.025)]] for y in [.14,.365]])
        for t in [.06,.20,.35,.5,.65,.8,.94]:
            x,y,z=flare(t)[4]
            box(D,x+s*.008,y,z,.022,.024,.024)
    # Side skirts and two-tone diagonal graphics following the door skin.
    box(D,s*.984,.132,0,.216,.077,1.89)
    box(A,s*1.094,.137,0,.008,.025,1.85)
    def door(y,z):
        row=section(1,z)
        x=mix(row[-1][0],row[-2][0],clamp((y-.145)/(row[-2][1]-.145)))
        return (s*(x+.009),y,z)
    for m,start,width,dy in [(D,-.79,.26,.61),(A,-.473,.15,.61),(A,-.26,.052,.47),(D,-.14,.045,.36)]:
        ribbon(m,lambda t:[door(.183+t*dy,start+q+t*dy*.94) for q in [0,width]],10)
    for z in [-.748,.8]:
        ribbon(D,lambda t:[door(.2+t*.55,z+q) for q in [0,.009]],3)
    box(D,s*.949,.756,-.543,.047,.036,.18)
    # Louvered hood vents and a raised power bulge.
    for j in range(5):
        z=1.18+.12*j
        ribbon(I,lambda t:[(s*x,top(x,v)+.008,v) for x in [.195+.33*t] for v in [z+.065*t,z+.065*t+.069]],6)
        ribbon(D,lambda t:[(s*x,top(x,v)+dh,v) for x in [.195+.33*t] for v,dh in [(z+.065*t,.026),(z+.065*t+.048,.013)]],6)
    ribbon(D,lambda t:[(s*x,top(x,z)+.006,z) for x in [.693,.703] for z in [.77+1.49*t]],18)
# Tucked roof, slim A-pillars, dark quarter windows and thick rear pillars.
def roof(t,u):
    x=2*u-1
    return (.631*x,1.338-.055*x*x+.035*sin(pi*t),mix(-.884+.09*x*x,.204-.086*x*x,t))
def glass(front,t,u):
    x=2*u-1
    z=(.983-.187*x*x) if front else (-1.713+.244*x*x)
    a=(.786*x,top(.786*x,z)-.012,z)
    return tuple(mix(i,j,t) for i,j in zip(a,roof(int(front),u)))
grid(P,[[roof(t,u) for u in span(14)] for t in span(8)])
for front in [True,False]:
    grid(G,[[glass(front,t,u) for u in span(18)] for t in span(6)])
    for u in (0,1):line(P,glass(front,0,u),glass(front,1,u),.035)
for s in sides:
    def side(t,v):
        return tuple(mix(i,j,v) for i,j in zip(glass(False,t,int(s>0)),glass(True,t,int(s>0))))
    ribbon(G,lambda t:[side(t,.21-.084*t),side(t,.37)],8)
    ribbon(G,lambda t:[side(t,.395),side(t,1)],8)
    ribbon(P,lambda t:[side(t,0),side(t,.21-.084*t)],8)
    ribbon(D,lambda t:[side(t,.37),side(t,.395)],6)
    line(P,side(1,0),side(1,1),.024)
    ribbon(P,lambda t:[side(0,t),(s*.843,top(.843,side(0,t)[2])-.012,side(0,t)[2])],20)
    line(D,(s*.775,.927,.61),(s*1.025,.987,.563),.026)
    box(D,s*1.019,1.011,.547,.194,.082,.126)
    box(A,s*1.02,1.048,.55,.195,.019,.128)
    box(T,s*1.017,1.013,.481,.156,.053,.009)
    # Cross brace visible from the back.
    line(A,(s*.54,1.275,-.797),(-s*.53,.956,-1.32),.021)
# Stepped bumpers with recessed centre panels.
for f in sides:
    for s in sides:
        def bumper(t):
            x=profile(f*2.27)[0]*t
            z=2.27+.062*(1-t*t)
            y=top(x,2.27*f)
            return [(s*x,y,2.27*f),(s*x,(.686 if f>0 else .912)-.031*t*t,z*f),
                (s*x,(.494 if f>0 else .609),z*f),(s*x,.457,(z+.034)*f),
                (s*x,.171,(z+.022)*f),(s*x,.114,2.2*f)]
        for j,m in enumerate([P,I,P,P,D]):
            ribbon(m,lambda t:bumper(t)[j:j+2],16)
        # Fill the rounded bumper corners all the way to the quarter panels.
        edge=bumper(1)
        for k in range(1,len(edge)-1):
            plate(P,[edge[0],edge[k],edge[k+1]])
        box(P,s*.876,.31,2.11*f,.115,.326,.39)
for s in sides:
    # Paired projector blades, side ducts and exposed intercooler.
    def lens(t):
        x=.326+.518*t
        z=2.345-.074*x*x
        y=.563+.048*t
        return [(s*x,y+h,z) for h in [-.057,-.04,-.012,.016,.036]]
    ribbon(D,lens,10)
    for i in [1,3]:ribbon(H,lambda t:[(x,y,z+.008) for x,y,z in lens(t)[i:i+2]],10)
    box(I,s*.731,.311,2.339,.257,.212,.063)
    for j in range(2):box(D,s*.727,.27+.078*j,2.377,.238,.019,.022)
    for j in range(2):
        plate(D,[(s*.811,.194+j*.088,2.395),(s*1.038,.217+j*.088,2.329),(s*1.008,.328+j*.088,1.969)])
    # Quad red ring tail lamps, smoked black plinth and inset reverse lights.
    for x in [.501,.747]:
        z=-2.361+.069*x*x
        grid(D,[circle(s*x,.765,z+.055,.123),circle(s*x,.765,z,.119)])
        disk(I,s*x,.765,z,.119)
        grid(L,[circle(s*x,.765,z-.007,.101),circle(s*x,.765,z-.009,.071)])
        disk(T,s*x,.765,z-.011,.033,12)
    box(T,s*.272,.724,-2.34,.104,.042,.016)
    # Stanchions, swept wing tips and an upper Gurney flap.
    for a,b in [((.43,.965,-2.108),(.56,1.429,-2.196)),((.43,.968,-1.888),(.56,1.404,-2.136))]:
        line(D,(s*a[0],*a[1:]),(s*b[0],*b[1:]),.027)
    def wing(t):
        x=s*1.116*t
        y=1.42+.044*t*t
        z=-2.192-.113*t*t
        return [(x,y+.076,z-.128),(x,y+.012,z-.127),(x,y-.046,z+.161),(x,y-.003,z+.216),(x,y+.048,z-.115)]
    sheet(D,[wing(t) for t in span(10)])
    ribbon(A,lambda t:[(x,y,z-.005) for x,y,z in wing(t)[:2]],10)
    plate(D,[(s*1.117,1.31,-2.455),(s*1.117,1.635,-2.478),(s*1.117,1.56,-2.142),(s*1.117,1.418,-2.01)])
    line(A,(s*1.117,1.635,-2.478),(s*1.117,1.56,-2.142),.011)
    for i in [1,2]:
        x=s*i*.183
        plate(D,[(x,.084,-2.412),(x,.257,-2.366),(x,.126,-1.87)])
box(I,0,.311,2.366,1.13,.257,.036)
for i in range(6):box(T,0,.217+.036*i,2.391,.973,.018,.013)
box(D,0,.117,2.215,1.97,.046,.458)
box(A,0,.119,2.448,1.973,.017,.013)
for s in sides:
    # Recessed rear corner vents and a wraparound bumper lip.
    for j in range(3):
        box(I,s*.744,.362+j*.048,-2.345,.211,.026,.027)
    box(D,s*.878,.146,-2.13,.154,.081,.461)
    line(A,(s*.944,.126,-2.354),(s*.947,.126,-1.896),.011)
    line(A,(s*.944,.126,-2.354),(s*.758,.111,-2.409),.011)
    for x in [.083,.244,.405]:
        box(D,s*x,.163,-2.384,.026,.171,.149)
box(D,0,.196,-2.332,1.73,.155,.132)
box(I,0,.453,-2.375,.579,.239,.026)
box(T,0,.455,-2.392,.478,.164,.012)
# Geometric RX monogram on the plate.
for a,b in [((-.127,-.056),(-.127,.056)),((-.127,.056),(-.04,.056)),((-.04,.056),(-.04,.001)),((-.04,.001),(-.127,.001)),((-.09,0),(-.028,-.056)),((.031,.056),(.132,-.056)),((.031,-.056),(.132,.056))]:
    line(I,(-a[0],.455+a[1],-2.407),(-b[0],.455+b[1],-2.407),.011,5)
# Offset titanium cannon, rolled lip and dark bore.
grid(T,[circle(-.59,.244,-2.324,.122),circle(-.647,.26,-2.522,.132),circle(-.647,.26,-2.526,.108)])
grid(I,[circle(-.647,.26,-2.526,.108),circle(-.616,.253,-2.42,.104)])
disk(I,-.616,.253,-2.42,.104)
box(A,.609,.254,-2.419,.047,.191,.05)
# Deep stepped dish with an inset hub and curved spoke master.
def lathe(m,profile,n=32):
    grid(m,[[(x,r*cos(a*2*pi),r*sin(a*2*pi)) for x,r in profile] for a in span(n)])
lathe('Tyre',[(-.146,.27),(-.156,.315),(-.137,.348),(-.114,.36),(.114,.36),(.137,.348),(.156,.315),(.146,.27)])
for s in sides:
    lathe('Alloy',[(s*.129,.274),(s*.166,.283),(s*.17,.269),(s*.158,.263),(s*.102,.251),(s*.091,.238)])
    lathe('Alloy',[(s*.079,.067),(s*.122,.059),(s*.122,.011)],12)
    lathe('Tyre',[(s*.068,.276),(s*.068,.001)],24)
    def vane(t):
        r=.046+.21*t
        a=.18*t
        w=.235-.144*t
        def v(angle,d):return (s*(.107-.028*sin(pi*t)+d),r*cos(angle),r*sin(angle))
        return [v(a-w,-.011),v(a-w,0),v(a,.014),v(a+w,0),v(a+w,-.011)]
    sheet('Vane',[vane(t) for t in [0,.36,.78,1]])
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
                obj.location=(side*(.949 if rear>0 else .938),rear*1.35,.36)
                obj.rotation_euler.x=(i//2)*2*pi/5+(.04 if i%2 else 0)
                obj.scale.x=1.09 if rear>0 else 1
                if i%2:obj.scale.y=-1
    bpy.data.objects.remove(ob,do_unlink=True)
bpy.ops.wm.save_as_mainfile(filepath=str(Path(__file__).with_name('Tandem.blend')),compress=True)