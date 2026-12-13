import assert from 'node:assert/strict';
import { Net } from '../js/net.js';
import { motion, acceptState, hostContacts, receiveContacts } from '../js/net-contacts.js';

const car=(seat,x,z,v)=>({seat,position:{x,y:0,z},vel:{x:0,z:v},heading:0,steer:0,yawRate:0});
const state=(g,seq)=>({t:'state',round:g.round,...motion(g.players[0].car),seq,ack:g.hitId,stamp:performance.now()});
const remote=(g,slot)=>g.remotes.find(r=>r.slot===slot);

for (const relay of [false,true]) {
  const room=[0,1,2,3].map(slot=>{
    const net=new Net();
    Object.assign(net,{slot,role:slot?'guest':'host',transport:relay?'relay':'p2p',connected:true});
    const g={net,mode:'online',round:7,hitId:0,finishSeats:[],race:{phase:'racing'},
      track:{constrain(){}},clockOffsets:new Map(),effects:[],_contactEffects(h){this.effects.push(...h)},
      players:[{car:car(slot,slot===0?50:slot===3?80:0,slot===2?3.5:0,slot===1?25:0)}],
      remotes:[0,1,2,3].filter(i=>i!==slot).map(i=>({slot:i,car:car(i,0,0,0),buf:[]}))};
    net.on('contacts',m=>receiveContacts(g,m));
    net.on('state',m=>acceptState(g,remote(g,m.from),m));
    return g;
  });
  const [host,a,b,observer]=room;
  let lost,drop=true;
  const deliver=(slot,m)=>{
    if (slot===2 && drop) {lost=m;drop=false;return;}
    room[slot].net._fromHost(structuredClone(m));
  };
  host.net._relayPub=(_,m)=>deliver(m.to,m);
  for (const guest of room.slice(1)) {
    const slot=guest.net.slot;
    host.net.links.set(slot,{slot,id:slot,broker:relay,conn:{send:m=>deliver(slot,m)}});
  }
  const send=(g,seq)=>host.net._fromGuest(host.net.links.get(g.net.slot),state(g,seq));
  for (const g of room.slice(1)) send(g,1);
  hostContacts(host,1/120);
  assert.equal(host.hitId,1);
  assert(a.players[0].car.vel.z<25);
  assert.equal(b.hitId,0);
  assert.equal(observer.hitId,0);
  assert.equal(observer.effects.length,1);
  assert.equal(remote(observer,1).buf[0].f, motion(a.players[0].car).f);
  hostContacts(host,1/120);
  assert.equal(host.hitId,1);
  remote(host,2).sentAt-=250;
  send(b,2);
  assert.equal(b.hitId,1);
  const speed=b.players[0].car.vel.z;
  assert(speed>0);
  b.net._fromHost(lost);
  b.net._fromHost({...lost,id:20,round:6});
  assert.equal(b.players[0].car.vel.z,speed);
  assert.equal(b.effects.length,1);
  send(a,3);send(b,3);
  assert.equal(remote(host,2).pending,null);
  assert.equal(acceptState(host,remote(host,2),{...state(b,4),ack:0}),false);
  assert.equal(acceptState(host,remote(host,2),state(b,2)),false);
  host.net._fromGuest({slot:1},{...lost,id:99});
  assert.equal(host.hitId,1);
  host.players[0].car=car(0,80,-3.5,26);
  hostContacts(host,1/120);
  assert(host.players[0].car.vel.z<26 && observer.players[0].car.vel.z>0);
  assert.equal(observer.hitId,2);
  console.log('PASS simulated four seats, '+(relay?'relay':'direct')+' routing, guest/guest and host/guest hits, observers, lost hit, duplicates and stale states');
}
