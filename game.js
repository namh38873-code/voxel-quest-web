import * as THREE from 'three';
/* VOXEL QUEST — original voxel third-person adventure. All art built from boxes in code. */
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
function angLerp(a,b,t){let d=(b-a)%(Math.PI*2);if(d>Math.PI)d-=Math.PI*2;if(d<-Math.PI)d+=Math.PI*2;return a+d*t;}
/* seeded rng so world is same every load */
let seed=1234567;const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
const rr=(a,b)=>a+rnd()*(b-a);

/* ---------- renderer / scene ---------- */
const renderer=new THREE.WebGLRenderer({canvas:$('c'),antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.8));
renderer.setSize(innerWidth,innerHeight);
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.outputColorSpace=THREE.SRGBColorSpace;
const scene=new THREE.Scene();
scene.background=new THREE.Color(0x8ecfec);
scene.fog=new THREE.Fog(0xa8d4ee,46,118);
const camera=new THREE.PerspectiveCamera(58,innerWidth/innerHeight,0.1,300);
addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
const hemi=new THREE.HemisphereLight(0xcfe8ff,0x6a8f4f,0.95);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xffe3b3,2.4);
sun.castShadow=true;
const LIGHT_RENDER=params.has('shot')||params.has('test');
sun.shadow.mapSize.set(LIGHT_RENDER?1024:2048,LIGHT_RENDER?1024:2048);
sun.shadow.camera.left=-34;sun.shadow.camera.right=34;sun.shadow.camera.top=34;sun.shadow.camera.bottom=-34;
sun.shadow.camera.near=1;sun.shadow.camera.far=120;sun.shadow.bias=-0.0006;
scene.add(sun);scene.add(sun.target);

/* ---------- terrain height ---------- */
const WX=64,WZ0=-88,WZ1=58; // world bounds x[-WX,WX] z[WZ0,WZ1]
function smoothRect(x,z,x0,x1,z0,z1,feather){
  const dx=Math.max(x0-x,0,x-x1),dz=Math.max(z0-z,0,z-z1);
  const d=Math.hypot(dx,dz);return clamp(1-d/feather,0,1);
}
function pathH(z){return z>=-40?2.4:Math.min(4.4,2.4+(-z-40)*0.09);}
function rawHeight(x,z){
  let h=2.2;
  h+=Math.max(0,Math.abs(x)-26)*0.20;                       // side hills / cliffs
  h+=Math.max(0,-z-44)*0.08;                                // rise to temple
  if(x>30&&z<-8)h+=(x-30)*0.16+Math.max(0,-z-20)*0.05;      // east mountains
  if(x<-34&&z<-16)h+=(-x-34)*0.14;                          // west highlands
  h+=Math.sin(x*0.32)*Math.cos(z*0.27)*0.75+Math.sin((x+z)*0.16)*0.6+Math.sin(x*0.09-z*0.13)*0.8;
  h-=Math.exp(-Math.pow(z-5,2)/4.5)*3.4;                    // river channel
  const dl=Math.hypot(x-40,z-18);if(dl<14)h-=(14-dl)*0.36;  // lake east
  const dp=Math.hypot(x+38,z-4);if(dp<9)h-=(9-dp)*0.32;     // meadow pond west
  if(z>38)h-=(z-38)*0.30;                                   // south beach
  // flatten zones
  let f=smoothRect(x,z,-16,16,10,32,5);h=lerp(h,2,f);       // village
  f=smoothRect(x,z,-14,14,-86,-64,5);h=lerp(h,4.4,f);       // boss arena / temple
  f=smoothRect(x,z,-17,17,-64,-52,4);h=lerp(h,4.0,f);       // temple approach
  f=smoothRect(x,z,-50,-33,-48,-32,5);h=lerp(h,3.0,f);      // cave clearing west
  f=smoothRect(x,z,-46,-20,-6,26,7);h=lerp(h,2.6,f);        // meadow west (gentle)
  f=smoothRect(x,z,26,46,-40,-18,6);h=lerp(h,5.2,f);        // hills ruins plateau
  f=smoothRect(x,z,-34,42,40,52,5);h=lerp(h,1.85,f);         // sandy beach
  if(!(z>1.5&&z<8.5)){                                      // dirt path (not over river)
    f=smoothRect(x,z,-2.2,2.2,-66,40,3.5);h=lerp(h,pathH(z),f);
  }
  return h;
}
const heightCache=new Map();
function heightInt(x,z){
  x=clamp(Math.round(x),-WX,WX);z=clamp(Math.round(z),WZ0,WZ1);
  const k=x+','+z;let v=heightCache.get(k);
  if(v===undefined){v=Math.round(rawHeight(x,z));heightCache.set(k,v);}
  return v;
}
function groundHeight(x,z){
  if(Math.abs(x)<1.9&&z>1.2&&z<8.8)return 2.15;             // bridge deck
  const x0=Math.floor(x),z0=Math.floor(z),fx=x-x0,fz=z-z0;
  const a=heightInt(x0,z0),b=heightInt(x0+1,z0),c=heightInt(x0,z0+1),d=heightInt(x0+1,z0+1);
  return lerp(lerp(a,b,fx),lerp(c,d,fx),fz);
}
const isPath=(x,z)=>Math.abs(x)<=1&&z>-66&&z<40&&!(z>1&&z<9);
const isArena=(x,z)=>Math.abs(x)<=13&&z<-64&&z>-86;

/* ---------- voxel terrain (InstancedMesh) ---------- */
const colliders=[]; // {x,z,r}
let terrainCount=0;
function buildTerrain(){
  const mats=[];const cols=[];
  const m=new THREE.Matrix4(),col=new THREE.Color();
  const grass=[0x63b84a,0x57aa40,0x6fc453,0x4f9e3a,0x7cc95e];
  const dirt=[0x8a5a33,0x7c4f2b,0x96653a],stone=[0x8d8d94,0x7c7c84,0x9a9aa2];
  const sand=[0xe8d29a,0xdfc78c],snow=[0xf4f8fb,0xe8f0f6];
  for(let x=-WX;x<=WX;x++)for(let z=WZ0;z<=WZ1;z++){
    const h=heightInt(x,z);
    const hn=Math.min(heightInt(x+1,z),heightInt(x-1,z),heightInt(x,z+1),heightInt(x,z-1));
    const depth=clamp(h-hn+1,1,4);
    for(let i=0;i<depth;i++){
      const y=h-i;
      let c;
      if(i===0){
        if(isPath(x,z))c=[0xa97a4a,0x9c6f42,0xb58554][Math.floor(rnd()*3)];
        else if(isArena(x,z))c=(x+z)%2?0x9a958c:0x8a857c;
        else if(h>=9)c=snow[Math.floor(rnd()*snow.length)];
        else if(h>=7)c=stone[Math.floor(rnd()*stone.length)];
        else if(h<=1||(z>38&&h<=2))c=sand[Math.floor(rnd()*sand.length)];
        else c=grass[Math.floor(rnd()*grass.length)];
      }else if(y>=7||i>=2)c=stone[Math.floor(rnd()*stone.length)];
      else c=dirt[Math.floor(rnd()*dirt.length)];
      mats.push([x,y-0.5,z]);cols.push(c);
    }
  }
  const geo=new THREE.BoxGeometry(1.001,1.001,1.001);
  const mat=new THREE.MeshLambertMaterial({color:0xffffff});
  // split into 32x32 chunks so frustum culling skips off-screen terrain
  const chunks=new Map();
  mats.forEach((p,i)=>{
    const k=Math.floor((p[0]+WX)/32)+'_'+Math.floor((p[2]-WZ0)/32);
    if(!chunks.has(k))chunks.set(k,[]);
    chunks.get(k).push(i);
  });
  for(const idxs of chunks.values()){
    const inst=new THREE.InstancedMesh(geo,mat,idxs.length);
    idxs.forEach((mi,j)=>{const p=mats[mi];m.makeTranslation(p[0],p[1],p[2]);
      inst.setMatrixAt(j,m);inst.setColorAt(j,col.setHex(cols[mi]));});
    inst.receiveShadow=true;inst.instanceMatrix.needsUpdate=true;
    if(inst.instanceColor)inst.instanceColor.needsUpdate=true;
    inst.computeBoundingSphere();
    scene.add(inst);
  }
  terrainCount=mats.length;
  // water
  const water=new THREE.Mesh(new THREE.PlaneGeometry(WX*2+30,WZ1-WZ0+30),
    new THREE.MeshLambertMaterial({color:0x2e8fd8,transparent:true,opacity:0.78}));
  water.rotation.x=-Math.PI/2;water.position.set(0,1.25,(WZ0+WZ1)/2);scene.add(water);
  window.__water=water;
}

/* generic box helper */
const matCache=new Map();
function M(color){if(!matCache.has(color))matCache.set(color,new THREE.MeshLambertMaterial({color}));return matCache.get(color);}
function box(parent,w,h,d,x,y,z,color,ry=0){
  const ms=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),typeof color==='number'?M(color):color);
  ms.position.set(x,y,z);ms.rotation.y=ry;ms.castShadow=true;ms.receiveShadow=true;
  parent.add(ms);return ms;
}

/* ---------- trees / nature (instanced cubes) ---------- */
function buildNature(){
  const trunk=[],leaf=[],leafCol=[];
  const greens=[0x2e7d32,0x388e3c,0x43a047,0x2f6b2a,0x66bb4a];
  const pineGreens=[0x1e5c3a,0x256b44,0x2e7d4f];
  function tree(x,z,pine){
    const g=groundHeight(x,z);if(g<1.6)return;
    const th=pine?rr(2.2,3.2):rr(1.8,2.6);
    for(let y=0;y<th;y+=0.5)trunk.push([x,g+y+0.25,z,0.42,0.52,0.42]);
    if(pine){
      const layers=[[1.9,0],[1.5,0.8],[1.1,1.6],[0.7,2.4]];
      for(const [s,dy] of layers)for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
        if(Math.abs(i)===1&&Math.abs(j)===1&&rnd()<0.6)continue;
        leaf.push([x+i*s*0.42,g+th+dy,z+j*s*0.42,s*0.46]);leafCol.push(pineGreens[Math.floor(rnd()*3)]);
      }
      leaf.push([x,g+th+3.1,z,0.45]);leafCol.push(pineGreens[0]);
    }else{
      const cy=g+th+0.9;
      for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=0;k<2;k++){
        if(k===1&&Math.abs(i)===1&&Math.abs(j)===1)continue;
        if(rnd()<0.12)continue;
        leaf.push([x+i*0.85,cy+k*0.8,z+j*0.85,0.92]);leafCol.push(greens[Math.floor(rnd()*greens.length)]);
      }
      leaf.push([x,cy+1.6,z,0.9]);leafCol.push(greens[4]);
      if(rnd()<0.5)leaf.push([x+rr(-0.8,0.8),cy+0.4,z+rr(-0.8,0.8),0.35]),leafCol.push(0xe85d75); // fruit/blossom
    }
    colliders.push({x,z,r:0.55});
  }
  let placed=0,tries=0;
  while(placed<340&&tries<9000){
    tries++;
    const x=rr(-WX+2,WX-2),z=rr(WZ0+4,WZ1-3);
    if(Math.abs(x)<4&&z>-68)continue;                       // keep path clear
    if(Math.abs(x)<17&&z>8&&z<34)continue;                  // village
    if(z<-50&&Math.abs(x)<20)continue;                      // temple
    if(z>1&&z<9)continue;                                   // river
    if(z>40)continue;                                       // beach (palms instead)
    if(Math.hypot(x-40,z-18)<11)continue;                   // lake
    if(Math.hypot(x+38,z-4)<7)continue;                     // pond
    if(x>-50&&x<-33&&z>-48&&z<-32)continue;                 // cave clearing
    if(x>26&&x<46&&z>-40&&z<-18&&rnd()<0.75)continue;       // ruins plateau sparse
    if(z>34&&x>-2&&x<28)continue;                            // beach camp clearing
    if(Math.hypot(x+30,z-22)<7)continue;                     // windmill clearing
    if(groundHeight(x,z)>8.5)continue;
    tree(x,z,z<-20||Math.abs(x)>30);placed++;
  }
  // village shade trees
  tree(-13,27,false);tree(13,20,false);tree(-13,12,false);tree(14,29,false);
  const m=new THREE.Matrix4(),col=new THREE.Color();
  const tInst=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),M(0x6d4525),trunk.length);
  trunk.forEach((p,i)=>{m.makeScale(p[3],p[4],p[5]);m.setPosition(p[0],p[1],p[2]);tInst.setMatrixAt(i,m);});
  tInst.castShadow=true;scene.add(tInst);
  const lInst=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshLambertMaterial({color:0xffffff}),leaf.length);
  leaf.forEach((p,i)=>{m.makeScale(p[3],p[3],p[3]);m.setPosition(p[0],p[1],p[2]);lInst.setMatrixAt(i,m);lInst.setColorAt(i,col.setHex(leafCol[i]));});
  lInst.castShadow=true;scene.add(lInst);
  // palm trees on the beach
  for(const [px,pz] of [[-14,44],[8,47],[26,43],[-26,47],[36,48],[-4,50]]){
    const g=groundHeight(px,pz);let lx=px;
    for(let i=0;i<5;i++){trunk.push([lx,g+i*0.55+0.27,pz,0.4,0.57,0.4]);lx+=0.14;}
    const topY=g+3.1;
    for(let a=0;a<6;a++){const ang=a/6*Math.PI*2;
      for(let d=1;d<=3;d++){leaf.push([lx+Math.cos(ang)*d*0.62,topY+0.35-d*0.22,pz+Math.sin(ang)*d*0.62,0.62]);
        leafCol.push(greens[a%greens.length]);}}
    leaf.push([lx,topY+0.4,pz,0.55]);leafCol.push(greens[1]);
    colliders.push({x:px,z:pz,r:0.5});
  }
  // rocks, flowers, grass tufts
  const rocks=[],flowers=[],fcols=[],tufts=[];
  for(let i=0;i<180;i++){const x=rr(-WX+2,WX-2),z=rr(WZ0+3,WZ1-2);
    if(Math.abs(x)<3.5&&z>-68)continue;const g=groundHeight(x,z);if(g<1.5)continue;
    rocks.push([x,g+0.25,z,rr(0.5,1.3)]);}
  const fpal=[0xff5d73,0xffd93d,0xffffff,0xc77dff,0xff9f45];
  for(let i=0;i<650;i++){const x=rr(-58,58),z=rr(-50,44);
    if(Math.abs(x)<2&&z>-66)continue;const g=groundHeight(x,z);if(g<1.6||g>7)continue;
    if(rnd()<0.45){flowers.push([x,g+0.32,z]);fcols.push(fpal[Math.floor(rnd()*fpal.length)]);}
    else tufts.push([x,g+0.18,z]);}
  const rInst=new THREE.InstancedMesh(new THREE.BoxGeometry(1,0.7,1),M(0x8d8d94),rocks.length);
  rocks.forEach((p,i)=>{m.makeRotationY(rnd()*3);m.scale(new THREE.Vector3(p[3],p[3],p[3]));m.setPosition(p[0],p[1],p[2]);rInst.setMatrixAt(i,m);});
  rInst.castShadow=true;scene.add(rInst);
  const fInst=new THREE.InstancedMesh(new THREE.BoxGeometry(0.22,0.22,0.22),new THREE.MeshLambertMaterial({color:0xffffff}),flowers.length);
  flowers.forEach((p,i)=>{m.identity();m.setPosition(p[0],p[1],p[2]);fInst.setMatrixAt(i,m);fInst.setColorAt(i,col.setHex(fcols[i]));});
  scene.add(fInst);
  const gInst=new THREE.InstancedMesh(new THREE.BoxGeometry(0.3,0.36,0.3),M(0x4c9a3f),tufts.length);
  tufts.forEach((p,i)=>{m.identity();m.setPosition(p[0],p[1],p[2]);gInst.setMatrixAt(i,m);});
  scene.add(gInst);
  // voxel clouds
  window.__clouds=[];
  for(let i=0;i<14;i++){
    const cl=new THREE.Group();const n=3+Math.floor(rnd()*4);
    for(let j=0;j<n;j++)box(cl,rr(2.5,5),rr(0.7,1.1),rr(1.8,3),j*rr(1.6,2.4),rr(-0.2,0.3),rr(-0.8,0.8),0xffffff).castShadow=false;
    cl.position.set(rr(-70,70),rr(24,34),rr(-70,50));scene.add(cl);window.__clouds.push(cl);
  }
}

/* ---------- village / props / temple ---------- */
let gateMesh=null,gateOpen=false,gateAnim=0,leverMesh=null;
function house(x,z,ry,wall,roof){
  const g=new THREE.Group();const gy=groundHeight(x,z);g.position.set(x,gy,z);g.rotation.y=ry;scene.add(g);
  box(g,5,2.6,4.2,0,1.3,0,wall);
  // corner posts + beams
  for(const sx of[-2.45,2.45])for(const sz of[-2.05,2.05])box(g,0.35,2.7,0.35,sx,1.35,sz,0x6d4525);
  box(g,5.2,0.3,4.4,0,2.65,0,0x6d4525);
  // stepped sloped roof
  box(g,5.8,0.45,5.0,0,3.0,0,roof);
  box(g,5.8,0.45,3.8,0,3.45,0,roof);
  box(g,5.8,0.45,2.6,0,3.9,0,roof);
  box(g,5.9,0.4,1.2,0,4.35,0,roof);
  box(g,6.0,0.22,0.5,0,4.62,0,0x6d4525);
  for(const sx of[-2.85,2.85]){box(g,0.24,0.9,2.6,sx,3.55,0,wall);box(g,0.24,0.7,1.4,sx,4.15,0,wall);}
  box(g,0.6,1.0,0.6,1.7,4.3,-0.8,0x9a9aa2); // chimney
  // door + windows (warm lit)
  box(g,0.95,1.8,0.12,0,0.9,2.12,0x5d3a1e);
  box(g,0.14,0.14,0.14,0.32,0.95,2.2,0xffd93d);
  for(const sx of[-1.6,1.6]){
    box(g,0.95,0.95,0.12,sx,1.6,2.12,0xffe9a3);
    box(g,1.05,0.12,0.14,sx,1.6,2.13,0x6d4525);box(g,0.12,1.05,0.14,sx,1.6,2.13,0x6d4525);
  }
  box(g,0.12,0.9,0.9,2.52,1.6,0,0xffe9a3);box(g,0.12,0.9,0.9,-2.52,1.6,0,0xffe9a3);
  // lamp by door
  box(g,0.12,0.5,0.12,0.85,2.1,2.25,0x3a3a3a);
  const lamp=box(g,0.34,0.4,0.34,0.85,1.8,2.25,new THREE.MeshBasicMaterial({color:0xffca6a}));
  lamp.castShadow=false;
  const swap=Math.abs(Math.sin(ry))>0.5;
  colliders.push({x,z,rect:true,hw:swap?2.3:2.7,hd:swap?2.7:2.3});
  return g;
}
function lampPost(x,z){
  const g=new THREE.Group();g.position.set(x,groundHeight(x,z),z);scene.add(g);
  box(g,0.22,2.4,0.22,0,1.2,0,0x4a3421);
  box(g,0.55,0.62,0.55,0,2.65,0,0x3a3a3a);
  const bulb=box(g,0.4,0.46,0.4,0,2.65,0,new THREE.MeshBasicMaterial({color:0xffd98a}));bulb.castShadow=false;
  box(g,0.7,0.16,0.7,0,3.05,0,0x6d4525);
  colliders.push({x,z,r:0.35});
}
function crate(x,z,s=0.9,ry=0){
  const g=new THREE.Group();g.position.set(x,groundHeight(x,z),z);g.rotation.y=ry;scene.add(g);
  box(g,s,s,s,0,s/2,0,0xb07f45);
  box(g,s+0.06,0.14,s+0.06,0,s*0.5,0,0x8a5f30);
  box(g,0.14,s+0.06,s+0.06,0,s/2,0,0x8a5f30);
  colliders.push({x,z,r:s*0.75});
}
function pot(x,z){
  const g=new THREE.Group();g.position.set(x,groundHeight(x,z),z);scene.add(g);
  box(g,0.55,0.6,0.55,0,0.3,0,0xb56545);box(g,0.42,0.22,0.42,0,0.7,0,0x9c5238);
  box(g,0.3,0.3,0.3,0,0.95,0,0x43a047);
  colliders.push({x,z,r:0.4});
}
function buildVillage(){
  house(-8.5,24,Math.PI/2,0xf2e3c2,0xc94f38);
  house(8.5,24,-Math.PI/2,0xeed9b8,0x3f7fbf);
  house(-9.5,14.5,Math.PI/2,0xf6ead0,0x7a4fa3);
  house(9.5,14.5,-Math.PI/2,0xf2e3c2,0x3f9e5f);
  house(-7,30.5,Math.PI/2,0xe8d5ae,0xd98a2b);
  house(12,30,Math.PI,0xf6ead0,0xc94f38);
  // well
  const w=new THREE.Group();w.position.set(-4.5,groundHeight(-4.5,19),19);scene.add(w);
  box(w,1.7,0.9,1.7,0,0.45,0,0x9a9aa2);box(w,1.3,0.2,1.3,0,0.95,0,0x2e6fd8);
  box(w,0.18,1.9,0.18,-0.8,1.4,0,0x6d4525);box(w,0.18,1.9,0.18,0.8,1.4,0,0x6d4525);
  box(w,2.1,0.25,1.6,0,2.45,0,0xc94f38);box(w,0.5,0.5,0.5,0,1.7,0,0xb07f45);
  colliders.push({x:-4.5,z:19,r:1.2});
  // fences along path in village
  for(let z=12;z<=31;z+=1.6)for(const sx of[-3.2,3.2]){
    if(z>17&&z<21&&sx<0)continue;
    const g=new THREE.Group();g.position.set(sx,groundHeight(sx,z),z);scene.add(g);
    box(g,0.16,0.85,0.16,0,0.42,0,0x8a5f30);
    box(g,0.1,0.14,1.6,0,0.62,0.8,0xa06a38);
  }
  lampPost(2.8,27);lampPost(-2.8,21);lampPost(2.8,13);lampPost(-2.8,9.5);lampPost(2.8,-6);lampPost(-2.8,-18);lampPost(2.8,-30);
  crate(4.6,22);crate(5.5,22.2,0.7,0.4);crate(-5,26.5);crate(4.8,11.5,0.8,0.2);crate(-4.8,-12);
  pot(3.6,25.5);pot(-3.6,16);pot(3.6,15.5);pot(-3.8,29);
  // signpost at spawn
  const s=new THREE.Group();s.position.set(2.6,groundHeight(2.6,32),32);scene.add(s);
  box(s,0.2,2.0,0.2,0,1.0,0,0x6d4525);
  box(s,1.7,0.42,0.12,0.4,1.75,0,0xb07f45);box(s,1.5,0.42,0.12,-0.3,1.25,0,0xa06a38);
  colliders.push({x:2.6,z:32,r:0.35});
  // bridge over river
  const b=new THREE.Group();scene.add(b);
  for(let z=1.6;z<=8.4;z+=0.85)box(b,3.6,0.22,0.8,0,2.05,z,((z*10)|0)%2?0xa06a38:0xb07f45);
  for(const sx of[-1.7,1.7]){
    box(b,0.18,0.16,7.2,sx,3.0,5,0x8a5f30);
    for(let z=1.8;z<=8.2;z+=1.6)box(b,0.18,0.95,0.18,sx,2.55,z,0x6d4525);
  }
  for(const sx of[-1.4,1.4])for(const sz of[2.4,7.6])box(b,0.4,2.2,0.4,sx,1.0,sz,0x5d3a1e);
  // market stall
  const st=new THREE.Group();st.position.set(6,groundHeight(6,19),19);st.rotation.y=-Math.PI/2;scene.add(st);
  box(st,3,0.9,1.4,0,0.45,0,0xb07f45);
  for(const sx of[-1.4,1.4])box(st,0.16,2.3,0.16,sx,1.15,0.55,0x6d4525);
  for(let i=0;i<5;i++)box(st,0.62,0.16,1.9,-1.25+i*0.63,2.4,0,i%2?0xffffff:0xe0453a);
  for(let i=0;i<6;i++)box(st,0.34,0.34,0.34,-1.1+i*0.45,1.08,rr(-0.3,0.3),[0xff5d45,0xffd93d,0x7cc95e][i%3]);
  colliders.push({x:6,z:19,r:1.7});
}
function buildTemple(){
  const gy=4.4;
  // gate wall across approach at z=-41
  const wall=new THREE.Group();scene.add(wall);
  for(let x=-16;x<=16;x++){
    if(Math.abs(x)<=2)continue;
    const h=4+((x%3+3)%3===0?1:0);
    for(let y=0;y<h;y++)box(wall,1.001,1.001,1.001,x,gy+y+0.5,-62,(x+y)%2?0x8d8578:0x7d7668);
  }
  for(const sx of[-3,3]){ // gate towers
    for(let y=0;y<6;y++)box(wall,1.6,1.001,1.6,sx,gy+y+0.5,-62,y%2?0x9a9284:0x8a8274);
    box(wall,2.2,0.5,2.2,sx,gy+6.25,-62,0xc94f38);
    const orb=box(wall,0.55,0.55,0.55,sx,gy+6.9,-62,new THREE.MeshBasicMaterial({color:0xffca6a}));orb.castShadow=false;
  }
  box(wall,8,1,1.4,0,gy+5.5,-62,0x6d4525); // lintel
  // gate doors (sink when opened)
  gateMesh=new THREE.Group();gateMesh.position.set(0,gy,-62);scene.add(gateMesh);
  for(const sx of[-1.05,1.05]){
    box(gateMesh,2.0,4.6,0.35,sx,2.3,0,0x5d3a1e);
    for(let y=0.6;y<4.4;y+=1.2)box(gateMesh,2.05,0.28,0.42,sx,y,0,0x3f3f46);
    box(gateMesh,0.3,0.3,0.2,sx>0?-0.25:0.25,2.2,0.3,0xffd93d);
  }
  // switch pedestal + lever (east of path before gate)
  const sw=new THREE.Group();sw.position.set(4.6,groundHeight(4.6,-59),-59);scene.add(sw);
  box(sw,1.0,1.0,1.0,0,0.5,0,0x8d8d94);box(sw,1.2,0.25,1.2,0,1.1,0,0x6e6e76);
  leverMesh=new THREE.Group();leverMesh.position.set(0,1.2,0);leverMesh.rotation.z=-0.7;sw.add(leverMesh);
  box(leverMesh,0.16,1.1,0.16,0,0.55,0,0x6d4525);
  const knob=box(leverMesh,0.36,0.36,0.36,0,1.2,0,new THREE.MeshBasicMaterial({color:0xff5252}));knob.castShadow=false;
  colliders.push({x:4.6,z:-59,r:0.8});
  // arena pillars, torches, crystals, throne backdrop
  for(const [x,z] of [[-10,-67],[10,-67],[-10,-76],[10,-76],[-6,-79],[6,-79]]){
    const p=new THREE.Group();p.position.set(x,gy,z);scene.add(p);
    box(p,1.5,0.6,1.5,0,0.3,0,0x8d8578);
    for(let y=0;y<5;y++)box(p,1.05,1.001,1.05,0,1.1+y,0,y%2?0x9a9284:0x8a8274);
    box(p,1.5,0.5,1.5,0,6.35,0,0xc94f38);
    colliders.push({x,z,r:1.0});
  }
  for(const [x,z] of [[-4,-65],[4,-65],[-4,-77],[4,-77]]){
    const t=new THREE.Group();t.position.set(x,gy,z);scene.add(t);
    box(t,0.24,1.6,0.24,0,0.8,0,0x4a3421);box(t,0.6,0.4,0.6,0,1.8,0,0x3f3f46);
    const fl=box(t,0.42,0.6,0.42,0,2.25,0,new THREE.MeshBasicMaterial({color:0xff9a3d}));fl.castShadow=false;
    const pl=new THREE.PointLight(0xff9a3d,12,11);pl.position.set(x,gy+2.4,z);scene.add(pl);
    colliders.push({x,z,r:0.4});
  }
  for(const [x,z,c] of [[-12,-73,0x66e0ff],[12,-73,0xc77dff],[-12,-65,0xc77dff],[12,-65,0x66e0ff]]){
    const cr=new THREE.Group();cr.position.set(x,gy,z);scene.add(cr);
    const m1=box(cr,0.7,2.2,0.7,0,1.1,0,new THREE.MeshBasicMaterial({color:c}));m1.rotation.z=0.25;m1.castShadow=false;
    const m2=box(cr,0.5,1.5,0.5,0.7,0.75,0.3,new THREE.MeshBasicMaterial({color:c}));m2.rotation.z=-0.3;m2.castShadow=false;
    colliders.push({x,z,r:0.9});
  }
  // cave/temple facade behind arena
  const cave=new THREE.Group();scene.add(cave);
  for(let x=-13;x<=13;x++)for(let y=0;y<7;y++){
    if(Math.abs(x)<=2&&y<4)continue;
    if(y===6&&Math.abs(x)>8)continue;
    box(cave,1.001,1.001,1.6,x,gy+y+0.5,-80.5,(x+y)%2?0x6e6a60:0x5d594f);
  }
  box(cave,4.6,4.2,0.4,0,gy+2.1,-81.2,0x14100c).castShadow=false; // dark mouth
  for(const sx of[-6.5,6.5]){
    box(cave,1.5,3.6,0.18,sx,gy+3.4,-79.55,0xa8262f);
    box(cave,1.5,0.4,0.2,sx,gy+5.35,-79.55,0xffd93d);
    box(cave,0.55,0.55,0.2,sx,gy+3.6,-79.5,0xffd93d);
  }
  const gem=box(cave,0.8,0.8,0.8,0,gy+5.6,-79.6,new THREE.MeshBasicMaterial({color:0x66e0ff}));
  gem.rotation.y=Math.PI/4;gem.castShadow=false;
}


/* ---------- open-world points of interest ---------- */
function dirtTrail(points){
  const g=new THREE.Group();scene.add(g);
  for(let i=0;i<points.length-1;i++){
    const [x0,z0]=points[i],[x1,z1]=points[i+1];
    const len=Math.hypot(x1-x0,z1-z0),steps=Math.ceil(len/0.9);
    for(let j=0;j<=steps;j++){
      const x=lerp(x0,x1,j/steps),z=lerp(z0,z1,j/steps);
      const m=box(g,1.45,0.18,1.45,x,groundHeight(x,z)+0.01,z,(j%2)?0xa97a4a:0x9c6f42);
      m.castShadow=false;
    }
  }
}
function buildPOIs(){
  dirtTrail([[-3,22],[-14,20],[-26,17],[-34,14]]);            // village -> meadow
  dirtTrail([[2,34],[8,40],[15,44]]);                          // village -> beach camp
  dirtTrail([[-3,-24],[-16,-30],[-28,-35],[-37,-38]]);         // forest -> cave
  dirtTrail([[3,-20],[16,-24],[28,-27],[35,-28]]);             // forest -> ruins
  dirtTrail([[14,24],[26,21],[34,19]]);                         // village -> lake
  /* cave west: rock facade, dark mouth, crystals, torches */
  const cave=new THREE.Group();scene.add(cave);
  for(let x=-52;x<=-34;x++)for(let y=0;y<8;y++){
    const dx=x+43;
    if(Math.abs(dx)<=2&&y<5)continue;                            // mouth opening
    if(y>5&&Math.abs(dx)>6)continue;
    const gy=3.0;
    box(cave,1.001,1.001,2.2,x,gy+y+0.5,-46,(x+y)%2?0x6e6a60:0x5d594f);
  }
  box(cave,5,5.2,0.4,-43,5.4,-47.4,0x100c08).castShadow=false;  // darkness inside
  for(const sx of[-46.5,-39.5]){
    box(cave,1.6,6.5,1.6,sx,6.2,-44.6,0x7d7668);
    const fl=box(cave,0.45,0.6,0.45,sx,8.2,-44.6,new THREE.MeshBasicMaterial({color:0xff9a3d}));fl.castShadow=false;
    const pl=new THREE.PointLight(0xff9a3d,10,10);pl.position.set(sx,8.4,-44.2);scene.add(pl);
    colliders.push({x:sx,z:-44.6,r:1.0});
  }
  for(const [x,z,c] of [[-38,-42,0x66e0ff],[-48,-41,0xc77dff],[-36,-37,0x66e0ff]]){
    const cr=new THREE.Group();cr.position.set(x,groundHeight(x,z),z);scene.add(cr);
    const m1=box(cr,0.6,1.9,0.6,0,0.95,0,new THREE.MeshBasicMaterial({color:c}));m1.rotation.z=0.25;m1.castShadow=false;
    const m2=box(cr,0.42,1.2,0.42,0.6,0.6,0.25,new THREE.MeshBasicMaterial({color:c}));m2.rotation.z=-0.3;m2.castShadow=false;
    colliders.push({x,z,r:0.8});
  }
  crate(-37,-35);pot(-49,-36);
  /* beach: pier, voxel boat, camp */
  const pier=new THREE.Group();scene.add(pier);
  for(let z=46;z<=56;z+=0.9)box(pier,2.6,0.2,0.85,16,2.05,z,((z*10)|0)%2?0xa06a38:0xb07f45);
  for(const sx of[14.9,17.1])for(let z=47;z<=55;z+=2.6)box(pier,0.3,1.8,0.3,sx,0.8,z,0x5d3a1e);
  const boat=new THREE.Group();boat.position.set(20,1.15,52);boat.rotation.y=0.5;scene.add(boat);
  box(boat,2.2,0.8,5,0,0.4,0,0x8a5f30);box(boat,1.7,0.7,4.2,0,0.95,0,0xa06a38);
  box(boat,0.18,3.6,0.18,0,2.6,0,0x6d4525);
  box(boat,0.1,2.2,1.9,0,3.0,0.95,0xffffff);box(boat,0.1,0.5,1.9,0,3.9,0.95,0xe0453a);
  window.__boat=boat;
  crate(13.5,44.5);crate(18.5,43.5,0.75,0.3);pot(14.5,42.5);
  lampPost(12,45);
  /* meadow: windmill + hay bales + garden */
  const wm=new THREE.Group();const wx=-30,wz=22;wm.position.set(wx,groundHeight(wx,wz),wz);scene.add(wm);
  for(let y=0;y<6;y++)box(wm,3.4-y*0.28,1.001,3.4-y*0.28,0,y+0.5,0,y%2?0xf2e3c2:0xe8d5ae);
  box(wm,2.6,0.5,2.6,0,6.25,0,0xc94f38);box(wm,1.6,0.5,1.6,0,6.75,0,0xc94f38);box(wm,0.8,0.6,0.8,0,7.25,0,0xa83e2c);
  box(wm,0.95,1.8,0.14,0,0.9,1.55,0x5d3a1e);box(wm,0.8,0.8,0.14,0,3.6,1.28,0xffe9a3);
  const blades=new THREE.Group();blades.position.set(0,5.4,1.9);wm.add(blades);
  for(let i=0;i<4;i++){
    const arm=new THREE.Group();arm.rotation.z=i*Math.PI/2;blades.add(arm);
    box(arm,0.16,3.1,0.12,0,1.55,0,0x6d4525);
    box(arm,0.85,2.2,0.08,0.5,1.9,0,0xffffff);
  }
  window.__windmill=blades;
  colliders.push({x:wx,z:wz,r:2.2});
  for(const [x,z] of [[-24,24],[-36,18],[-22,10],[-40,24]]){
    const hb=new THREE.Group();hb.position.set(x,groundHeight(x,z),z);hb.rotation.y=rnd()*3;scene.add(hb);
    box(hb,1.3,1.1,1.3,0,0.55,0,0xe8c95a);box(hb,1.36,0.2,1.36,0,0.55,0,0xc9a83d);
    colliders.push({x,z,r:0.9});
  }
  /* hills ruins + watchtower east */
  for(const [x,z,h] of [[30,-24,4],[40,-24,2.5],[30,-34,3],[40,-34,4.5],[35,-29,1.6]]){
    const p=new THREE.Group();p.position.set(x,groundHeight(x,z),z);scene.add(p);
    box(p,1.7,0.5,1.7,0,0.25,0,0x9a9284);
    for(let y=0;y<h;y++)box(p,1.15,1.001,1.15,0,1+y,0,y%2?0xa89f8e:0x948b78);
    if(h>3.5)box(p,1.7,0.45,1.7,0,h+0.7,0,0x9a9284);
    colliders.push({x,z,r:1.0});
  }
  const tw=new THREE.Group();const tx=46,tz=-18;tw.position.set(tx,groundHeight(tx,tz),tz);scene.add(tw);
  for(const sx of[-1.3,1.3])for(const sz of[-1.3,1.3])box(tw,0.4,6.5,0.4,sx,3.25,sz,0x6d4525);
  box(tw,3.6,0.35,3.6,0,6.6,0,0xa06a38);
  for(const sx of[-1.65,1.65])box(tw,0.16,0.9,3.6,sx,7.2,0,0x8a5f30);
  for(const sz of[-1.65,1.65])box(tw,3.6,0.9,0.16,0,7.2,sz,0x8a5f30);
  box(tw,4.0,0.4,4.0,0,8.6,0,0xc94f38);box(tw,2.6,0.4,2.6,0,9.0,0,0xc94f38);
  for(const sx of[-1.5,1.5])box(tw,0.24,1.2,0.24,sx,7.9,0,0x6d4525);
  const tl=box(tw,0.45,0.5,0.45,0,7.3,0,new THREE.MeshBasicMaterial({color:0xffd98a}));tl.castShadow=false;
  colliders.push({x:tx,z:tz,r:2.0});
  /* lake dock + garden plots in village */
  const dock=new THREE.Group();scene.add(dock);
  for(let x=30;x<=37;x+=0.9)box(dock,0.85,0.2,2.2,x,1.6,18,((x*10)|0)%2?0xa06a38:0xb07f45);
  for(const sz of[17.1,18.9])for(let x=31;x<=36;x+=2.5)box(dock,0.3,1.9,0.3,x,0.85,sz,0x5d3a1e);
  for(const [gx,gz] of [[-13.5,19],[13.5,26]]){
    const gd=new THREE.Group();gd.position.set(gx,groundHeight(gx,gz),gz);scene.add(gd);
    box(gd,4.4,0.22,3.2,0,0.11,0,0x6e4a2a).castShadow=false;
    for(let i=-1;i<=1;i++)for(let j=0;j<5;j++)
      box(gd,0.42,0.5,0.42,-1.6+j*0.8,0.45,i*0.95,[0x53b84a,0x7cc95e,0xff9f45][(j+i+3)%3]);
  }
  lampPost(-2.8,-38);lampPost(2.8,-50);lampPost(-16,19);lampPost(16,44-0.1);
}

/* ---------- voxel characters ---------- */
function makeChar(o){
  // o: {skin,shirt,pants,hair,scale,hat,beard,horns,crown,weapon,shield,eyes}
  const s=o.scale||1;
  const g=new THREE.Group();const inner=new THREE.Group();g.add(inner);
  const mats=[];
  const mat=c=>{const mm=new THREE.MeshLambertMaterial({color:c});mats.push(mm);return mm;};
  const B=(parent,w,h,d,x,y,z,c)=>box(parent,w,h,d,x,y,z,mat(c));
  // legs (pivot at hip y=0.82)
  function leg(sx){
    const p=new THREE.Group();p.position.set(sx*0.17,0.82,0);inner.add(p);
    B(p,0.3,0.72,0.34,0,-0.36,0,o.pants);
    B(p,0.32,0.18,0.46,0,-0.74,0.06,o.boots||0x4a3421);
    return p;
  }
  function arm(sx){
    const p=new THREE.Group();p.position.set(sx*0.46,1.42,0);inner.add(p);
    B(p,0.28,0.34,0.32,0,-0.14,0,o.shirt);          // sleeve
    B(p,0.24,0.44,0.26,0,-0.52,0,o.skin);           // forearm/hand
    return p;
  }
  const legL=leg(-1),legR=leg(1),armL=arm(-1),armR=arm(1);
  B(inner,0.68,0.72,0.42,0,1.18,0,o.shirt);          // torso
  B(inner,0.7,0.16,0.44,0,0.86,0,o.belt||0x5d3a1e);  // belt
  if(o.armor){B(inner,0.74,0.5,0.48,0,1.28,0,o.armor);B(inner,0.3,0.3,0.1,0,1.3,0.27,o.trim||0xffd93d);}
  if(o.cape)B(inner,0.66,1.05,0.1,0,1.05,-0.3,o.cape);
  // head
  const head=new THREE.Group();head.position.set(0,1.56,0);inner.add(head);
  B(head,0.58,0.56,0.54,0,0.28,0,o.skin);
  B(head,0.62,0.2,0.58,0,0.6,0,o.hair);              // hair top
  B(head,0.62,0.42,0.14,0,0.36,-0.24,o.hair);        // hair back
  const eyeC=o.eyes||0x222222;
  B(head,0.09,0.13,0.04,-0.14,0.3,0.28,eyeC);B(head,0.09,0.13,0.04,0.14,0.3,0.28,eyeC);
  if(o.beard)B(head,0.5,0.34,0.14,0,0.02,0.24,o.beard);
  if(o.hat){B(head,0.78,0.12,0.78,0,0.68,0,o.hat);B(head,0.52,0.34,0.52,0,0.88,0,o.hat);}
  if(o.helmet){B(head,0.66,0.34,0.62,0,0.52,0,o.helmet);B(head,0.14,0.4,0.6,0,0.78,0,o.trim||0xc94f38);}
  if(o.horns)for(const sx of[-1,1]){const h=B(head,0.16,0.55,0.16,sx*0.38,0.72,0,0xe8dcc0);h.rotation.z=sx*-0.5;}
  if(o.crown){B(head,0.62,0.2,0.62,0,0.72,0,0xffd93d);
    for(const sx of[-0.24,0,0.24])B(head,0.14,0.26,0.14,sx,0.94,0.2,0xffd93d);}
  if(o.ears)for(const sx of[-1,1]){const e=B(head,0.34,0.12,0.08,sx*0.42,0.42,0,o.skin);e.rotation.z=sx*0.35;}
  // weapon in right hand
  let weapon=null;
  if(o.weapon){
    weapon=new THREE.Group();weapon.position.set(0,-0.72,0.05);armR.add(weapon);
    if(o.weapon==='sword'){
      B(weapon,0.1,0.26,0.1,0,0.05,0,0x5d3a1e);
      B(weapon,0.3,0.09,0.14,0,0.22,0,0xffd93d);
      const bl=B(weapon,0.09,0.95,0.2,0,0.74,0,0xdfe8f2);bl.material=new THREE.MeshLambertMaterial({color:0xdfe8f2,emissive:0x334455});mats.push(bl.material);
      B(weapon,0.07,0.2,0.14,0,1.3,0,0xdfe8f2);
    }else if(o.weapon==='club'){
      B(weapon,0.13,0.6,0.13,0,0.25,0,0x6d4525);
      B(weapon,0.34,0.5,0.34,0,0.75,0,0x8a5f30);
    }else if(o.weapon==='axe'){
      B(weapon,0.11,0.85,0.11,0,0.35,0,0x6d4525);
      B(weapon,0.12,0.55,0.6,0,0.72,0.18,0xb8c4d4);
    }else if(o.weapon==='staff'){
      B(weapon,0.1,1.5,0.1,0,0.45,0,0x5d3a1e);
      const orb=B(weapon,0.3,0.3,0.3,0,1.32,0,0xc77dff);orb.material=new THREE.MeshBasicMaterial({color:0xc77dff});
    }
  }
  if(o.shield){
    const sh=new THREE.Group();sh.position.set(-0.1,-0.62,0.18);armL.add(sh);
    B(sh,0.58,0.72,0.1,0,0,0,o.shield);B(sh,0.2,0.2,0.14,0,0,0.02,0xffd93d);
  }
  g.scale.setScalar(s);
  scene.add(g);
  return {group:g,inner,head,armL,armR,legL,legR,mats,scale:s,phase:rnd()*6};
}
function animateChar(c,dt,speed,opts={}){
  c.phase+=dt*(2+speed*2.2);
  const amp=clamp(speed/5,0,1)*0.85;
  const sw=Math.sin(c.phase)*amp;
  if(opts.dead)return;
  c.legL.rotation.x=sw;c.legR.rotation.x=-sw;
  if(!opts.atk){c.armL.rotation.x=-sw*0.8;c.armR.rotation.x=sw*0.8;}
  c.inner.position.y=Math.abs(Math.sin(c.phase))*0.07*clamp(speed/5,0,1)+(speed<0.2?Math.sin(performance.now()/600+c.phase)*0.02:0);
  c.inner.rotation.x=clamp(speed/5,0,1)*0.12;
}
function flashChar(c,color=0xff2222){
  for(const m of c.mats)if(m.emissive)m.emissive.setHex(color);
  setTimeout(()=>{for(const m of c.mats)if(m.emissive)m.emissive.setHex(0x000000);},110);
}

/* ---------- game state ---------- */
const state={started:false,over:false,quest:0,coins:0,playerHp:100,playerMax:100,kills:0,switchOn:false,bossActive:false,bossDead:false,level:1,xp:0,xpNext:60,region:''};
const P={x:0,z:33.5,angle:Math.PI,speed:0,atkT:0,atkCd:0,rollT:0,rollCd:0,rollDx:0,rollDz:-1,hurtCd:0,deadT:0};
const cam={yaw:0,pitch:0.34,dist:10,snap:true};
const joy={x:0,y:0,id:null};
let player=null,boss=null;
const enemies=[],npcs=[],interactables=[],coinsArr=[],particles=[];
let dialogNpc=null,dialogStep=0;

const QUEST_TEXT=[
  'Nhiệm vụ: Vào làng nói chuyện với Trưởng làng 🧙',
  'Nhiệm vụ: Đánh bại 3 quái trong rừng phía bắc 🌲',
  'Nhiệm vụ: Gạt công tắc cạnh cổng đền để mở cổng ⚙️',
  'Nhiệm vụ: Đánh bại VUA GOBLIN trong đền! 👑',
  'Thung lũng đã yên bình! 🎉'];
function setQuest(q){state.quest=q;$('quest').textContent=QUEST_TEXT[q];}
let toastTimer=null;
function toast(msg,sec=2.6){const t=$('toast');t.textContent=msg;t.style.opacity=1;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.style.opacity=0,sec*1000);}
function updateHp(){
  $('hpBar').style.width=clamp(state.playerHp/state.playerMax*100,0,100)+'%';
  const hearts=Math.ceil(state.playerHp/20);
  [...$('hearts').children].forEach((h,i)=>h.className='heart'+(i<hearts?'':' off'));
  $('coins').textContent=state.coins;
  $('level').textContent=state.level;
  $('xpBar').style.width=clamp(state.xp/state.xpNext*100,0,100)+'%';
}

/* ---------- sound (synthesized) ---------- */
let AC=null;
function beep(freq,dur,type='square',vol=0.12,slide=0){
  try{
    AC=AC||new (window.AudioContext||window.webkitAudioContext)();
    if(AC.state==='suspended')AC.resume();
    const o=AC.createOscillator(),g=AC.createGain();
    o.type=type;o.frequency.value=freq;
    if(slide)o.frequency.exponentialRampToValueAtTime(Math.max(40,freq+slide),AC.currentTime+dur);
    g.gain.setValueAtTime(vol,AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001,AC.currentTime+dur);
    o.connect(g).connect(AC.destination);o.start();o.stop(AC.currentTime+dur);
  }catch(e){}
}
const sfx={
  slash:()=>beep(900,0.12,'sawtooth',0.06,-650),
  hit:()=>beep(180,0.12,'square',0.14,-90),
  hurt:()=>beep(140,0.2,'sawtooth',0.14,-60),
  coin:()=>{beep(1320,0.09,'square',0.09);setTimeout(()=>beep(1760,0.14,'square',0.09),70);},
  roll:()=>beep(300,0.15,'sine',0.1,220),
  talk:()=>beep(660,0.08,'sine',0.09),
  quest:()=>{[523,659,784].forEach((f,i)=>setTimeout(()=>beep(f,0.16,'triangle',0.13),i*110));},
  gate:()=>beep(90,0.7,'sawtooth',0.12,60),
  boss:()=>{[110,110,165].forEach((f,i)=>setTimeout(()=>beep(f,0.3,'sawtooth',0.15),i*180));},
  die:()=>beep(400,0.5,'triangle',0.13,-320),
  win:()=>{[523,659,784,1047].forEach((f,i)=>setTimeout(()=>beep(f,0.25,'triangle',0.14),i*150));},
};

/* ---------- spawn actors ---------- */
function spawnPlayer(){
  player=makeChar({skin:0xf2c49b,shirt:0x2e7fc2,pants:0x4a4a72,hair:0x5d3a1e,weapon:'sword',shield:0x3f7fbf,cape:0xc94f38,belt:0x5d3a1e});
  player.group.position.set(P.x,groundHeight(P.x,P.z),P.z);
  player.group.rotation.y=P.angle;
}
function hpBar(scale=1){
  const g=new THREE.Group();
  const bg=new THREE.Mesh(new THREE.PlaneGeometry(1.1*scale,0.16*scale),new THREE.MeshBasicMaterial({color:0x222222,transparent:true,opacity:0.65,depthTest:false}));
  const fg=new THREE.Mesh(new THREE.PlaneGeometry(1.04*scale,0.11*scale),new THREE.MeshBasicMaterial({color:0x53d769,depthTest:false}));
  fg.position.z=0.01;g.add(bg);g.add(fg);g.renderOrder=10;bg.renderOrder=10;fg.renderOrder=11;
  scene.add(g);return {g,fg,w:1.04*scale};
}
const ENEMY_TYPES={
  goblin:{skin:0x6abe4a,shirt:0x7a5a33,pants:0x5d4a2a,hair:0x2e4a22,weapon:'club',ears:true,scale:0.82,hp:40,dmg:8,speed:3.4,range:1.7,coins:3,xp:18,name:'Goblin'},
  skeleton:{skin:0xe8e4d8,shirt:0xb8b4a8,pants:0x8a867c,hair:0xe8e4d8,weapon:'sword',eyes:0xff2222,scale:0.95,hp:55,dmg:11,speed:3.0,range:1.9,coins:5,xp:24,name:'Xương khô'},
  orc:{skin:0x4a8f3f,shirt:0x6e3a2a,pants:0x3a3a3a,hair:0x1a1a1a,weapon:'axe',ears:true,scale:1.18,hp:95,dmg:16,speed:2.6,range:2.1,coins:9,xp:40,name:'Orc'},
  mage:{skin:0x9a6abe,shirt:0x4a2a72,pants:0x33204f,hair:0x2a1a3f,weapon:'staff',hat:0x4a2a72,eyes:0xc77dff,scale:0.95,hp:50,dmg:13,speed:2.8,range:2.0,coins:8,xp:36,name:'Pháp sư bóng tối'},
  boss:{skin:0x5da344,shirt:0x3a3a46,pants:0x2a2a33,hair:0x1a1a1a,weapon:'axe',ears:true,horns:true,crown:true,armor:0x55555f,trim:0xffd93d,cape:0x7a1f2b,scale:1.85,hp:340,dmg:22,speed:2.9,range:3.0,coins:60,xp:200,name:'VUA GOBLIN'},
};
function spawnEnemy(type,x,z,zone){
  const t=ENEMY_TYPES[type];
  const c=makeChar(t);
  const e={type,zone,x,z,homeX:x,homeZ:z,angle:rr(0,6.28),hp:t.hp,maxHp:t.hp,dmg:t.dmg,speed:t.speed,
    range:t.range,coins:t.coins,xp:t.xp,name:t.name,char:c,aggro:false,dead:false,atkCd:rr(0.2,0.8),windup:0,
    wanderT:rr(0,3),vx:0,vz:0,deadT:0,isBoss:type==='boss',bar:hpBar(type==='boss'?2.2:1)};
  c.group.position.set(x,groundHeight(x,z),z);
  enemies.push(e);if(e.isBoss)boss=e;
  return e;
}
function spawnWorldActors(){
  spawnPlayer();
  const chief=makeChar({skin:0xe8b088,shirt:0x7a4fa3,pants:0x5d4a72,hair:0xe8e8e8,beard:0xe8e8e8,hat:0x5d3a8a,weapon:'staff'});
  npcs.push({name:'Trưởng làng',x:2.2,z:18,angle:-0.6,char:chief,chief:true,homeX:2.2,homeZ:18,wanderT:2});
  const v1=makeChar({skin:0xf2c49b,shirt:0xe08a3a,pants:0x6a5a3a,hair:0x2a2a2a});
  npcs.push({name:'Dân làng Mai',x:5,z:20.5,angle:2.4,char:v1,homeX:5,homeZ:20.5,wanderT:1});
  const v2=makeChar({skin:0xd89a6a,shirt:0x3f9e5f,pants:0x4a5a72,hair:0x111111,hat:0xd9b84a});
  npcs.push({name:'Bác nông dân',x:-6,z:22,angle:0.8,char:v2,homeX:-6,homeZ:22,wanderT:3});
  const fisher=makeChar({skin:0xd89a6a,shirt:0x2e8fd8,pants:0x8a7a5a,hair:0x2a2a2a,hat:0xe8d29a});
  npcs.push({name:'Ngư dân Biển',x:14,z:43,angle:2.8,char:fisher,homeX:14,homeZ:43,wanderT:2,line:'Bãi biển phía nam yên bình, nhưng xương khô hay bò lên lúc chiều. Rương kho báu chôn gần đây đấy!'});
  const hunter=makeChar({skin:0xf2c49b,shirt:0x3f6b2f,pants:0x5d4a2a,hair:0x3a2410,weapon:'axe'});
  npcs.push({name:'Thợ săn Rừng',x:-25,z:15,angle:0.4,char:hunter,homeX:-25,homeZ:15,wanderT:1,line:'Đồng cỏ phía tây có goblin, hang đá phía tây-bắc có pháp sư bóng tối giữ rương. Cẩn thận!'});
  const hermit=makeChar({skin:0xe8b088,shirt:0x6a6a72,pants:0x4a4a52,hair:0xd8d8d8,beard:0xd8d8d8,weapon:'staff'});
  npcs.push({name:'Ẩn sĩ Hang Đá',x:-36,z:-34,angle:-0.8,char:hermit,homeX:-36,homeZ:-34,wanderT:3,line:'Pha lê trong hang phát sáng cả đêm. Đánh quái lên cấp thì chém càng đau, nhớ quay lại làng nghỉ chân!'});
  const lakeNpc=makeChar({skin:0xf2c49b,shirt:0xe85d75,pants:0x4a72a8,hair:0x5d2a1a});
  npcs.push({name:'Cô gái bên hồ',x:30,z:15,angle:1.6,char:lakeNpc,homeX:30,homeZ:15,wanderT:2,line:'Hồ phía đông đẹp lắm! Đồi tàn tích phía đông-bắc có orc canh rương vàng.'});
  for(const n of npcs){n.char.group.position.set(n.x,groundHeight(n.x,n.z),n.z);n.char.group.rotation.y=n.angle;}
  // forest monsters (quest targets) + extras
  spawnEnemy('goblin',-6,-7,'forest');spawnEnemy('goblin',7,-10,'forest');
  spawnEnemy('skeleton',-8,-16,'forest');spawnEnemy('goblin',6,-19,'forest');
  spawnEnemy('orc',-5,-23,'forest');spawnEnemy('skeleton',10,-25,'forest');
  spawnEnemy('mage',-11,-28,'forest');spawnEnemy('orc',11,-14,'forest');
  // open-world zones
  spawnEnemy('goblin',-28,10,'meadow');spawnEnemy('goblin',-36,-2,'meadow');spawnEnemy('orc',-42,16,'meadow');
  spawnEnemy('skeleton',22,46,'beach');spawnEnemy('goblin',-18,44,'beach');
  spawnEnemy('orc',34,-27,'hills');spawnEnemy('skeleton',41,-33,'hills');spawnEnemy('mage',44,-14,'hills');
  spawnEnemy('mage',-43,-42,'cave');spawnEnemy('skeleton',-39,-39,'cave');
  spawnEnemy('goblin',33,9,'lake');spawnEnemy('skeleton',46,26,'lake');
  spawnEnemy('orc',-14,-40,'forest');spawnEnemy('mage',14,-44,'forest');
  // temple guards
  spawnEnemy('skeleton',-4,-56,'temple');spawnEnemy('mage',5,-55,'temple');
  // boss
  spawnEnemy('boss',0,-74,'boss');
  // interactables: chest + sign
  const chest=new THREE.Group();const cx=11,cz=-18;chest.position.set(cx,groundHeight(cx,cz),cz);chest.rotation.y=-0.7;scene.add(chest);
  box(chest,1.1,0.65,0.8,0,0.33,0,0x8a5f30);const lid=box(chest,1.15,0.35,0.85,0,0.8,0,0xa06a38);
  box(chest,0.25,0.3,0.1,0,0.62,0.43,0xffd93d);
  interactables.push({x:cx,z:cz,label:'Mở rương',kind:'chest',opened:false,lid});
  colliders.push({x:cx,z:cz,r:0.8});
  interactables.push({x:2.6,z:32,label:'Đọc biển chỉ đường',kind:'sign'});
  const mkChest=(x,z,ry,coins)=>{
    const ch=new THREE.Group();ch.position.set(x,groundHeight(x,z),z);ch.rotation.y=ry;scene.add(ch);
    box(ch,1.1,0.65,0.8,0,0.33,0,0x8a5f30);const ld=box(ch,1.15,0.35,0.85,0,0.8,0,0xa06a38);
    box(ch,0.25,0.3,0.1,0,0.62,0.43,0xffd93d);
    interactables.push({x,z,label:'Mở rương kho báu',kind:'chest',opened:false,lid:ld,coins});
    colliders.push({x,z,r:0.8});
  };
  mkChest(-32,19,0.6,14);mkChest(24,48,-0.4,16);mkChest(-47,-43,1.2,24);
  mkChest(36,-31,0.2,26);mkChest(45,12,-1.0,18);
}

/* ---------- input: joystick + camera swipe separated by pointerId ---------- */
const joyBase=$('joyBase'),joyKnob=$('joyKnob');
function joySet(dx,dy){
  const len=Math.hypot(dx,dy),max=42;
  const cl=len>max?max/len:1;
  joy.x=dx*cl/max;joy.y=dy*cl/max;
  joyKnob.style.transform=`translate(calc(-50% + ${dx*cl}px),calc(-50% + ${dy*cl}px))`;
}
joyBase.addEventListener('pointerdown',e=>{
  if(joy.id!==null)return;joy.id=e.pointerId;
  try{joyBase.setPointerCapture(e.pointerId);}catch(err){}
  const r=joyBase.getBoundingClientRect();
  joySet(e.clientX-(r.left+r.width/2),e.clientY-(r.top+r.height/2));
  e.preventDefault();
});
joyBase.addEventListener('pointermove',e=>{
  if(e.pointerId!==joy.id)return;
  const r=joyBase.getBoundingClientRect();
  joySet(e.clientX-(r.left+r.width/2),e.clientY-(r.top+r.height/2));
});
function joyEnd(e){if(e.pointerId!==joy.id)return;joy.id=null;joy.x=0;joy.y=0;
  joyKnob.style.transform='translate(-50%,-50%)';}
joyBase.addEventListener('pointerup',joyEnd);
joyBase.addEventListener('pointercancel',joyEnd);

/* camera: applied ONLY on pointermove — finger stops => camera stops, zero inertia */
let camPointerId=null,camLastX=0,camLastY=0;
const canvas=$('c');
canvas.addEventListener('pointerdown',e=>{
  if(camPointerId!==null||e.pointerId===joy.id)return;
  camPointerId=e.pointerId;camLastX=e.clientX;camLastY=e.clientY;
  try{canvas.setPointerCapture(e.pointerId);}catch(err){}
});
canvas.addEventListener('pointermove',e=>{
  if(e.pointerId!==camPointerId)return;
  const dx=e.clientX-camLastX,dy=e.clientY-camLastY;
  camLastX=e.clientX;camLastY=e.clientY;
  cam.yaw-=dx*0.0052;
  cam.pitch=clamp(cam.pitch+dy*0.004,0.08,1.15);
});
function camEnd(e){if(e.pointerId===camPointerId)camPointerId=null;}
canvas.addEventListener('pointerup',camEnd);
canvas.addEventListener('pointercancel',camEnd);

function bindBtn(id,fn){
  const el=$(id);
  el.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation();fn();});
}
bindBtn('btnAtk',()=>doAttack());
bindBtn('btnRoll',()=>doRoll());
bindBtn('btnAct',()=>doInteract());
const keys={};
addEventListener('keydown',e=>{keys[e.code]=true;
  if(e.code==='KeyJ'||e.code==='Space')doAttack();
  if(e.code==='KeyK'||e.code==='ShiftLeft')doRoll();
  if(e.code==='KeyE')doInteract();});
addEventListener('keyup',e=>keys[e.code]=false);

/* ---------- combat ---------- */
let slashMesh=null,slashT=0;
function spawnSlash(){
  if(!slashMesh){
    slashMesh=new THREE.Mesh(new THREE.TorusGeometry(1.7,0.14,6,14,1.9),
      new THREE.MeshBasicMaterial({color:0xbfe8ff,transparent:true,opacity:0.85}));
    scene.add(slashMesh);
  }
  slashT=0.18;
  slashMesh.visible=true;
  slashMesh.position.set(P.x+Math.sin(P.angle)*0.9,groundHeight(P.x,P.z)+1.25,P.z+Math.cos(P.angle)*0.9);
  slashMesh.rotation.set(0,P.angle,2.4);
}
function burst(x,y,z,color,n=10){
  for(let i=0;i<n;i++){
    let p=particles.find(p=>p.life<=0);
    if(!p){
      if(particles.length>90)return;
      p={mesh:new THREE.Mesh(new THREE.BoxGeometry(0.16,0.16,0.16),new THREE.MeshBasicMaterial({color:0xffffff})),life:0,vx:0,vy:0,vz:0};
      scene.add(p.mesh);particles.push(p);
    }
    p.mesh.material.color.setHex(color);p.mesh.visible=true;
    p.mesh.position.set(x,y,z);p.life=rr(0.35,0.7);
    p.vx=rr(-2.4,2.4);p.vy=rr(2,5);p.vz=rr(-2.4,2.4);
  }
}
function doAttack(){
  if(!state.started||state.over||dialogNpc||P.atkCd>0||P.rollT>0)return;
  P.atkCd=0.42;P.atkT=0.26;sfx.slash();spawnSlash();
  // face nearest enemy in range for satisfying hits
  let best=null,bd=3.4;
  for(const e of enemies){if(e.dead)continue;const d=Math.hypot(e.x-P.x,e.z-P.z);if(d<bd){bd=d;best=e;}}
  if(best)P.angle=Math.atan2(best.x-P.x,best.z-P.z);
  setTimeout(()=>{
    for(const e of [...enemies]){
      if(e.dead)continue;
      const dx=e.x-P.x,dz=e.z-P.z,d=Math.hypot(dx,dz);
      const reach=e.isBoss?3.6:2.7;
      if(d<reach){
        const dot=(dx*Math.sin(P.angle)+dz*Math.cos(P.angle))/(d||1);
        if(dot>0.25||d<1.2)damageEnemy(e,18+(state.level-1)*4,dx/(d||1),dz/(d||1));
      }
    }
  },90);
}
function doRoll(){
  if(!state.started||state.over||dialogNpc||P.rollCd>0||P.rollT>0)return;
  P.rollT=0.42;P.rollCd=0.75;sfx.roll();
  const mv=moveVector();
  if(Math.hypot(mv.x,mv.z)>0.1){const l=Math.hypot(mv.x,mv.z);P.rollDx=mv.x/l;P.rollDz=mv.z/l;P.angle=Math.atan2(mv.x,mv.z);}
  else{P.rollDx=Math.sin(P.angle);P.rollDz=Math.cos(P.angle);}
}
function hurtPlayer(dmg,fromX,fromZ){
  if(state.over||P.rollT>0||P.hurtCd>0)return false;   // roll = i-frames
  state.playerHp-=dmg;P.hurtCd=0.55;sfx.hurt();flashChar(player);
  burst(P.x,groundHeight(P.x,P.z)+1.2,P.z,0xff5252,8);
  const dx=P.x-fromX,dz=P.z-fromZ,d=Math.hypot(dx,dz)||1;
  P.x+=dx/d*0.7;P.z+=dz/d*0.7;
  updateHp();
  if(state.playerHp<=0){state.playerHp=0;updateHp();loseGame();}
  return true;
}
function damageEnemy(e,dmg,kx,kz){
  if(e.dead)return;
  e.hp-=dmg;e.aggro=true;sfx.hit();flashChar(e.char);
  burst(e.x,groundHeight(e.x,e.z)+1.1*e.char.scale,e.z,e.type==='skeleton'?0xe8e4d8:0x7cc95e,9);
  if(!e.isBoss){e.vx+=kx*4.5;e.vz+=kz*4.5;}
  if(e.isBoss)$('bossBar').style.width=clamp(e.hp/e.maxHp*100,0,100)+'%';
  if(e.hp<=0)killEnemy(e);
}
function dropCoins(x,z,n){
  for(let i=0;i<n;i++){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(0.34,0.34,0.1),
      new THREE.MeshBasicMaterial({color:0xffd93d}));
    mesh.position.set(x+rr(-0.8,0.8),groundHeight(x,z)+0.6,z+rr(-0.8,0.8));
    scene.add(mesh);coinsArr.push({mesh,x:mesh.position.x,z:mesh.position.z,t:rr(0,6)});
  }
}
function gainXp(n){
  state.xp+=n;
  while(state.xp>=state.xpNext){
    state.xp-=state.xpNext;state.level++;
    state.xpNext=Math.round(state.xpNext*1.45);
    state.playerMax+=12;state.playerHp=Math.min(state.playerMax,state.playerHp+40);
    sfx.quest();burst(P.x,groundHeight(P.x,P.z)+1.6,P.z,0xc77dff,22);
    toast('⭐ LÊN CẤP '+state.level+'! Máu +12, chém mạnh hơn',3);
  }
  updateHp();
}
function killEnemy(e){
  e.dead=true;e.deadT=0;e.respawnT=e.isBoss?Infinity:24;sfx.die();
  gainXp(e.xp);
  burst(e.x,groundHeight(e.x,e.z)+1,e.z,0xffd93d,16);
  dropCoins(e.x,e.z,e.coins);
  e.bar.g.visible=false;
  if(e.zone==='forest'){
    state.kills++;
    if(state.quest===1){
      if(state.kills>=3){setQuest(2);sfx.quest();toast('✅ Đủ 3 quái! Lên đền gạt công tắc mở cổng',3.4);}
      else toast(`Đã hạ ${state.kills}/3 quái rừng`,2.2);
    }
  }
  if(e.isBoss){
    state.bossDead=true;setQuest(4);sfx.win();
    $('bossWrap').style.display='none';
    toast('👑 VUA GOBLIN ĐÃ BỊ ĐÁNH BẠI!',3.5);
    setTimeout(winGame,1700);
  }
}
function winGame(){
  if(state.over)return;state.over=true;
  $('endTitle').textContent='🏆 THẮNG!';
  $('endText').textContent=`Bạn đã đánh bại Vua Goblin và cứu thung lũng khối vuông! Thu thập ${state.coins} xu 🪙`;
  $('endScreen').style.display='flex';
}
function loseGame(){
  if(state.over)return;state.over=true;sfx.die();
  $('endTitle').textContent='💀 THUA RỒI…';
  $('endText').textContent='Bạn đã gục ngã. Thử lại nhé — nhớ LĂN để né đòn quái!';
  setTimeout(()=>$('endScreen').style.display='flex',900);
}
$('againBtn').addEventListener('click',()=>location.reload());

/* ---------- dialog / interact ---------- */
const CHIEF_LINES=[
  'Chào hiệp sĩ khối vuông! Làng ta đang bị quái rừng quấy phá.',
  'Chúng núp trong rừng phía bắc, qua cầu gỗ là tới. Hãy hạ 3 con quái!',
  'Xong việc, lên đền cổ gạt công tắc cạnh cổng. Cẩn thận Vua Goblin trong đó!'];
function nearestInteract(){
  let best=null,bd=3.2;
  for(const n of npcs){const d=Math.hypot(n.x-P.x,n.z-P.z);if(d<bd){bd=d;best={kind:'npc',npc:n,label:'Nói chuyện với '+n.name};}}
  const dsw=Math.hypot(4.6-P.x,-59-P.z);
  if(dsw<bd){bd=dsw;best={kind:'switch',label:state.switchOn?'Công tắc (đã mở cổng)':'Gạt công tắc mở cổng'};}
  for(const it of interactables){
    if(it.opened)continue;
    const d=Math.hypot(it.x-P.x,it.z-P.z);
    if(d<bd){bd=d;best={kind:it.kind,it,label:it.label};}
  }
  return best;
}
function doInteract(){
  if(!state.started||state.over)return;
  if(dialogNpc){advanceDialog();return;}
  const t=nearestInteract();if(!t)return;
  if(t.kind==='npc'){
    dialogNpc=t.npc;dialogStep=0;sfx.talk();
    t.npc.angle=Math.atan2(P.x-t.npc.x,P.z-t.npc.z);
    showDialog();
  }else if(t.kind==='switch'){
    if(state.switchOn){toast('Cổng đền đã mở rồi!');return;}
    if(state.quest<2){toast('Công tắc kẹt cứng… Hạ 3 quái rừng trước đã!');return;}
    state.switchOn=true;gateOpen=true;sfx.gate();sfx.quest();
    if(leverMesh)leverMesh.rotation.z=0.7;
    setQuest(3);toast('⚙️ Cổng đền đang mở… Vua Goblin chờ bên trong!',3.4);
  }else if(t.kind==='chest'){
    t.it.opened=true;sfx.coin();
    if(t.it.lid)t.it.lid.rotation.x=-0.9;
    const cn=t.it.coins||12;dropCoins(t.it.x,t.it.z,cn);toast('🎁 Rương kho báu! +'+cn+' xu',2.6);
  }else if(t.kind==='sign'){
    toast('🪧 Bắc: Rừng quái → Đền cổ · Nam: Bãi biển',3);
  }
}
function showDialog(){
  const n=dialogNpc;
  $('dialog').style.display='block';$('dlgName').textContent=n.name;
  if(n.chief)$('dlgText').textContent=CHIEF_LINES[Math.min(dialogStep,CHIEF_LINES.length-1)];
  else if(n.line)$('dlgText').textContent=n.line;
  else $('dlgText').textContent=n.name.includes('Mai')
    ?'Rừng phía bắc dạo này nhiều quái lắm, bạn cẩn thận nhé!'
    :'Qua cầu gỗ là vào rừng. Nhớ lăn né khi quái vung vũ khí!';
}
function advanceDialog(){
  sfx.talk();dialogStep++;
  const n=dialogNpc;
  if(n.chief&&dialogStep>=CHIEF_LINES.length){
    dialogNpc=null;$('dialog').style.display='none';
    if(state.quest===0){
      if(state.kills>=3){setQuest(2);toast('✅ Quái rừng đã dọn sạch! Lên đền gạt công tắc',3.4);}
      else{setQuest(1);toast('🌲 Qua cầu gỗ, hạ 3 quái trong rừng!',3);}
      sfx.quest();
    }
    return;
  }
  if(!n.chief){dialogNpc=null;$('dialog').style.display='none';return;}
  showDialog();
}

/* ---------- movement / AI update ---------- */
function moveVector(){
  let ix=joy.x,iy=joy.y;
  if(keys['KeyA']||keys['ArrowLeft'])ix-=1;
  if(keys['KeyD']||keys['ArrowRight'])ix+=1;
  if(keys['KeyW']||keys['ArrowUp'])iy-=1;
  if(keys['KeyS']||keys['ArrowDown'])iy+=1;
  const f={x:-Math.sin(cam.yaw),z:-Math.cos(cam.yaw)};
  const r={x:Math.cos(cam.yaw),z:-Math.sin(cam.yaw)};
  return {x:f.x*(-iy)+r.x*ix,z:f.z*(-iy)+r.z*ix,mag:clamp(Math.hypot(ix,iy),0,1)};
}
function collide(x,z,rad){
  for(const c of colliders){
    if(c.rect){
      const dx=x-c.x,dz=z-c.z,hw=c.hw+rad,hd=c.hd+rad;
      if(Math.abs(dx)<hw&&Math.abs(dz)<hd){
        if(hw-Math.abs(dx)<hd-Math.abs(dz))x=c.x+Math.sign(dx||1)*hw;
        else z=c.z+Math.sign(dz||1)*hd;
      }
      continue;
    }
    const dx=x-c.x,dz=z-c.z,d=Math.hypot(dx,dz),min=rad+c.r;
    if(d<min&&d>0.001){x=c.x+dx/d*min;z=c.z+dz/d*min;}
  }
  // gate wall z=-41 blocks except opening; closed gate blocks opening
  if(Math.abs(z+62)<0.9&&Math.abs(x)<17){
    if(Math.abs(x)>2.1||!gateOpen||gateAnim<0.75){
      z=z>-62?-61.05:-62.95;
    }
  }
  x=clamp(x,-WX+1.5,WX-1.5);z=clamp(z,WZ0+1.5,WZ1-1.5);
  return {x,z};
}
function moveActor(o,dx,dz,rad){
  // blocks climbing cliffs steeper than ~1.7 blocks; slides along walls
  const h0=groundHeight(o.x,o.z);
  const tryPos=(nx,nz)=>{
    if(groundHeight(nx,nz)-h0>1.7&&groundHeight(nx,nz)>1.6)return false;
    for(const c of colliders){           // never tunnel into a wall/house
      if(c.rect){if(Math.abs(nx-c.x)<c.hw+rad*0.6&&Math.abs(nz-c.z)<c.hd+rad*0.6)return false;}
      else if(Math.hypot(nx-c.x,nz-c.z)<c.r*0.7)return false;
    }
    const c=collide(nx,nz,rad);o.x=c.x;o.z=c.z;return true;
  };
  if(tryPos(o.x+dx,o.z+dz))return;
  if(tryPos(o.x+dx,o.z))return;
  tryPos(o.x,o.z+dz);
}
function updatePlayer(dt){
  P.atkCd=Math.max(0,P.atkCd-dt);P.rollCd=Math.max(0,P.rollCd-dt);
  P.hurtCd=Math.max(0,P.hurtCd-dt);
  let speed=0;
  if(state.over&&state.playerHp<=0){
    P.deadT+=dt;player.inner.rotation.x=-Math.min(1,P.deadT*2)*Math.PI/2*0.92;
  }else if(dialogNpc){
    player.group.rotation.y=angLerp(player.group.rotation.y,Math.atan2(dialogNpc.x-P.x,dialogNpc.z-P.z),dt*8);
  }else if(P.rollT>0){
    P.rollT-=dt;speed=11;
    moveActor(P,P.rollDx*speed*dt,P.rollDz*speed*dt,0.45);
    const prog=1-Math.max(0,P.rollT)/0.42;
    player.inner.rotation.x=prog*Math.PI*2;
    if(P.rollT<=0)player.inner.rotation.x=0;
  }else{
    const mv=moveVector();
    if(mv.mag>0.12){
      const inWater=groundHeight(P.x,P.z)<1.25;
      speed=(mv.mag>0.75?7.2:4.6)*(inWater?0.55:1);
      const l=Math.hypot(mv.x,mv.z)||1;
      moveActor(P,mv.x/l*speed*dt,mv.z/l*speed*dt,0.45);
      P.angle=angLerp(P.angle,Math.atan2(mv.x,mv.z),dt*11);
    }
  }
  const c=collide(P.x,P.z,0.45);P.x=c.x;P.z=c.z;
  P.speed=speed;
  const gy=groundHeight(P.x,P.z);
  player.group.position.set(P.x,Math.max(gy,0.75),P.z);
  player.group.rotation.y=P.angle;
  // attack arm swing
  if(P.atkT>0){
    P.atkT-=dt;
    const p=1-Math.max(0,P.atkT)/0.26;
    player.armR.rotation.x=-2.6+Math.sin(p*Math.PI)*0.4+p*2.9;
    player.armR.rotation.z=-0.4+Math.sin(p*Math.PI)*0.9;
  }else{player.armR.rotation.z=0;}
  animateChar(player,dt,P.rollT>0?0:speed,{atk:P.atkT>0,dead:state.playerHp<=0});
  // interact prompt
  const t=(!dialogNpc&&state.started&&!state.over)?nearestInteract():null;
  const pr=$('prompt');
  if(t){pr.style.display='block';pr.textContent='✋ '+t.label;}
  else pr.style.display='none';
}
function updateEnemies(dt){
  for(const e of enemies){
    const gy=groundHeight(e.x,e.z);
    if(e.dead){
      e.deadT+=dt;
      if(!e.isBoss){
        e.respawnT-=dt;
        if(e.respawnT<=0){
          e.dead=false;e.hp=e.maxHp;e.aggro=false;e.windup=0;
          e.x=e.homeX;e.z=e.homeZ;e.char.inner.rotation.x=0;
          e.char.group.visible=true;
          e.char.group.position.set(e.x,groundHeight(e.x,e.z),e.z);
          continue;
        }
      }
      e.char.inner.rotation.x=-Math.min(1,e.deadT*2.5)*Math.PI/2*0.92;
      e.char.group.position.y=gy-Math.max(0,e.deadT-1.2)*0.8;
      if(e.deadT>2.2)e.char.group.visible=false;
      continue;
    }
    const dx=P.x-e.x,dz=P.z-e.z,dist=Math.hypot(dx,dz);
    if(e.isBoss&&!state.bossActive&&state.started&&P.z<-63.5&&dist<17){
      state.bossActive=true;e.aggro=true;sfx.boss();
      $('bossWrap').style.display='block';
      $('bossBar').style.width=clamp(e.hp/e.maxHp*100,0,100)+'%';
      toast('👑 VUA GOBLIN: "Ai dám vào đền của ta?!"',3.2);
    }
    if(!e.aggro&&state.started&&!state.over&&dist<(e.isBoss?0:9.5))e.aggro=true;
    if(e.aggro&&dist>26&&!e.isBoss)e.aggro=false;
    let speed=0;
    e.atkCd-=dt;
    // knockback decay
    e.x+=e.vx*dt;e.z+=e.vz*dt;e.vx*=Math.pow(0.001,dt);e.vz*=Math.pow(0.001,dt);
    if(e.windup>0){
      e.windup-=dt;
      e.char.armR.rotation.x=-2.4;
      if(e.windup<=0){
        e.char.armR.rotation.x=1.2;
        if(dist<e.range+0.7&&!state.over)hurtPlayer(e.dmg,e.x,e.z);
        if(e.isBoss)burst(e.x+Math.sin(e.angle)*2.2,gy+0.4,e.z+Math.cos(e.angle)*2.2,0xc9a06a,14);
      }
    }else if(e.aggro&&!state.over&&state.started){
      e.angle=angLerp(e.angle,Math.atan2(dx,dz),dt*6);
      if(dist>e.range*0.85){
        speed=e.speed;
        moveActor(e,Math.sin(e.angle)*speed*dt,Math.cos(e.angle)*speed*dt,0.45*e.char.scale);
      }else if(e.atkCd<=0){
        e.windup=e.isBoss?0.55:0.42;e.atkCd=e.isBoss?1.5:1.25;
      }
    }else{
      e.wanderT-=dt;
      if(e.wanderT<=0){e.wanderT=rr(2,4.5);e.angle=rr(0,Math.PI*2);}
      const dh=Math.hypot(e.x-e.homeX,e.z-e.homeZ);
      if(dh>4)e.angle=Math.atan2(e.homeX-e.x,e.homeZ-e.z);
      speed=0.9;
      moveActor(e,Math.sin(e.angle)*speed*dt,Math.cos(e.angle)*speed*dt,0.45*e.char.scale);
    }
    const c=collide(e.x,e.z,0.45*e.char.scale);e.x=c.x;e.z=c.z;
    e.char.group.position.set(e.x,Math.max(groundHeight(e.x,e.z),0.75),e.z);
    e.char.group.rotation.y=e.angle;
    animateChar(e.char,dt,speed,{atk:e.windup>0});
    // hp bar billboard
    const show=e.aggro&&e.hp<e.maxHp&&!e.isBoss;
    e.bar.g.visible=show;
    if(show){
      e.bar.g.position.set(e.x,groundHeight(e.x,e.z)+2.45*e.char.scale,e.z);
      e.bar.g.quaternion.copy(camera.quaternion);
      const frac=clamp(e.hp/e.maxHp,0,1);
      e.bar.fg.scale.x=Math.max(0.001,frac);
      e.bar.fg.position.x=-(e.bar.w*(1-frac))/2;
      e.bar.fg.material.color.setHex(frac>0.5?0x53d769:frac>0.25?0xffc93d:0xff5252);
    }
  }
}
function updateNpcs(dt){
  for(const n of npcs){
    if(dialogNpc!==n){
      n.wanderT-=dt;
      if(n.wanderT<=0){n.wanderT=rr(2.5,5);n.angle=rr(0,Math.PI*2);}
      const dh=Math.hypot(n.x-n.homeX,n.z-n.homeZ);
      if(dh>3.5)n.angle=Math.atan2(n.homeX-n.x,n.homeZ-n.z);
      n.x+=Math.sin(n.angle)*0.8*dt;n.z+=Math.cos(n.angle)*0.8*dt;
      const c=collide(n.x,n.z,0.45);n.x=c.x;n.z=c.z;
      animateChar(n.char,dt,0.8);
    }else animateChar(n.char,dt,0);
    n.char.group.position.set(n.x,groundHeight(n.x,n.z),n.z);
    n.char.group.rotation.y=n.angle;
    // chief marker bob
    if(n.chief&&state.quest===0)n.char.inner.position.y+=Math.abs(Math.sin(performance.now()/300))*0.12;
  }
}
function updatePickups(dt){
  for(let i=coinsArr.length-1;i>=0;i--){
    const c=coinsArr[i];c.t+=dt;
    const dx=P.x-c.x,dz=P.z-c.z,d=Math.hypot(dx,dz);
    if(d<3.2&&state.started){c.x+=dx/d*dt*6;c.z+=dz/d*dt*6;}
    c.mesh.position.set(c.x,groundHeight(c.x,c.z)+0.65+Math.sin(c.t*5)*0.12,c.z);
    c.mesh.rotation.y+=dt*5;
    if(d<0.85&&state.started){
      scene.remove(c.mesh);coinsArr.splice(i,1);
      state.coins++;sfx.coin();updateHp();
    }
  }
  for(const p of particles){
    if(p.life<=0){p.mesh.visible=false;continue;}
    p.life-=dt;p.vy-=11*dt;
    p.mesh.position.x+=p.vx*dt;p.mesh.position.y+=p.vy*dt;p.mesh.position.z+=p.vz*dt;
    p.mesh.rotation.x+=dt*7;p.mesh.rotation.y+=dt*5;
    if(p.life<=0)p.mesh.visible=false;
  }
  if(slashT>0){slashT-=dt;slashMesh.rotation.z=2.4-(0.18-Math.max(0,slashT))/0.18*2.2;
    if(slashT<=0)slashMesh.visible=false;}
}

/* ---------- minimap ---------- */
const mm=$('minimap').getContext('2d');
function drawMinimap(){
  const W=264,H=300;
  const sx=x=>(x+WX)/(WX*2)*W, sz=z=>(z-WZ0)/(WZ1-WZ0)*H;
  mm.fillStyle='#3f8f3a';mm.fillRect(0,0,W,H);
  mm.fillStyle='#e8d29a';mm.fillRect(0,sz(40),W,H-sz(40));               // beach
  mm.fillStyle='#7cc95e';mm.fillRect(sx(-46),sz(-6),sx(-20)-sx(-46),sz(26)-sz(-6)); // meadow
  mm.fillStyle='#2e7d32';mm.fillRect(sx(-24),sz(-48),sx(24)-sx(-24),sz(0)-sz(-48)); // forest
  mm.fillStyle='#9a9aa2';mm.fillRect(sx(26),sz(-44),sx(58)-sx(26),sz(-8)-sz(-44));  // hills
  mm.fillStyle='#6e6a60';mm.fillRect(sx(-52),sz(-48),sx(-33)-sx(-52),sz(-32)-sz(-48)); // cave
  mm.fillStyle='#2e8fd8';mm.fillRect(0,sz(3),W,sz(7)-sz(3));            // river
  mm.beginPath();mm.arc(sx(40),sz(18),26,0,7);mm.fill();                 // lake
  mm.beginPath();mm.arc(sx(-38),sz(4),16,0,7);mm.fill();                 // pond
  mm.fillStyle='#8a5a33';mm.fillRect(sx(-1.4),sz(-66),sx(1.4)-sx(-1.4),sz(40)-sz(-66)); // path
  mm.fillStyle='#c9a06a';mm.fillRect(sx(-16),sz(10),sx(16)-sx(-16),sz(32)-sz(10));      // village
  mm.fillStyle='#8d8578';mm.fillRect(sx(-14),sz(-86),sx(14)-sx(-14),sz(-62)-sz(-86));   // temple
  const dot=(x,z,c,r)=>{mm.fillStyle=c;mm.beginPath();mm.arc(sx(x),sz(z),r,0,7);mm.fill();
    mm.strokeStyle='#fff';mm.lineWidth=1.5;mm.stroke();};
  for(const n of npcs)dot(n.x,n.z,n.chief?'#ffd93d':'#7cc9ff',n.chief?6:4);
  for(const e of enemies)if(!e.dead)dot(e.x,e.z,e.isBoss?'#ff2222':'#ff7043',e.isBoss?7:4);
  if(!state.switchOn&&state.quest===2)dot(4.6,-59,'#ff5252',6);
  // player arrow
  mm.save();mm.translate(sx(P.x),sz(P.z));mm.rotate(Math.atan2(Math.sin(P.angle),-Math.cos(P.angle)));
  mm.fillStyle='#fff';mm.beginPath();mm.moveTo(0,-9);mm.lineTo(6,7);mm.lineTo(-6,7);mm.closePath();mm.fill();
  mm.strokeStyle='#2e7fc2';mm.lineWidth=2;mm.stroke();mm.restore();
}

/* ---------- quest marker / compass / regions ---------- */
let beacon=null;
function questTarget(){
  if(state.quest===0){const c=npcs.find(n=>n.chief);return c?{x:c.x,z:c.z}:null;}
  if(state.quest===1){
    let best=null,bd=1e9;
    for(const e of enemies)if(!e.dead&&e.zone==='forest'){
      const d=Math.hypot(e.x-P.x,e.z-P.z);if(d<bd){bd=d;best=e;}}
    return best?{x:best.x,z:best.z}:null;
  }
  if(state.quest===2)return {x:4.6,z:-59};
  if(state.quest===3&&boss&&!boss.dead)return {x:boss.x,z:boss.z};
  return null;
}
const REGIONS=[
  {name:'🏖️ Bãi biển phía nam',test:(x,z)=>z>40},
  {name:'🏡 Làng Khối Vuông',test:(x,z)=>Math.abs(x)<17&&z>8&&z<34},
  {name:'🌼 Đồng cỏ phía tây',test:(x,z)=>x<-20&&z>-8&&z<28},
  {name:'🕳️ Hang Đá Pha Lê',test:(x,z)=>x<-32&&z<-30&&z>-52},
  {name:'⛰️ Đồi Tàn Tích',test:(x,z)=>x>24&&z<-6&&z>-48},
  {name:'💧 Hồ phía đông',test:(x,z)=>x>26&&z>=0&&z<34},
  {name:'👑 Đền Cổ — Vua Goblin',test:(x,z)=>z<-62&&Math.abs(x)<18},
  {name:'🏛️ Đường lên đền',test:(x,z)=>z<-48},
  {name:'🌲 Rừng quái',test:(x,z)=>z<2&&z>=-48},
  {name:'🌾 Thung lũng',test:()=>true}];
let markerT=0;
function updateMarker(dt){
  markerT+=dt;if(markerT<0.12)return;markerT=0;
  const dirs=['Bắc','Đông-Bắc','Đông','Đông-Nam','Nam','Tây-Nam','Tây','Tây-Bắc'];
  // camera forward heading: yaw=0 -> north(-z)
  let heading=Math.atan2(-Math.sin(cam.yaw),Math.cos(cam.yaw)); // 0=N, + = east-ish
  let idx=Math.round(((heading%(Math.PI*2))+Math.PI*2)%(Math.PI*2)/(Math.PI/4))%8;
  $('compass').textContent='🧭 '+dirs[idx];
  const t=questTarget();
  if(!beacon){
    beacon=new THREE.Mesh(new THREE.CylinderGeometry(0.55,0.55,16,10,1,true),
      new THREE.MeshBasicMaterial({color:0xffd93d,transparent:true,opacity:0.28,side:THREE.DoubleSide,depthWrite:false}));
    scene.add(beacon);
  }
  if(t&&state.started&&!state.over){
    const dx=t.x-P.x,dz=t.z-P.z,dist=Math.hypot(dx,dz);
    const worldAng=Math.atan2(dx,-dz);           // 0 = north
    const rel=worldAng-heading;
    $('markerArrow').style.transform=`rotate(${rel*180/Math.PI-90}deg)`;
    $('markerDist').textContent='🎯 '+Math.round(dist)+'m';
    beacon.visible=dist>4;
    beacon.position.set(t.x,groundHeight(t.x,t.z)+8,t.z);
  }else{
    $('markerDist').textContent='';
    beacon.visible=false;
  }
  if(state.started&&!state.over){
    const r=REGIONS.find(r=>r.test(P.x,P.z));
    if(r&&r.name!==state.region){
      const first=!state.region;state.region=r.name;
      if(!first)toast(r.name,2.2);
    }
  }
}

/* ---------- camera + main loop ---------- */
function updateCamera(dt=0.016){
  const gy=groundHeight(P.x,P.z);
  const tx=P.x,ty=gy+1.9,tz=P.z;
  let cx=tx+Math.sin(cam.yaw)*Math.cos(cam.pitch)*cam.dist;
  let cz=tz+Math.cos(cam.yaw)*Math.cos(cam.pitch)*cam.dist;
  let cy=ty+Math.sin(cam.pitch)*cam.dist;
  cy=Math.max(cy,groundHeight(cx,cz)+0.7);
  // pull camera in when terrain (cliff/hill) would block the view
  let fx=cx,fy=cy,fz=cz;
  for(let i=2;i<=10;i++){
    const t=i/10,px=lerp(tx,cx,t),py=lerp(ty,cy,t),pz=lerp(tz,cz,t);
    if(groundHeight(px,pz)+0.45>py){
      const t2=Math.max(0.28,(i-1)/10);
      fx=lerp(tx,cx,t2);fy=lerp(ty,cy,t2);fz=lerp(tz,cz,t2);
      break;
    }
  }
  cx=fx;cy=fy;cz=fz;
  if(cam.snap){camera.position.set(cx,cy,cz);cam.snap=false;}
  else{
    const k=1-Math.exp(-dt*16);   // smooth follow, settles fast, no orbit drift
    camera.position.x+=(cx-camera.position.x)*k;
    camera.position.y+=(cy-camera.position.y)*k;
    camera.position.z+=(cz-camera.position.z)*k;
  }
  camera.lookAt(tx,ty,tz);
  sun.position.set(P.x+28,42,P.z+18);
  sun.target.position.set(P.x,0,P.z);
}
let lastT=performance.now(),mmT=0,frameN=0;
function animate(){
  requestAnimationFrame(animate);
  const now=performance.now();
  const dt=Math.min(0.05,(now-lastT)/1000);lastT=now;
  if(state.started){
    updatePlayer(dt);updateEnemies(dt);updateNpcs(dt);updatePickups(dt);
  }else if(player){
    animateChar(player,dt,0);
    for(const n of npcs)animateChar(n.char,dt,0);
  }
  if(gateOpen&&gateAnim<1){
    gateAnim=Math.min(1,gateAnim+dt*0.45);
    if(gateMesh)gateMesh.position.y=4.4-gateAnim*4.5;
  }
  if(window.__water)window.__water.position.y=1.25+Math.sin(now/900)*0.05;
  if(window.__windmill)window.__windmill.rotation.z+=dt*0.55;
  if(window.__boat)window.__boat.position.y=1.15+Math.sin(now/1100)*0.09;
  if(window.__clouds)for(const cl of window.__clouds){cl.position.x+=dt*0.7;if(cl.position.x>85)cl.position.x=-85;}
  updateCamera(dt);updateMarker(dt);
  mmT+=dt;if(mmT>0.15){mmT=0;drawMinimap();}
  frameN++;
  // headless rig: after a few real frames, skip GPU render so virtual-time
  // screenshots/autotest don't render hundreds of swiftshader frames
  if(!LIGHT_RENDER||frameN<=12)renderer.render(scene,camera);
}

/* ---------- boot / shots / autotest ---------- */
function teleport(x,z){P.x=x;P.z=z;cam.snap=true;
  if(player)player.group.position.set(x,groundHeight(x,z),z);}
function startGame(){
  if(state.started)return;state.started=true;
  $('startScreen').style.display='none';
  toast('Đi vào làng gặp Trưởng làng nhé! 🧙',3);
}
$('startBtn').addEventListener('click',()=>{if(window.__ready)startGame();});
function setupShot(name){
  if(name==='village'){teleport(0,28.5);P.angle=Math.PI;cam.yaw=0.15;cam.pitch=0.30;}
  else if(name==='forest'){teleport(0,-3);P.angle=Math.PI-0.4;cam.yaw=0.45;cam.pitch=0.34;setQuest(1);
    const e=enemies.find(e=>!e.dead&&e.zone==='forest');
    if(e){e.x=2.2;e.z=-7.5;e.aggro=true;e.angle=Math.atan2(P.x-e.x,P.z-e.z);}
    setTimeout(()=>doAttack(),400);}
  else if(name==='boss'){teleport(3.2,-69);P.angle=Math.PI+0.5;cam.yaw=-0.5;cam.pitch=0.30;
    state.switchOn=true;gateOpen=true;gateAnim=1;if(gateMesh)gateMesh.position.y=4.4-4.5;
    setQuest(3);if(boss){boss.x=0;boss.z=-74.5;boss.aggro=true;state.bossActive=true;
      $('bossWrap').style.display='block';}}
  else if(name==='hills'){teleport(23,-21);P.angle=Math.PI/2-0.3;cam.yaw=-Math.PI/2+0.3;cam.pitch=0.34;}
  else if(name==='meadow'){teleport(-23.5,26.5);P.angle=-2.13;cam.yaw=1.0;cam.pitch=0.32;}
  else if(name==='beach'){teleport(13,42.5);P.angle=0.45;cam.yaw=3.55;cam.pitch=0.30;}
  else if(name==='cave'){teleport(-43,-36.5);P.angle=Math.PI;cam.yaw=0.1;cam.pitch=0.34;}
  else if(name==='lake'){teleport(27,18);P.angle=-Math.PI/2;cam.yaw=-1.4;cam.pitch=0.34;}
}
function boot(){
  buildTerrain();buildNature();buildVillage();buildPOIs();buildTemple();spawnWorldActors();
  setQuest(0);updateHp();drawMinimap();
  updateCamera();animate();
  $('startBtn').textContent='CHƠI';
  window.__ready=true;
  if(params.has('shot')||params.has('test'))startGame();
  if(params.has('shot'))setupShot(params.get('shot'));
  if(params.has('test'))runAutotest();
}
window.__game={state,P,cam,joy,enemies,npcs,teleport,doAttack,doRoll,doInteract,damageEnemy,hurtPlayer,
  groundHeight,setQuest,startGame,setupShot,gainXp,questTarget,moveActor,get boss(){return boss;},get player(){return player;},
  get gateOpen(){return gateOpen;},get terrainCount(){return terrainCount;}};

async function runAutotest(){
  const R=[];const ok=(name,cond)=>R.push((cond?'PASS':'FAIL')+' '+name);
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  try{
    ok('load: player+npcs+enemies open world',!!player&&npcs.length>=7&&enemies.length>=20);
    ok('voxel terrain instanced >20000 cubes',terrainCount>20000);
    ok('boss exists',!!boss&&boss.isBoss);
    // joystick movement (real pointer events on joystick)
    teleport(0,33);cam.yaw=0;const z0=P.z;
    const jr=joyBase.getBoundingClientRect();
    const cx=jr.left+jr.width/2,cy=jr.top+jr.height/2;
    joyBase.dispatchEvent(new PointerEvent('pointerdown',{pointerId:11,clientX:cx,clientY:cy-30,bubbles:true}));
    ok('joystick captures finger',joy.id===11&&joy.y<-0.5);
    for(let i=0;i<150;i++)updatePlayer(1/60);
    joyBase.dispatchEvent(new PointerEvent('pointerup',{pointerId:11,clientX:cx,clientY:cy-30,bubbles:true}));
    ok('joystick move north + release stops',P.z<z0-2&&joy.x===0&&joy.y===0);
    // camera swipe: moves while swiping, ZERO drift after finger stops
    const yaw0=cam.yaw;
    canvas.dispatchEvent(new PointerEvent('pointerdown',{pointerId:22,clientX:600,clientY:300,bubbles:true}));
    canvas.dispatchEvent(new PointerEvent('pointermove',{pointerId:22,clientX:520,clientY:320,bubbles:true}));
    const yaw1=cam.yaw;
    ok('camera swipe orbits',Math.abs(yaw1-yaw0)>0.2);
    await wait(350);
    ok('camera no drift while finger held still',cam.yaw===yaw1);
    canvas.dispatchEvent(new PointerEvent('pointerup',{pointerId:22,clientX:520,clientY:320,bubbles:true}));
    await wait(350);
    ok('camera no inertia after release',cam.yaw===yaw1);
    cam.yaw=0;
    // talk to chief -> quest 1
    const chief=npcs.find(n=>n.chief);
    teleport(chief.x+1.2,chief.z+1.2);doInteract();await wait(80);
    ok('dialog opens',!!dialogNpc);
    for(let i=0;i<4&&dialogNpc;i++){doInteract();await wait(50);}
    ok('quest advances to forest',state.quest===1);
    // slash hits enemy
    const e=enemies.find(e=>e.zone==='forest'&&!e.dead);
    teleport(e.x,e.z+2);P.angle=Math.PI;const hp0=e.hp;
    P.atkCd=0;doAttack();await wait(220);
    ok('slash damages enemy',e.hp<hp0);
    // roll avoids damage
    const php=state.playerHp;P.rollCd=0;P.hurtCd=0;doRoll();
    const blocked=!hurtPlayer(20,e.x,e.z);
    ok('roll dodges damage (i-frames)',blocked&&state.playerHp===php);
    for(let i=0;i<200&&P.rollT>0;i++)updatePlayer(1/60);
    P.hurtCd=0;hurtPlayer(10,e.x,e.z);
    ok('enemy hit damages player',state.playerHp===php-10);
    // kill 3 forest -> quest 2
    for(const fe of enemies.filter(e=>e.zone==='forest'&&!e.dead).slice(0,3))damageEnemy(fe,9999,0,-1);
    await wait(120);
    ok('kill 3 forest -> quest switch',state.quest===2);
    // chest coins (collect via pickup update)
    const chest=interactables.find(i=>i.kind==='chest');
    teleport(chest.x,chest.z+1.6);doInteract();await wait(80);
    for(let i=0;i<240;i++)updatePickups(1/60);
    ok('chest gives coins',state.coins>0);
    // open world: travel across regions without errors
    let travelOk=true;const seenRegions=new Set();
    for(const [tx,tz] of [[0,44],[-30,16],[-43,-36],[36,-28],[34,18],[0,-56]]){
      teleport(tx,tz);updatePlayer(1/60);updateMarker(1);
      if(!isFinite(groundHeight(tx,tz))||!isFinite(P.x))travelOk=false;
      seenRegions.add(state.region);
    }
    ok('travel many regions',travelOk&&seenRegions.size>=5);
    ok('quest marker target exists',!!questTarget());
    // house collision: cannot walk through wall
    teleport(-5.2,24);moveActor(P,-4,0,0.45);
    ok('house wall collision',P.x>-6.9);
    // level up
    const lv0=state.level;gainXp(400);
    ok('gain xp -> level up',state.level>lv0);
    // enemy respawn by zone
    const me=enemies.find(e=>e.zone==='meadow'&&!e.dead);
    damageEnemy(me,9999,0,-1);
    const wasDead=me.dead;me.respawnT=0.01;updateEnemies(0.05);
    ok('enemy respawns',wasDead&&!me.dead&&me.hp===me.maxHp);
    // switch opens gate -> quest 3
    teleport(4.6,-57.4);doInteract();await wait(120);
    ok('switch opens gate + quest boss',state.switchOn&&gateOpen&&state.quest===3);
    // boss activates
    teleport(0,-66);
    for(let i=0;i<120&&!state.bossActive;i++)updateEnemies(1/60);
    ok('boss activates + bar shows',state.bossActive&&$('bossWrap').style.display==='block');
    damageEnemy(boss,99999,0,-1);await wait(200);
    ok('boss dies -> quest done',state.bossDead&&state.quest===4);
    await wait(2000);
    ok('win screen shows',state.over&&$('endScreen').style.display==='flex');
  }catch(err){R.push('FAIL exception '+err.message);}
  window.__testResults=R;
  const d=document.createElement('div');d.id='testResults';d.textContent=R.join(' | ');
  document.body.appendChild(d);
  console.log('AUTOTEST\n'+R.join('\n'));
}
try{boot();}catch(err){
  console.error(err);
  $('startBtn').textContent='LỖI TẢI GAME';
  toast('Lỗi tải: '+err.message,8);
}
