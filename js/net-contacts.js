import { resolveCarCollisions } from './physics.js';

const round = v => Math.round(v * 100) / 100;
const finite = (o, keys) => o && keys.every(k => Number.isFinite(o[k]));
const validMotion = m => finite(m, ['x','y','z','h','s','f','l','k','yaw']);

// Read actual velocity: the drivetrain's cached speeds predate the collision.
export function motion(c) {
  const sin = Math.sin(c.heading), cos = Math.cos(c.heading);
  return {
    x:round(c.position.x), y:round(c.position.y), z:round(c.position.z),
    h:round(c.heading), s:round(c.steer), yaw:round(c.yawRate),
    f:round(sin*c.vel.x + cos*c.vel.z), l:round(cos*c.vel.x - sin*c.vel.z),
    k:Math.round(Math.hypot(c.vel.x,c.vel.z)*3.6),
    n:+!!c.nosActive, d:+!!c.drifting, b:+!!c._braking,
  };
}

function buffer(r, m, now) {
  r.buf.push({...m,rt:now});
  if (r.buf.length>30) r.buf.shift();
}

export function acceptState(g,r,m) {
  if (!validMotion(m) || !Number.isFinite(m.stamp) || !Number.isSafeInteger(m.seq) ||
      m.seq <= (r.seq || 0) || !Number.isSafeInteger(m.ack) || m.ack < 0) return false;
  if (g.net.role==='host' && m.ack > g.hitId) return false;
  const now=performance.now();
  r.seq=m.seq;
  if (r.pending && m.ack < r.pending.id) {
    // An in-flight pre-impact state cannot undo the hit. Retry on lost relay packets.
    if (now-r.sentAt>180) {
      r.sentAt=now;
      g.net.sendTo(r.slot,r.pending);
    }
    return false;
  }
  if (m.ack < (r.minAck || 0)) return false;
  r.minAck=m.ack;
  r.pending=null;
  buffer(r,m,now);
  if (g.net.role==='host') {
    // Keep collision bodies separate from the delayed render interpolation.
    const age=Math.min(0.18,Math.max(0,(now-m.stamp+(g.clockOffsets.get(r.slot) || 0))/1000));
    const sin=Math.sin(m.h), cos=Math.cos(m.h);
    const vx=sin*m.f+cos*m.l, vz=cos*m.f-sin*m.l;
    r.body={seat:r.slot,spec:r.car.spec,heading:m.h,steer:m.s,yawRate:m.yaw,
      position:{x:m.x+vx*age,y:m.y,z:m.z+vz*age},vel:{x:vx,z:vz},
      nosActive:m.n,drifting:m.d,_braking:m.b};
    r.received=now;
  }
  return true;
}

function correctRemote(r,p,id,now) {
  r.buf.length=0;
  r.minAck=id;
  buffer(r,p,now);
}

export function hostContacts(g,h) {
  const now=performance.now(), cars=[];
  if (g.race.phase==='racing') cars.push(g.players[0].car);
  for (const r of g.remotes) {
    const c=r.body;
    if (!c || r.pending || now-r.received>350 || g.finishSeats.includes(r.slot)) continue;
    c.position.x+=c.vel.x*h;
    c.position.z+=c.vel.z*h;
    cars.push(c);
  }
  if (cars.length<2) return;
  const before=cars.map(c=>[c.position.x,c.position.z,c.vel.x,c.vel.z,c.yawRate]);
  const hits=resolveCarCollisions(cars);
  if (!hits.length) return;
  const changes=[];
  cars.forEach((c,i)=>{
    if (!hits.some(hit=>hit.a===c || hit.b===c)) return;
    const [x,z,vx,vz,yaw]=before[i];
    changes.push({slot:c.seat,...motion(c),dx:c.position.x-x,dz:c.position.z-z,
      dvx:c.vel.x-vx,dvz:c.vel.z-vz,dyaw:c.yawRate-yaw});
  });
  const packet={t:'contacts',round:g.round,id:++g.hitId,changes,
    hits:hits.map(({a,b,x,z,impact})=>({a:a.seat,b:b.seat,x,z,impact}))};
  for (const p of changes) {
    const r=g.remotes.find(r=>r.slot===p.slot);
    if (!r) continue;
    correctRemote(r,p,packet.id,now);
    r.pending=packet;
    r.sentAt=now;
  }
  g.net.send(packet);
  g._contactEffects(hits);
}

export function receiveContacts(g,m) {
  if (g.net.role!=='guest' || g.mode!=='online' || g.preparing || m.round!==g.round ||
      !Number.isSafeInteger(m.id) || !Array.isArray(m.changes) || !Array.isArray(m.hits) ||
      m.changes.length>4 || m.hits.length>6 ||
      !m.changes.every(p=>validMotion(p) && finite(p,['slot','dx','dz','dvx','dvz','dyaw'])) ||
      !m.hits.every(hit=>finite(hit,['a','b','x','z','impact']))) return;
  const now=performance.now(), me=g.players[0].car;
  const mine=m.changes.find(p=>p.slot===me.seat);
  // Only acknowledge hits affecting this owner. A later unrelated event must
  // never acknowledge a lost impulse or prevent its retransmission.
  if (mine && m.id>g.hitId) {
    g.hitId=m.id;
    if (g.race.phase==='racing') {
      me.position.x+=mine.dx; me.position.z+=mine.dz;
      me.vel.x+=mine.dvx; me.vel.z+=mine.dvz;
      me.yawRate=Math.max(-2.9,Math.min(2.9,me.yawRate+mine.dyaw));
      g.track.constrain(me);
    }
    g._netAcc=g.net.sendInterval;
  }
  for (const p of m.changes) {
    const r=g.remotes.find(r=>r.slot===p.slot);
    if (r && m.id>(r.minAck || 0)) correctRemote(r,p,m.id,now);
  }
  if (m.id <= (g.lastEffect || 0)) return;
  g.lastEffect=m.id;
  const car=slot=>slot===me.seat?me:g.remotes.find(r=>r.slot===slot)?.car;
  g._contactEffects(m.hits.map(hit=>({...hit,a:car(hit.a),b:car(hit.b)})));
}
