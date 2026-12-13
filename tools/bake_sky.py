"""Offline sky baker. Run with NumPy and Pillow from any working directory."""
from pathlib import Path
import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / 'assets'
W, H = 2048, 544
rng = np.random.default_rng(2407)
table = rng.random((512, 512), dtype=np.float32)
az = (np.arange(W, dtype='f')[None, :] + .5) * (2*np.pi/W)
alt = 90 - (np.arange(H, dtype='f')[:, None] + .5) * (96/H)
el = np.radians(alt)
r = np.cos(el) / (.105 + np.maximum(0, np.sin(el)))
x, y = r*np.cos(az), r*np.sin(az)

def sat(a):
    return np.clip(a, 0, 1)

def mix(a, b, t):
    return a + (b-a)*t

def noise(a, b):
    i, j = np.floor(a).astype('i'), np.floor(b).astype('i')
    u, v = a-i.astype('f'), b-j.astype('f')
    u, v = u*u*(3-2*u), v*v*(3-2*v)
    return mix(mix(table[i&511,j&511], table[(i+1)&511,j&511], u),
               mix(table[i&511,(j+1)&511], table[(i+1)&511,(j+1)&511], u), v)

def turbulence(a, b, n):
    field = 0
    for k in range(n):
        field += (.57**k)*(noise(a,b)-.5)
        a, b = 1.64*a+1.24*b+12, 1.64*b-1.24*a-8
    return field

def rgb(a):
    return a[...,None]

# Project two cloud layers onto a continuous hemisphere. Warp the banks
# before adding detail, then sample optical depth towards the light.
warp = turbulence(x*1.5, y*1.5, 5)
bank = turbulence(x*1.3+.38*warp+17, y*1.1+.32*warp, 9)
veil = turbulence(x*1.9+warp*.32, y*.43+31, 7)
detail = turbulence(x*7+warp, y*6+23, 6)
fade = sat(alt/6)*sat((87-alt)/27)
for name, palette, bearing, height, core, rim in [
    ('dusk', ['d98684','ff9958','fd9a70','b27291','535589','283e72','11244e'],
     73, 11, [56,45,87], [255,158,105]),
    ('day', ['cfdfed','badcf7','94c6f2','68acee','428dda','2269be','154da1'],
     146, 52, [122,150,184], [255,255,255]),
    ('night', ['362456','452765','31205a','23194a','16163a','10112e','090c22'],
     240, 24, [13,15,36], [69,66,109])
]:
    colors = np.array([list(bytes.fromhex(c)) for c in palette])
    sky = np.stack([np.interp(alt, [0,4,10,18,30,52,90], c)
                    for c in colors.T], axis=-1).astype('f')
    h = np.radians(height)
    angle = np.degrees(np.arccos(np.clip(np.sin(el)*np.sin(h)+
        np.cos(el)*np.cos(h)*np.cos(az-np.radians(bearing)), -1, 1)))
    glow = np.exp(-angle/22)
    if name == 'dusk':
        sky = mix(sky, np.array([255,195,91], 'f'), rgb(glow**.64))
    sky = mix(sky, np.array(rim,'f'), rgb(fade*.36*sat(veil*2+.15)))
    density = bank + detail*.22 - .05 - .34*np.exp(-(angle/10)**2)
    cover = fade * (1-np.exp(-np.maximum(0,density)*10))
    depth = sat(density*3.8)
    shadow = sum(np.roll(depth, shift, axis=0) for shift in (2,6,13,26))*.25
    light = sat(1.06 - depth*.46 - shadow*.50 + detail*.34)
    if name == 'dusk':
        light *= .33 + .67*np.exp(-alt/26)
        light += .24*sat(depth - np.roll(depth,-9,axis=0))
        light = sat(light + .65*glow)
    cloud = mix(np.array(core,'f'), np.array(rim,'f'), rgb(light))
    sky = mix(sky, cloud, rgb(cover))
    if name != 'night':
        sky += rgb(glow**2.2)*np.array([94,74,48], 'f')
        sky += rgb(np.exp(-angle/3.5))*np.array([110,94,96], 'f')
        sky = mix(sky, np.array([255,255,246],'f'), rgb(sat((1.85-angle)*5)))
    pixels = np.clip(sky + rng.uniform(-.7,.7,sky.shape[:2]+(1,)),0,255).astype('uint8')
    Image.fromarray(pixels).save(OUT / f'sky-{name}.webp', quality=93)
