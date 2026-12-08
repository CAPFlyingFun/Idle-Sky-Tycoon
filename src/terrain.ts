import * as THREE from 'three';
import {loadMapImage} from './map-tiles';
import {tileXY,tileGeo,type MapStyle} from './basemaps';
export {tileXY,tileGeo} from './basemaps';
import {fromGeo,toGeo,regionWidth,type Region} from './geography';
// Terrarium RGB decoding and Mercator projection adapted from Visual Sensor Studio.
export function decodeHeight(r:number,g:number,b:number){return r*256+g+b/256-32768}
type Tile={x:number;y:number;z:number;key:string};
type Entry={mesh:THREE.Mesh;heights:Float32Array};
const N=32;
function tileKey(x:number,y:number,z:number){return z+'/'+x+'/'+y}
function wrappedX(x:number,z:number){const n=2**z;return ((x%n)+n)%n}
export class Terrain {
 readonly group=new THREE.Group();
 private entries=new Map<string,Entry>();
 private pending=new Map<string,AbortController>();
 private failed=new Map<string,number>();
 private wanted=new Set<string>();
 private queue:Tile[]=[];
 private generation=0;
 private last=-Infinity;
 private region:Region;
 private style:MapStyle='auto';
 constructor(region:Region){this.region={...region}}
 reset(region:Region,style:MapStyle=this.style){this.style=style;this.generation++;for(const p of this.pending.values())p.abort();this.pending.clear();for(const e of this.entries.values())this.dispose(e);this.entries.clear();this.failed.clear();this.wanted.clear();this.queue=[];this.region={...region};this.last=-Infinity;}
 private dispose(e:Entry){this.group.remove(e.mesh);e.mesh.geometry.dispose();const mat=e.mesh.material as THREE.MeshStandardMaterial;mat.map?.dispose();mat.dispose()}
 get status(){const textured=[...this.entries.values()].filter(e=>(e.mesh.material as THREE.MeshStandardMaterial).map).length;return textured+'/'+this.entries.size+' textured • '+this.entries.size+' terrain tiles • '+(this.pending.size+this.queue.length)+' loading'+(this.failed.size?' • '+this.failed.size+' unavailable':'')}
 update(x:number,y:number,distance:number,now:number){if(now-this.last<350)return;this.last=now;const radius=regionWidth(this.region)/2;const scale=Math.min(1,radius/Math.max(1,Math.hypot(x,y)));const g=toGeo(this.region,x*scale,y*scale);const z=distance>30000?Math.max(2,Math.min(7,Math.floor(Math.log2(40075016.686*Math.cos(this.region.lat*Math.PI/180)/(regionWidth(this.region)*10/3))))):distance>9000?9:distance>3000?10:12;const center=tileXY(g.lat,g.lon,z);const tiles:Tile[]=[];
 // Coarse region overview plus a 3x3 camera neighborhood. No unbounded tile requests.
 const overviewZoom=Math.max(2,Math.min(7,Math.floor(Math.log2(40075016.686*Math.cos(this.region.lat*Math.PI/180)/(regionWidth(this.region)*10/3)))));const overview=tileXY(this.region.lat,this.region.lon,overviewZoom);
 for(const [zoom,c,reach] of [[overviewZoom,overview,2],[Math.max(z,overviewZoom),center,1]] as const){for(let dy=-reach;dy<=reach;dy++)for(let dx=-reach;dx<=reach;dx++){const tx=wrappedX(Math.floor(c.x)+dx,zoom),ty=Math.floor(c.y)+dy;if(ty<0||ty>=2**zoom)continue;const key=tileKey(tx,ty,zoom);if(!tiles.some(t=>t.key===key))tiles.push({x:tx,y:ty,z:zoom,key});}}
 this.wanted=new Set(tiles.map(t=>t.key));
 for(const [key,e] of this.entries)if(!this.wanted.has(key)){this.dispose(e);this.entries.delete(key)}
 for(const [key,p] of this.pending)if(!this.wanted.has(key)){p.abort();this.pending.delete(key)}
 this.queue=tiles.filter(t=>!this.entries.has(t.key)&&!this.pending.has(t.key)&&(this.failed.get(t.key)??0)<now);
 this.pump();
 }
 private pump(){while(this.pending.size<3&&this.queue.length){const t=this.queue.shift()!;if(!this.wanted.has(t.key)||this.pending.has(t.key)||this.entries.has(t.key))continue;const controller=new AbortController(),gen=this.generation;this.pending.set(t.key,controller);void this.load(t,controller.signal).then(e=>{if(gen!==this.generation||!this.wanted.has(t.key)||controller.signal.aborted){this.dispose(e);return}this.entries.set(t.key,e);this.failed.delete(t.key);this.group.add(e.mesh)}).catch(()=>{if(gen===this.generation&&!controller.signal.aborted)this.failed.set(t.key,performance.now()+30000)}).finally(()=>{if(this.pending.get(t.key)===controller)this.pending.delete(t.key);if(gen===this.generation)this.pump()})}}
 private async load(t:Tile,signal:AbortSignal):Promise<Entry>{const response=await fetch('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+t.key+'.png',{signal});if(!response.ok)throw Error('Terrain unavailable');const bitmap=await createImageBitmap(await response.blob());const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d')!;ctx.drawImage(bitmap,0,0);bitmap.close();const pixels=ctx.getImageData(0,0,c.width,c.height).data;
 const pos:number[]=[],colors:number[]=[],indices:number[]=[],uv:number[]=[];const heights=new Float32Array((N+1)**2);
 for(let j=0;j<=N;j++)for(let i=0;i<=N;i++){const u=i/N,v=j/N,px=Math.min(c.width-1,Math.floor(u*c.width)),py=Math.min(c.height-1,Math.floor(v*c.height)),k=(py*c.width+px)*4;const raw=decodeHeight(pixels[k],pixels[k+1],pixels[k+2]);const h=raw<=-32767?0:Math.max(0,raw);heights[j*(N+1)+i]=h;const geo=tileGeo(t.x+u,t.y+v,t.z),p=fromGeo(this.region,geo.lat,geo.lon);pos.push(p.x,h/10,p.y);uv.push(u,1-v);const color=new THREE.Color(h<1?0x254b65:h<150?0x52754b:h<700?0x76845a:h<2000?0x9b896b:0xb9b6ac);colors.push(color.r,color.g,color.b)}
 for(let j=0;j<N;j++)for(let i=0;i<N;i++){const a=j*(N+1)+i,b=a+1,c=a+N+1,d=c+1;indices.push(a,c,b,b,c,d)}
 const geom=new THREE.BufferGeometry();geom.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geom.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geom.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geom.setIndex(indices);geom.computeVertexNormals();const mat=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:1,polygonOffset:true,polygonOffsetFactor:-t.z,polygonOffsetUnits:-t.z});const mesh=new THREE.Mesh(geom,mat);mesh.renderOrder=t.z;try{const image=await loadMapImage(t.z,t.x,t.y,this.style,true);if(!signal.aborted){const texture=new THREE.Texture(image);texture.colorSpace=THREE.SRGBColorSpace;texture.needsUpdate=true;mat.map=texture;mat.vertexColors=false;mat.needsUpdate=true;}}catch{/* elevation colors remain available */}return{mesh,heights}}
}
