// Project a single shop atlas onto a continuous row of recessed windows,
// projecting canopies, illuminated fins and roof parapets. One draw per district.
import * as THREE from 'three';

function streetAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const g = canvas.getContext('2d');
  const rect = (x,y,w,h,c) => { g.fillStyle=c; g.fillRect(x,y,w,h); };
  const brands = ['VOLT   /   09','MIDNIGHT','SORA','APEX  MOTOR','RADIANT','PORT  07','TOKI','NOVA  FM'];
  const hues = ['#42efff','#ff397e','#ffab49','#67cfff','#c38aff','#36ffca','#ff6654','#7dfaff'];
  const blades = ['電光','深夜','青空','速力','光線','港町','時計','音楽'];
  let state = 814;
  const rand = () => (state = 16807 * state % 2147483647) / 2147483647;
  for (let i=0; i<8; i++) {
    g.save();
    g.translate(i%4*256,Math.floor(i/4)*512);
    const hue=hues[i], white='#fff1d5';
    rect(0,0,256,512,'#151e2e');
    // Alternating office bays, interior ceilings and three levels of mullions.
    for(let j=0;j<10;j++){
      const y=j*32+4;
      rect(3,y,202,28,'#080f19');
      for(let k=0;k<8;k++){
        const x=k*25+5;
        const lit=rand()<[.14,.31,.19,.38,.23,.15,.27,.32][i];
        rect(x,y+2,23,24,lit ? (rand()<.5?'#947a60':'#496581'):'#1d3043');
        rect(x,y+3,23,lit?3:1,lit ? (i%3===1 ? '#93b9dd':white):'#38445c');
        rect(x+3,y+7,15,4,lit?'#cfb598':'#263950');
        rect(x+7,y+14,12,12,'#152030');
        rect(x+11,y+2,1,25,'#0c1320');
        if (rand()<.36) for(let m=0;m<6;m++) rect(x,y+5+m*3,23,1,'#263342');
      }
      rect(2,y+28,200,2,'#374354');
    }
    for(const x of [2,51,151,200]) {
      rect(x,0,4,325,'#111827');
      rect(x,0,1,325,'#556476');
    }
    if(i%3===0) for(let k=0;k<10;k++) rect(3+21*k,0,4,325,'#121625');
    if(i%3===2) for(let k=0;k<5;k++) rect(2,61+64*k,201,7,'#34364a');
    rect(5,325,195,8,'#080f1c');
    rect(6,328,192,2,hue);
    rect(5,341,196,42,i%2 ? '#102032' : hue);
    g.textAlign='center'; g.fillStyle=i%2 ? hue:'#081829';
    g.font='900 27px Arial'; g.fillText(brands[i],103,372,183);
    rect(4,385,199,126,'#090e1b');
    for (let j=0;j<4;j++){
      const x=9+j*48;
      rect(x,398,42,98,i%2?'#453541':'#25405a');
      rect(x,400,42,4,white);
      rect(x+6,410,30,2,'#b8a785');
      for(let k=0;k<4;k++) {
        for(let p=0;p<7;p++) rect(x+1+p*6,430+k*13,4,6+rand()*4,rand()<.3?hue:'#76645b');
        rect(x,440+k*13,42,3,'#141827');
      }
      rect(x+19,398,3,98,'#172535');
    }
    // Change the ground floor silhouette between garages, retail and lobbies.
    if(i===0 || i===3 || i===5) {
      rect(5,396,194,105,'#0f1724');
      for(let k=0;k<16;k++) rect(8,399+k*6,188,3,'#273345');
      rect(81,397,4,100,'#111724');
      rect(125,397,4,100,'#111724');
      rect(87,415,35,25,hue);
      g.fillStyle='#151f32'; g.font='bold 19px Arial'; g.fillText('P',104,435);
    } else {
      rect(67,406,69,94,'#09182a');
      for(let k=0;k<4;k++) rect(71+k*6,410+k*5,61-k*12,2,white);
      rect(101,406,2,94,'#627386');
      rect(68,462,67,2,hue);
    }
    rect(4,389,198,5,hue);
    rect(5,502,194,2,hue);
    // Double-sided illuminated blade, with soft spill baked into the lettering.
    rect(208,0,48,512,'#0e1926');
    rect(210,4,44,206,hue);
    rect(212,6,40,202,'#101727');
    g.shadowColor=hue; g.shadowBlur=8;
    g.fillStyle=hue; g.font='bold 35px sans-serif';
    g.fillText(blades[i][0],232,68,38); g.fillText(blades[i][1],232,116,38);
    g.font='900 23px Arial'; g.fillText('0'+(i+1),232,164,38);
    rect(216,184,32,5,hue);
    g.shadowBlur=0;
    for(let k=0;k<35;k++) rect(209,224+k*6,44,2,'#344158');
    rect(209,451,45,55,hue);
    rect(209,470,45,14,white);
    g.restore();
  }
  const tex=new THREE.CanvasTexture(canvas);
  tex.colorSpace=THREE.SRGBColorSpace;
  tex.anisotropy=4;
  return tex;
}

export function addArcades(group,track,theme,quality) {
  if (theme.district==='canyon' || quality.id==='low') return;
  const pos=[],uv=[],idx=[],plots=[];
  const n=track.waypoints.length;
  const urban=theme.district==='downtown';
  // Offset blocks on opposite sides. Keep open views across the infield and
  // longer sight lines at the end of each shopping street.
  let seed=317;
  const random=()=> (seed=seed*16807%2147483647)/2147483647;
  for(const side of [-1,1]){
    // Leave the marina water, docks, grid stands and scenic gaps visible.
    if(!urban && side===1)continue;
    for(let i=0;i<n;i+=3){
      if(side<0 && (i<14||i>n-5))continue;
      const block = (Math.floor(i/3)+(side===1 ? 2 : 7))%11;
      if(track.free ? block>8 : urban ? block>6 : block>3)continue;
      const p=track.waypoints[i], normal=track._normals[i];
      const dx=normal.nx*side,dz=normal.nz*side;
      const setback=track.width/2+(track.free ? 8.7 : 9.4)+random()*4;
      const x=p.x+dx*setback,z=p.z+dz*setback;
      const w=5.4+2.9*random();
      if(plots.some(a=>Math.hypot(a.x-x,a.z-z)<a.w+w+1.6))continue;
      const office=random()<.29;
      const floors=urban ? (office ? 9+Math.floor(7*random()) : 2+Math.floor(8*random())) : 2+Math.floor(5*random());
      const h=7+floors*3.25;
      const recent=plots.filter(a=>Math.hypot(x-a.x,z-a.z)<78);
      const options=[0,1,2,3,4,5,6,7].filter(id=>!recent.some(a=>a.variant===id));
      const variant=options[Math.floor(random()*options.length)] ?? Math.floor(random()*8);
      const facade=Math.floor(random()*8);
      const at=(u,v,d)=>[x+dz*u+dx*d,v,z-dx*u+dz*d];
      const front=[-w,0,w].map(u=>at(u,0,-3.8));
      if(front.some(([a,_,b])=>track.distanceTo(a,b)<track.width/2+3.8))continue;
      plots.push({x,z,w,variant});
      let tile=variant;
      function quad(a,b,c,d,left,top,right,bottom) {
        const j=pos.length/3;
        pos.push(...a,...b,...c,...d);
        const s=tile%4*256, t=1024-Math.floor(tile/4)*512;
        for(const [u,v] of [[left,bottom],[right,bottom],[right,top],[left,top]])
          uv.push((s+u)/1024,(t-v)/1024);
        idx.push(j,j+1,j+2,j,j+2,j+3);
      }
      function wall(u,v,depth,end,lower,upper,l,t,r,b) {
        quad(at(u,lower,depth),at(v,lower,end),at(v,upper,end),at(u,upper,depth),l,t,r,b);
      }
      // Texture faces the centreline. Keep the retail floor height constant.
      if(office){
        wall(w,-w,-2,-2,0,7,3,194,201,259);
        wall(w,-w,-2.04,-2.04,4.3,4.49,215,455,241,465);
      } else wall(w,-w,-2,-2,0,7,2,335,204,510);
      wall(-w,w,4,4,0,7,211,224,249,411);
      for(const a of [-w,w]) wall(a,a,-2,4,0,7,211,224,249,411);
      tile=facade;
      // A narrower upper floor breaks up the roofline. Keep floor heights fixed.
      for(let level=0;level<floors;level+=8){
        const b=level ? w*.74 : w, f=level ? -.7 : -2;
        const low=7+level*3.25, rows=Math.min(8,floors-level);
        const high=low+rows*3.25, top=324-rows*32;
        wall(b,-b,f,f,low,high,2,top,204,324);
        wall(-b,b,4,4,low,high,2,top,204,324);
        for(const a of [-b,b])wall(a,a,f,4,low,high,3,top,99,324);
        quad(at(b,high,f),at(-b,high,f),at(-b,high,4),at(b,high,4),211,231,248,391);
        if(office)wall(b,-b,f-.02,f-.02,high-.18,high,214,456,245,466);
      }
      tile=variant;
      wall(w,-w,-3.2,-3.2,4.5,4.68,213,455,250,496);
      quad(at(w,4.5,-3.2),at(-w,4.5,-3.2),at(-w,4.5,-2),at(w,4.5,-2),211,222,249,340);
      if(track.free && (variant%2===0 || office)){
        // Lit street-level kiosks with a recessed display, contrasting cap and plinth.
        const q=side*(w-1.5);
        wall(q+.64,q-.64,-5,-5,.3,2.68,4,394,53,498);
        wall(q+.64,q-.64,-5.02,-5.02,2.43,2.69,211,471,249,481);
        for(const u of [q-.64,q+.64])wall(u,u,-5,-4,.3,2.68,211,224,249,411);
        quad(at(q-.64,2.68,-5),at(q+.64,2.68,-5),at(q+.64,2.68,-4),at(q-.64,2.68,-4),211,223,249,408);
      }
      if((track.free ? variant!==3 : !office && variant%3!==0) && h>=16) {
        const a=side*(w-1);
        wall(a,a,-3.8,-1.98,6,15,209,1,255,213);
        wall(a,a,-3.8,-1.98,15,16,211,235,250,293);
        wall(a+.08,a-.08,-3.81,-3.81,6,15,218,456,245,466);
      }
      if(office || variant%3===0) wall(w-.25,w-.38,-2.04,-2.04,7,Math.min(h,33),214,453,245,466);
    }
  }
  if(!idx.length)return;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(idx);
  const mesh=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map:streetAtlas(),side:THREE.DoubleSide}));
  mesh.name='Market arcade';
  mesh.userData.frontages=plots.length;
  mesh.userData.reflectCity=true;
  group.add(mesh);
}
