const mix = (a,b,t) => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

// Street plans in metres [x,z,corner trim]. Round junctions before converting
// to the polar control points expected by the track, minimap and AI.
function layout(vertices) {
  const points = [];
  const at = i => vertices[(i+vertices.length)%vertices.length];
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
  return polarLoop(points);
}

function polarLoop(points) {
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

// The grid is partway up the left diagonal. Each vertex carries a bend
// radius in metres. Tangent arcs let the driver hold one steering angle
// through each hairpin and the two shoulders of the upper loop.
function driftDocks() {
  const corners = [
    [-330, -74, 41], [244, -74, 49], [170, 306, 37],
    [-156, -280, 84], [151, -280, 84], [-120, 228, 38],
  ];
  const angle = (a,b) => Math.atan2(b[1]-a[1], b[0]-a[0]);
  const offset = (p,h,d) => [p[0]+d*Math.cos(h), p[1]+d*Math.sin(h)];
  const start = offset(corners[5], angle(corners[5],corners[0]), 133);
  const samples = [start];
  for (const [i,v] of corners.entries()) {
    const from = angle(corners.at(i-1),v);
    const to = angle(v,corners[(i+1)%corners.length]);
    const turn = Math.atan2(Math.sin(to-from), Math.cos(to-from));
    const r = v[2], side = Math.sign(turn);
    const entry = offset(v,from,-r*Math.tan(Math.abs(turn)/2));
    const centre = offset(entry,from+side*Math.PI/2,r);
    const steps = Math.ceil(r*Math.abs(turn)/2);
    for (let k=0;k<=steps;k++) {
      samples.push(offset(centre,from-side*Math.PI/2+turn*k/steps,r));
    }
  }
  return polarLoop(samples);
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
    drift:true, shape:driftDocks(), recordKey:'Drift Docks - Triple Crossing',
    // Left to right on the middle deck, up the high diagonal, back at street level.
    flyovers:3, elev:[[0,0],[.108,0],[.174,9.5],[.252,9.5],[.318,0],
      [.325,0],[.404,9.5],[.456,9.5],[.534,19],[.61,19],
      [.682,9.5],[.736,9.5],[.805,0],[1,0]],
  },
];
