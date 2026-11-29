'use strict';

const $ = id => document.getElementById(id);
const canvas = $('art');
const ctx = canvas.getContext('2d', {alpha:false});
const {width:worldW, height:worldH, tiles, photos} = galleryData;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo,v));
const mix = (a,b,t) => a+(b-a)*t;
const smooth = t => t*t*(3-2*t);
const stageColor = '#121418';
const imageDir = './images/';
let width=1, height=1, fit=1, dpr=1;
let camera={x:worldW/2,y:worldH/2,z:1}, motion=null, frame=0, chosen=-1;
let thumbs=null, moving=false;
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const longEdge = p => Math.max(p.w,p.h);
const relative = e => {const r=canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
const center = () => ({x:width/2,y:height/2});
// Both drawing and picking use the artwork's original coordinates at every scale.
const placements=tiles.map(tile=>{
  const [u,v,uw,vh]=tile.crop;
  return {...tile,u,v,uw,vh};
});
const hitContext=document.createElement('canvas').getContext('2d');
function worldAt(p){
  const k=fit*camera.z;
  return {x:camera.x+(p.x-width/2)/k,y:camera.y+(p.y-height/2)/k};
}
function locate(p){
  const point=worldAt(p);
  const i=hitContext.isPointInPath(glyphs,point.x,point.y)
    ?placements.findIndex(r=>point.x>=r.x&&point.x<r.x+r.w&&point.y>=r.y&&point.y<r.y+r.h)
    :-1;
  return {...point,i};
}
const densities=placements.map(r=>Math.min(photos[r.id].w*r.uw/r.w,photos[r.id].h*r.vh/r.h));
const maximumDensity=Math.max(...densities);
function nativeZoom(i){
  return Math.max(1,(i<0?maximumDensity:densities[i])/(fit*dpr));
}
function anchorCamera(point,p,z){
  const k=fit*z;
  camera={x:point.x-(p.x-width/2)/k,y:point.y-(p.y-height/2)/k,z};
}
function schedule(){if(!frame)frame=requestAnimationFrame(paint);}
function zoomBy(p,factor){
  const a=locate(p),prior=motion?.kind==='wheel'?motion.to:camera.z;
  const ceiling=factor<1?Math.max(camera.z,nativeZoom(a.i)):nativeZoom(a.i);
  const to=clamp(prior*factor,1,Math.max(ceiling,camera.z));
  motion={kind:'wheel',from:camera.z,to,anchor:a,p,start:performance.now(),ms:reduced?0:125};
  schedule();
}
function fly(x,y,z){
  motion={kind:'fly',before:{...camera},x,y,to:z,start:performance.now(),ms:reduced?0:280};schedule();
}
function reset(){chosen=-1;fly(worldW/2,worldH/2,1);}
function focusPoint(r){
  // A tile cut by a curved stroke may have its center in the empty surround.
  const middle={x:r.x+r.w/2,y:r.y+r.h/2};
  if(hitContext.isPointInPath(glyphs,middle.x,middle.y))return middle;
  let nearest=middle,best=Infinity;
  for(let y=.5;y<16;y++)for(let x=.5;x<16;x++){
    const point={x:r.x+x*r.w/16,y:r.y+y*r.h/16};
    const distance=(x-8)**2+(y-8)**2;
    if(distance<best&&hitContext.isPointInPath(glyphs,point.x,point.y)){nearest=point;best=distance;}
  }
  return nearest;
}
function openTile(i,oneToOne=false,point=null){
  if(i<0)return;
  chosen=i;
  const r=placements[i],focus=point||focusPoint(r);
  const z=oneToOne?nativeZoom(i):clamp(Math.min(width*.91/(fit*r.w),height*.89/(fit*r.h)),1,nativeZoom(i));
  if(point){
    const k=fit*camera.z;
    const p={x:width/2+(point.x-camera.x)*k,y:height/2+(point.y-camera.y)*k};
    motion={kind:'wheel',from:camera.z,to:z,anchor:point,p,start:performance.now(),ms:reduced?0:240};
    schedule();
  }else fly(focus.x,focus.y,z);
}
function adjacent(step){
  if(chosen<0)return;
  openTile((tiles[chosen].id+step+photos.length)%photos.length);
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
  const k=fit*camera.z,left=width/2-camera.x*k,top=height/2-camera.y*k;
  const px=canvas.width/width,py=canvas.height/height;
  ctx.setTransform(px,0,0,py,0,0);ctx.globalAlpha=1;
  ctx.fillStyle=stageColor;ctx.fillRect(0,0,width,height);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  const poster=$('poster');
  const overviewAlpha=thumbs?1-smooth(clamp((camera.z-1)/1.35,0,1)):1;
  if(overviewAlpha<1){
    ctx.save();
    ctx.setTransform(px*k,0,0,py*k,px*left,py*top);
    ctx.clip(glyphs);
    ctx.setTransform(px,0,0,py,0,0);
    for(let i=0;i<placements.length;i++){
      const r=placements[i],x=left+r.x*k,y=top+r.y*k,w=r.w*k,h=r.h*k;
      if(x+w<0||y+h<0||x>=width||y>=height)continue;
      drawRaw(i,r,x,y,w,h);
    }
    ctx.restore();
  }
  if(overviewAlpha>0&&poster.complete&&poster.naturalWidth){
    ctx.globalAlpha=overviewAlpha;
    ctx.drawImage(poster,left,top,worldW*k,worldH*k);
  }
  ctx.globalAlpha=1;
  launch();
}
$('poster').addEventListener('load',schedule);
fetchImage(imageDir+'thumbnails.webp').then(img=>{thumbs=img;schedule();})
  .catch(()=>{canvas.setAttribute('aria-label','画像を読み込めませんでした。ページを再読み込みしてください。');});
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
    gesture={type:'pinch',anchor:locate(p),distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),z:camera.z};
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
  const tap=!moving&&!cancel&&fingers.size===1,p=relative(e),hit=tap?locate(p):null;
  fingers.delete(e.pointerId);startGesture();
  if(hit&&hit.i>=0)openTile(hit.i,false,hit);
}
canvas.addEventListener('pointerup',e=>release(e,false));
canvas.addEventListener('pointercancel',e=>release(e,true));
canvas.addEventListener('lostpointercapture',e=>release(e,true));
window.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==='Escape'||e.key==='Home')reset();
  else if(e.key==='1'&&chosen>=0)openTile(chosen,true);
  else if(e.key==='+'||e.key==='=')zoomBy(center(),1.4);
  else if(e.key==='-')zoomBy(center(),1/1.4);
  else if(e.key==='Enter'&&(e.target===canvas||e.target===document.body)){
    let i=locate(center()).i;
    if(i<0){const w=worldAt(center());
      let best=Infinity;tiles.forEach((_,j)=>{const r=placements[j],d=Math.hypot(w.x-r.x-r.w/2,w.y-r.y-r.h/2);if(d<best){best=d;i=j;}});}
    openTile(i);
  }else if(e.key.startsWith('Arrow')){
    if(chosen>=0&&(e.key==='ArrowLeft'||e.key==='ArrowRight'))adjacent(e.key==='ArrowLeft'?-1:1);
    else{motion=null;const step=120/(fit*camera.z);
      camera.x+=({'ArrowLeft':-step,'ArrowRight':step}[e.key]||0);camera.y+=({'ArrowUp':-step,'ArrowDown':step}[e.key]||0);schedule();}
  }else return;e.preventDefault();
});
new ResizeObserver(resize).observe($('stage'));window.addEventListener('resize',resize);resize();
