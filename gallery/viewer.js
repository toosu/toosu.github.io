'use strict';

const $ = id => document.getElementById(id);
const canvas = $('art');
const ctx = canvas.getContext('2d', {alpha:false});
const {width:worldW, height:worldH, tiles, photos} = galleryData;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo,v));
const mix = (a,b,t) => a+(b-a)*t;
const smooth = t => t*t*(3-2*t);
const edge = 138;
const stageColor = '#121418';
const imageDir = './images/';
let width=1, height=1, fit=1, dpr=1;
let camera={x:worldW/2,y:worldH/2,z:1}, motion=null, frame=0, chosen=-1;
let lettering=null, thumbs=null, hitMask=null, moving=false;
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const longEdge = p => Math.max(p.w,p.h);
const relative = e => {const r=canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
const center = () => ({x:width/2,y:height/2});
const amount = z => smooth(clamp(Math.log(z/1.06)/Math.log(3.25/1.06),0,1));
const locations=tiles.map((t,i)=>{
  const p=photos[t.id],isMain=i<photos.length;
  const col=isMain?Math.round((t.x-336)/144):Math.round((t.x-1295)/(3410/35));
  const row=isMain?Math.round((t.y-1250)/92):Math.round((t.y-846)/(259/3));
  const w=edge*p.w/longEdge(p),h=edge*p.h/longEdge(p);
  return {x:worldW/2+(col-(isMain?18:17))*144-w/2,y:(isMain?1050:515)+row*144-h/2,w,h};
});
function geometry(i,t){
  const a=tiles[i],b=locations[i],s=a.crop;
  return {x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),w:mix(a.w,b.w,t),h:mix(a.h,b.h,t),
    u:mix(s[0],0,t),v:mix(s[1],0,t),uw:mix(s[2],1,t),vh:mix(s[3],1,t)};
}
function worldAt(p){const k=fit*camera.z;return {x:camera.x+(p.x-width/2)/k,y:camera.y+(p.y-height/2)/k};}
function locate(p,allowUnderMask=false){
  const w=worldAt(p),t=amount(camera.z);
  for(let i=tiles.length-1;i>=0;i--){
    const r=geometry(i,t),u=(w.x-r.x)/r.w,v=(w.y-r.y)/r.h;
    if(u<0||v<0||u>=1||v>=1)continue;
    if(!allowUnderMask && t<.1 && hitMask){
      const px=i%20*106+Math.floor(u*106),py=Math.floor(i/20)*70+Math.floor(v*70);
      if(hitMask[(py*lettering.width+px)*4+3]<45)continue;
    }
    return {i,u:r.u+u*r.uw,v:r.v+v*r.vh};
  }
  return {i:-1,x:w.x,y:w.y};
}
function materialPoint(a,z){
  if(a.i<0)return a;
  const r=geometry(a.i,amount(z));
  return {x:r.x+(a.u-r.u)/r.uw*r.w,y:r.y+(a.v-r.v)/r.vh*r.h};
}
function nativeZoom(i){
  const pixels=i<0?7680:longEdge(photos[tiles[i].id]);
  return Math.max(3.25,pixels/(fit*edge*dpr));
}
function anchorCamera(a,p,z){
  const w=materialPoint(a,z),k=fit*z;
  camera={x:w.x-(p.x-width/2)/k,y:w.y-(p.y-height/2)/k,z};
}
function schedule(){if(!frame)frame=requestAnimationFrame(paint);}
function zoomBy(p,factor){
  const a=locate(p,true),prior=motion?.kind==='wheel'?motion.to:camera.z;
  const ceiling=factor<1?Math.max(camera.z,nativeZoom(a.i)):nativeZoom(a.i);
  const to=clamp(prior*factor,1,Math.max(ceiling,camera.z));
  motion={kind:'wheel',from:camera.z,to,anchor:a,p,start:performance.now(),ms:reduced?0:125};
  schedule();
}
function fly(x,y,z){
  motion={kind:'fly',before:{...camera},x,y,to:z,start:performance.now(),ms:reduced?0:280};schedule();
}
function reset(){chosen=-1;fly(worldW/2,worldH/2,1);updateBar();}
function openTile(i,oneToOne=false){
  if(i<0)return;
  chosen=i;const r=locations[i];
  const z=oneToOne?nativeZoom(i):clamp(Math.min(width*.91/(fit*r.w),height*.89/(fit*r.h)),3.25,nativeZoom(i));
  fly(r.x+r.w/2,r.y+r.h/2,z);updateBar();
}
function adjacent(step){
  if(chosen<0)return;
  openTile((tiles[chosen].id+step+photos.length)%photos.length);
}
function updateBar(){
  const active=chosen>=0;
  for(const id of ['prev','next','native'])$(id).hidden=!active;
  $('caption').textContent=active?'写真 '+(tiles[chosen].id+1)+' / '+photos.length:photos.length+'枚の写真';
}
function resize(){
  const r=canvas.getBoundingClientRect();width=Math.max(1,r.width);height=Math.max(1,r.height);
  dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  fit=Math.min(width/worldW,height/worldH);schedule();
}
function fetchImage(url){
  return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error(url));img.src=url;});
}
// Visible photos request only the resolution needed for their onscreen pixel size.
const cache=new Map(), failures=new Map();
let wanted=new Map(),loading=0,stamp=0;
const maxPixels=24e6;
function resource(path,priority){
  const state=cache.get(path);
  if(state?.img){state.seen=stamp;return state.img;}
  if(!state && (failures.get(path)||0)<Date.now()){
    wanted.set(path,Math.min(priority,wanted.get(path)??Infinity));
  }
  return null;
}
function trim(){
  let pixels=0;
  const ready=[...cache.entries()].filter(([,s])=>s.img);
  for(const [,s] of ready)pixels+=s.img.width*s.img.height;
  ready.sort((a,b)=>a[1].seen-b[1].seen);
  for(const [key,state] of ready){
    if(pixels<=maxPixels||state.seen===stamp)break;
    pixels-=state.img.width*state.img.height;cache.delete(key);
  }
}
function launch(){
  for(const [key] of [...wanted].sort((a,b)=>a[1]-b[1])){
    if(loading>=4)break;
    if(cache.has(key))continue;
    cache.set(key,{img:null,seen:stamp});loading++;
    fetchImage(imageDir+key).then(img=>cache.set(key,{img,seen:stamp})).catch(()=>{
      cache.delete(key);failures.set(key,Date.now()+15000);
    }).finally(()=>{loading--;schedule();});
  }
  trim();
}
function drawRaw(i,r,x,y,w,h){
  const p=photos[tiles[i].id],id=String(tiles[i].id).padStart(3,'0');
  const physical=Math.max(w/r.uw,h/r.vh)*dpr,dist=Math.hypot(x+w/2-width/2,y+h/2-height/2)/Math.max(width,height);
  let img=thumbs, bounds=p.thumb;
  if(physical>150){
    const m=resource(id+'-m.jpg',dist);
    if(m){img=m;bounds=[0,0,m.width,m.height];}
  }
  if(physical>820){
    const large=longEdge(p)>2048;
    const l=resource(id+(large?'-l.jpg':'.jpg'),1+dist);
    if(l){img=l;bounds=[0,0,l.width,l.height];}
  }
  if(img){
    ctx.drawImage(img,bounds[0]+r.u*bounds[2],bounds[1]+r.v*bounds[3],r.uw*bounds[2],r.vh*bounds[3],x,y,w,h);
  }
  if(longEdge(p)<=2048||physical<=1770)return;
  const fullW=w/r.uw,fullH=h/r.vh,ox=x-r.u*fullW,oy=y-r.v*fullH;
  const x0=Math.max(0,x),y0=Math.max(0,y),x1=Math.min(width,x+w),y1=Math.min(height,y+h);
  const startX=clamp(Math.floor((x0-ox)/fullW*p.w/768),0,Math.ceil(p.w/768)-1);
  const endX=clamp(Math.ceil((x1-ox)/fullW*p.w/768),1,Math.ceil(p.w/768));
  const startY=clamp(Math.floor((y0-oy)/fullH*p.h/768),0,Math.ceil(p.h/768)-1);
  const endY=clamp(Math.ceil((y1-oy)/fullH*p.h/768),1,Math.ceil(p.h/768));
  ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
  for(let ty=startY;ty<endY;ty++)for(let tx=startX;tx<endX;tx++){
    const image=resource(id+'/'+tx+'-'+ty+'.jpg',2+dist);
    if(image)ctx.drawImage(image,ox+tx*768/p.w*fullW,oy+ty*768/p.h*fullH,image.width/p.w*fullW,image.height/p.h*fullH);
  }
  ctx.restore();
}
function paint(now){
  frame=0;
  if(motion){
    const m=motion,t=m.ms?clamp((now-m.start)/m.ms,0,1):1;
    const e=1-Math.pow(1-t,3),from=m.kind==='wheel'?m.from:m.before.z;
    const z=Math.exp(mix(Math.log(from),Math.log(m.to),e));
    if(m.kind==='wheel')anchorCamera(m.anchor,m.p,z);
    else camera={x:mix(m.before.x,m.x,e),y:mix(m.before.y,m.y,e),z};
    if(t===1)motion=null;else schedule();
  }
  stamp++;wanted=new Map();
  const t=amount(camera.z),k=fit*camera.z,left=width/2-camera.x*k,top=height/2-camera.y*k;
  ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);ctx.globalAlpha=1;
  ctx.fillStyle=stageColor;ctx.fillRect(0,0,width,height);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  const poster=$('poster');
  if(t===0||!thumbs||!lettering){
    if(poster.complete&&poster.naturalWidth)ctx.drawImage(poster,left,top,worldW*k,worldH*k);
  }else{
    for(let i=0;i<tiles.length;i++){
      const r=geometry(i,t),x=left+r.x*k,y=top+r.y*k,w=r.w*k,h=r.h*k;
      if(x+w<0||y+h<0||x>=width||y>=height)continue;
      ctx.globalAlpha=t;drawRaw(i,r,x,y,w,h);
      if(t<1){
        const s=tiles[i].crop;
        ctx.globalAlpha=1-t;
        ctx.drawImage(lettering,i%20*106,Math.floor(i/20)*70,106,70,x+(s[0]-r.u)/r.uw*w,y+(s[1]-r.v)/r.vh*h,s[2]/r.uw*w,s[3]/r.vh*h);
      }
    }
  }
  ctx.globalAlpha=1;$('scale').textContent=camera.z.toFixed(1)+'×';
  launch();
}
$('poster').addEventListener('load',schedule);
Promise.all([fetchImage(imageDir+'lettering.webp'),fetchImage(imageDir+'thumbnails.webp')]).then(([a,b])=>{
  lettering=a;thumbs=b;
  const tmp=document.createElement('canvas');tmp.width=a.width;tmp.height=a.height;
  const g=tmp.getContext('2d',{willReadFrequently:true});g.drawImage(a,0,0);
  hitMask=g.getImageData(0,0,a.width,a.height).data;tmp.width=1;tmp.height=1;schedule();
}).catch(()=>{$('caption').textContent='写真を読み込めません。再読み込みしてください。';});
canvas.addEventListener('wheel',e=>{
  e.preventDefault();
  const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?height:1);
  zoomBy(relative(e),Math.exp(-clamp(delta,-400,400)*.0025));
},{passive:false});
const fingers=new Map();let gesture=null;
function startGesture(){
  motion=null;
  const points=[...fingers.values()];
  if(points.length>=2){
    const [a,b]=points,p={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
    gesture={type:'pinch',anchor:locate(p,true),distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),z:camera.z};
    moving=true;
  }else if(points.length===1)gesture={type:'pan',start:points[0],cam:{...camera}};
  else gesture=null;
}
canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
  if(!fingers.size)moving=false;fingers.set(e.pointerId,relative(e));startGesture();
});
canvas.addEventListener('pointermove',e=>{
  if(!fingers.has(e.pointerId))return;
  const p=relative(e);fingers.set(e.pointerId,p);
  if(gesture?.type==='pinch'){
    const [a,b]=[...fingers.values()];
    const z=clamp(gesture.z*Math.hypot(a.x-b.x,a.y-b.y)/gesture.distance,1,Math.max(gesture.z,nativeZoom(gesture.anchor.i)));
    anchorCamera(gesture.anchor,{x:(a.x+b.x)/2,y:(a.y+b.y)/2},z);
  }else if(gesture?.type==='pan'){
    const dx=p.x-gesture.start.x,dy=p.y-gesture.start.y;
    if(!moving&&Math.hypot(dx,dy)<4)return;
    moving=true;camera={...gesture.cam,x:gesture.cam.x-dx/(fit*camera.z),y:gesture.cam.y-dy/(fit*camera.z)};
  }
  schedule();
});
function release(e,cancel){
  if(!fingers.has(e.pointerId))return;
  const tap=!moving&&!cancel&&fingers.size===1,p=relative(e),hit=tap?locate(p).i:-1;
  fingers.delete(e.pointerId);startGesture();
  if(hit>=0)openTile(hit);
}
canvas.addEventListener('pointerup',e=>release(e,false));
canvas.addEventListener('pointercancel',e=>release(e,true));
canvas.addEventListener('lostpointercapture',e=>release(e,true));
$('home').onclick=reset;$('more').onclick=()=>zoomBy(center(),1.5);$('less').onclick=()=>zoomBy(center(),1/1.5);
$('prev').onclick=()=>adjacent(-1);$('next').onclick=()=>adjacent(1);$('native').onclick=()=>openTile(chosen,true);
$('help').onclick=()=>$('guide').showModal();$('dismiss').onclick=()=>$('guide').close();
window.addEventListener('keydown',e=>{
  if($('guide').open||e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==='Escape'||e.key==='Home')reset();
  else if(e.key==='+'||e.key==='=')zoomBy(center(),1.4);
  else if(e.key==='-')zoomBy(center(),1/1.4);
  else if(e.key==='Enter'&&(e.target===canvas||e.target===document.body)){
    let i=locate(center(),true).i;
    if(i<0){const w=worldAt(center()),t=amount(camera.z);
      let best=Infinity;tiles.forEach((_,j)=>{const r=geometry(j,t),d=Math.hypot(w.x-r.x-r.w/2,w.y-r.y-r.h/2);if(d<best){best=d;i=j;}});}
    openTile(i);
  }else if(e.key.startsWith('Arrow')){
    if(chosen>=0&&(e.key==='ArrowLeft'||e.key==='ArrowRight'))adjacent(e.key==='ArrowLeft'?-1:1);
    else{motion=null;const step=120/(fit*camera.z);
      camera.x+=({'ArrowLeft':-step,'ArrowRight':step}[e.key]||0);camera.y+=({'ArrowUp':-step,'ArrowDown':step}[e.key]||0);schedule();}
  }else return;e.preventDefault();
});
new ResizeObserver(resize).observe($('stage'));window.addEventListener('resize',resize);resize();

