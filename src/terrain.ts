import * as THREE from 'three';
import {loadMapImage} from './map-tiles';
import {tileXY,tileGeo,type MapStyle} from './basemaps';
export {tileXY,tileGeo} from './basemaps';
import {fromGeo,toGeo,regionWidth,type Region} from './geography';
// Terrarium RGB decoding and Mercator projection adapted from Visual Sensor Studio.
export function decodeHeight(r:number,g:number,b:number){return r*256+g+b/256-32768}
type Tile={x:number;y:number;z:number;key:string};
type Entry={mesh:THREE.Mesh;heights:Float32Array;tile:Tile;loadedAt:number;blend:{parent:{value:THREE.Texture|null};offset:{value:THREE.Vector2};scale:{value:number};mix:{value:number}}};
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
 private style:MapStyle='auto';private full=false;private flat=false;private baseKeys=new Set<string>();private desiredKeys=new Set<string>();
 configure(full:boolean,flat:boolean){if(this.full===full&&this.flat===flat)return;this.full=full;this.flat=flat;this.reset(this.region);}
 constructor(region:Region){this.region={...region}}
 reset(region:Region,style:MapStyle=this.style){this.style=style;this.generation++;for(const p of this.pending.values())p.abort();this.pending.clear();for(const e of this.entries.values())this.dispose(e);this.entries.clear();this.failed.clear();this.wanted.clear();this.baseKeys.clear();this.desiredKeys.clear();this.queue=[];this.region={...region};this.last=-Infinity;}
 private dispose(e:Entry){this.group.remove(e.mesh);e.mesh.geometry.dispose();const mat=e.mesh.material as THREE.MeshStandardMaterial;mat.map?.dispose();mat.dispose()}
 get status(){const textured=[...this.entries.values()].filter(e=>(e.mesh.material as THREE.MeshStandardMaterial).map).length;return textured+'/'+this.entries.size+' textured • '+this.entries.size+' terrain tiles • '+(this.pending.size+this.queue.length)+' loading'+(this.failed.size?' • '+this.failed.size+' unavailable':'')}
 update(x:number,y:number,distance:number,now:number,aheadX=x,aheadY=y){this.updateBlend(now);if(now-this.last<350)return;this.last=now;const radius=regionWidth(this.region)/2;const base=Math.max(2,Math.min(12,Math.floor(Math.log2(40075016.686*Math.cos(this.region.lat*Math.PI/180)/(radius*20/4)))));const tiles:Tile[]=[];const add=(z:number,lat:number,lon:number,reach:number)=>{const c=tileXY(lat,lon,z);for(let dy=-reach;dy<=reach;dy++)for(let dx=-reach;dx<=reach;dx++){const tx=wrappedX(Math.floor(c.x)+dx,z),ty=Math.floor(c.y)+dy;if(ty<0||ty>=2**z)continue;const key=tileKey(tx,ty,z);if(!tiles.some(t=>t.key===key))tiles.push({x:tx,y:ty,z,key});}};
 // Entire region at a bounded uniform resolution; keep it resident.
 add(base,this.region.lat,this.region.lon,3);this.baseKeys=new Set(tiles.map(t=>t.key));
 if(!this.full){const scale=Math.min(1,radius/Math.max(1,Math.hypot(x,y)));const g=toGeo(this.region,x*scale,y*scale);const target=Math.max(base,Math.min(15,Math.floor(Math.log2(4007501.6686*Math.cos(g.lat*Math.PI/180)/Math.max(100,distance*.7)))));for(let z=Math.max(base+1,target-3);z<=target;z++)add(z,g.lat,g.lon,1);if(target>base){const a=toGeo(this.region,aheadX,aheadY);add(target,a.lat,a.lon,1);}}
 this.desiredKeys=new Set(tiles.map(t=>t.key));this.wanted=new Set(this.desiredKeys);
 // Retain old detail until replacements arrive, within a bounded memory budget.
 for(const key of this.entries.keys())if(this.wanted.size<120)this.wanted.add(key);
 for(const [key,e] of this.entries)if(!this.wanted.has(key)){this.dispose(e);this.entries.delete(key)}
 for(const [key,p] of this.pending)if(!this.desiredKeys.has(key)){p.abort();this.pending.delete(key)}
 this.queue=tiles.filter(t=>!this.entries.has(t.key)&&!this.pending.has(t.key)&&(this.failed.get(t.key)??0)<now);
 if(!this.queue.length&&!this.pending.size){for(const [key,e] of this.entries)if(!this.desiredKeys.has(key)){this.dispose(e);this.entries.delete(key)}}
  this.pump();
 }
 private updateBlend(now:number){for(const entry of this.entries.values()){const t=entry.tile;const uniforms=entry.blend;let parent:Entry|undefined,scale=1;for(let z=t.z-1;z>=2;z--){const factor=2**(t.z-z);const e=this.entries.get(tileKey(Math.floor(t.x/factor),Math.floor(t.y/factor),z));if(e&&(e.mesh.material as THREE.MeshStandardMaterial).map){parent=e;scale=factor;break;}}const own=(entry.mesh.material as THREE.MeshStandardMaterial).map;uniforms.parent.value=parent?(parent.mesh.material as THREE.MeshStandardMaterial).map:own;uniforms.scale.value=1/scale;uniforms.offset.value.set((t.x%scale)/scale,1-((t.y%scale)+1)/scale);uniforms.mix.value=parent&&own?Math.min(1,Math.max(0,(now-entry.loadedAt)/650)):1;}}
 private pump(){while(this.pending.size<6&&this.queue.length){const t=this.queue.shift()!;if(!this.wanted.has(t.key)||this.pending.has(t.key)||this.entries.has(t.key))continue;const controller=new AbortController(),gen=this.generation;this.pending.set(t.key,controller);void this.load(t,controller.signal).then(e=>{if(gen!==this.generation||!this.wanted.has(t.key)||controller.signal.aborted){this.dispose(e);return}this.entries.set(t.key,e);this.failed.delete(t.key);this.group.add(e.mesh)}).catch(()=>{if(gen===this.generation&&!controller.signal.aborted)this.failed.set(t.key,performance.now()+30000)}).finally(()=>{if(this.pending.get(t.key)===controller)this.pending.delete(t.key);if(gen===this.generation)this.pump()})}}
 private async load(t:Tile,signal:AbortSignal):Promise<Entry>{const c=document.createElement('canvas');c.width=c.height=256;const ctx=c.getContext('2d')!;if(!this.flat){const response=await fetch('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+t.key+'.png',{signal});if(!response.ok)throw Error('Terrain unavailable');const bitmap=await createImageBitmap(await response.blob());ctx.drawImage(bitmap,0,0,256,256);bitmap.close();}const pixels=ctx.getImageData(0,0,c.width,c.height).data;
 const pos:number[]=[],colors:number[]=[],indices:number[]=[],uv:number[]=[];const heights=new Float32Array((N+1)**2);
 for(let j=0;j<=N;j++)for(let i=0;i<=N;i++){const u=i/N,v=j/N,px=Math.min(c.width-1,Math.floor(u*c.width)),py=Math.min(c.height-1,Math.floor(v*c.height)),k=(py*c.width+px)*4;const raw=decodeHeight(pixels[k],pixels[k+1],pixels[k+2]);const h=this.flat||raw<=-32767?0:Math.max(0,raw);heights[j*(N+1)+i]=h;const geo=tileGeo(t.x+u,t.y+v,t.z),p=fromGeo(this.region,geo.lat,geo.lon);pos.push(p.x,h/10,p.y);uv.push(u,1-v);const color=new THREE.Color(h<1?0x254b65:h<150?0x52754b:h<700?0x76845a:h<2000?0x9b896b:0xb9b6ac);colors.push(color.r,color.g,color.b)}
 for(let j=0;j<N;j++)for(let i=0;i<N;i++){const a=j*(N+1)+i,b=a+1,c=a+N+1,d=c+1;indices.push(a,c,b,b,c,d)}
 const geom=new THREE.BufferGeometry();geom.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geom.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geom.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geom.setIndex(indices);geom.computeVertexNormals();const mat=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:1,polygonOffset:true,polygonOffsetFactor:-t.z,polygonOffsetUnits:-t.z});const blend={parent:{value:null as THREE.Texture|null},offset:{value:new THREE.Vector2()},scale:{value:1},mix:{value:1}};mat.onBeforeCompile=shader=>{shader.uniforms.parentMap=blend.parent;shader.uniforms.parentOffset=blend.offset;shader.uniforms.parentScale=blend.scale;shader.uniforms.detailMix=blend.mix;shader.fragmentShader='uniform sampler2D parentMap; uniform vec2 parentOffset; uniform float parentScale; uniform float detailMix;\n'+shader.fragmentShader;shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>', '#ifdef USE_MAP\n vec4 fine=texture2D(map,vMapUv); vec4 coarse=texture2D(parentMap,parentOffset+vMapUv*parentScale); float edge=min(min(vMapUv.x,1.0-vMapUv.x),min(vMapUv.y,1.0-vMapUv.y)); float weight=parentScale<0.999 ? smoothstep(0.0,0.12,edge)*detailMix : 1.0; diffuseColor *= mix(coarse,fine,weight);\n#endif');};const mesh=new THREE.Mesh(geom,mat);mesh.renderOrder=t.z;try{const image=await loadMapImage(t.z,t.x,t.y,this.style,true);if(!signal.aborted){const texture=new THREE.Texture(image);texture.colorSpace=THREE.SRGBColorSpace;texture.needsUpdate=true;mat.map=texture;mat.vertexColors=false;mat.needsUpdate=true;}}catch{/* elevation colors remain available */}blend.parent.value=mat.map;return{mesh,heights,tile:t,loadedAt:performance.now(),blend}}
}
