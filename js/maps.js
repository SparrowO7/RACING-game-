// Street plans in metres [x,z,corner trim]. Round junctions before converting
// to the polar control points expected by the track, minimap and AI.
function layout(vertices) {
  const points = [];
  const at = i => vertices[(i+vertices.length)%vertices.length];
  const mix = (a,b,t) => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const corners = vertices.map((v,i)=>{
    const trim = v[2] ?? 55;
    const offset = p => mix(v,p,Math.min(.49,trim/distance(v,p)));
    return [offset(at(i-1)),v,offset(at(i+1))];
  });
  for (let i=0;i<corners.length;i++) {
    const [a,v,b]=corners[i], next=corners[(i+1)%corners.length][0];
    const steps=Math.ceil((distance(a,v)+distance(v,b))/7);
    for(let j=0;j<steps;j++) {
      const t=j/steps;
      points.push(mix(mix(a,v,t),mix(v,b,t),t));
    }
    const run=Math.max(1,Math.round(distance(b,next)/7));
    for(let j=0;j<run;j++) points.push(mix(b,next,j/run));
  }
  // Even control point spacing avoids overshoot where a straight joins a bend.
  const cum=[0];
  points.push(points[0]);
  for(let i=1;i<points.length;i++) cum.push(cum[i-1]+distance(points[i-1],points[i]));
  const total=cum.at(-1), count=Math.round(total/10);
  let k=1;
  return Array.from({length:count},(_,i)=>{
    const d=total*i/count;
    while(cum[k]<d) k++;
    const [x,z]=mix(points[k-1],points[k],(d-cum[k-1])/(cum[k]-cum[k-1]));
    return [Math.atan2(z,x)*180/Math.PI,Math.hypot(x,z)];
  });
}

// Tangent circular arcs keep the slide predictable. Each group of esses
// returns to the same heading with no straight between direction changes.
function driftDocks() {
  let x = -156, z = -142, heading = 0;
  const shape = [];
  function section(length, angle = 0) {
    const steps = Math.ceil(length / 6);
    const delta = angle / steps;
    const stride = angle ? 2 * length / angle * Math.sin(delta / 2) : length / steps;
    for (let i = 0; i < steps; i++) {
      shape.push([Math.atan2(z, x) * 180 / Math.PI, Math.hypot(x, z)]);
      x += stride * Math.cos(heading + delta / 2);
      z += stride * Math.sin(heading + delta / 2);
      heading += delta;
    }
  }
  const arc = (radius, degrees) => section(radius * Math.abs(degrees) * Math.PI / 180, degrees * Math.PI / 180);
  section(100);
  for (const angle of [52, -104, 104, -104, 52]) arc(44, angle);
  section(24);
  arc(56, 180);
  section(x - 38);
  arc(37, -180);
  section(130);
  arc(51, 180);
  section(68);
  for (const angle of [63, -126, 63]) arc(53, angle);
  section(x + 223);
  arc(88, 90);
  section(112);
  arc(88, 90);
  section(67);
  return shape;
}

export const MAPS = [
  {
    name:'Voltage Park', district:'downtown', rx:1, rz:1, width:24, laps:3,
    sky:0x120e30, accent:0xff2d78, ground:0x14102a, infield:'towers', palms:false,
    elev:[[0,0],[.11,0],[.2,5],[.26,5],[.36,0],[1,0]],
    shortcuts:[{from:.39,to:.59,k:.75}],
    // East boulevard, staggered plaza, west block and diagonal return.
    shape:layout([[194,-35,0],[194,151],[55,151],[55,42],[-66,42],
      [-138,118],[-228,118],[-228,-142],[-82,-142],[12,-66],
      [97,-147],[194,-147]]),
  },
  {
    name:'Sapphire Quay', district:'marina', rx:1, rz:1, width:25, laps:3,
    sky:0x08202e, accent:0x26eed6, ground:0x0a1b24, infield:'water', palms:true,
    elev:[[0,0],[.69,0],[.78,4],[.84,4],[.94,0],[1,0]],
    shortcuts:[{from:.27,to:.66,k:.65}],
    // Port straight, yacht basin, a narrowing peninsula and the seawall.
    shape:layout([[102,133,0],[-238,133],[-238,18],[-60,18],
      [28,-134],[237,-134],[237,-28],[144,-28,90],[224,133,90]]),
  },
  {
    name:'Razor Pass', district:'canyon', rx:1, rz:1, width:23, laps:3,
    sky:0x1c1026, accent:0xffac36, ground:0x1a1118, infield:'industrial', palms:false,
    elev:[[0,0],[.1,0],[.25,6],[.38,9],[.68,9],[.8,3],[.9,0],[1,0]],
    shortcuts:[{from:.41,to:.65,k:1.05}],
    // Ridge climb, switchbacks, then a descent through the saddle.
    shape:layout([[12,147,0],[-219,147],[-219,38],[-75,38],[-75,-73],
      [-190,-73],[-190,-182],[31,-182],[110,-81],[237,-130],
      [237,25],[121,25],[121,147]]),
  },
  {
    name:'Drift Docks', district:'harbor', rx:1, rz:1, width:26, laps:2,
    sky:0x171237, accent:0xb5ff39, ground:0x141622, infield:'industrial', palms:false,
    drift:true, shape:driftDocks(),
  },
];
