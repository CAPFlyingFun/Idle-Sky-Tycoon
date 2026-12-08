import assert from 'node:assert/strict';
import {Sim,W,H,CRUISE_ALT,MIN_ALT,MAX_ALT,VERTICAL_SEPARATION,migratePlanes} from '../src/simulation.ts';
assert.equal(W,2000);assert.equal(H,2000);assert.ok(Math.abs(CRUISE_ALT-609.6)<1e-9);assert.ok(Math.abs(VERTICAL_SEPARATION-30.48)<1e-9);
const s=new Sim();assert.ok(s.add());assert.ok(s.add());const a=s.planes[0],b=s.planes[1],before=JSON.stringify(b),vision=a.vision,cruise=a.cruise,seats=a.seats;
assert.ok(s.upgrade(a.id,2));assert.equal(a.vision,vision+25);assert.equal(a.cruise,cruise);assert.equal(a.seats,seats);assert.equal(JSON.stringify(b),before);assert.deepEqual(a.upgradeLevels,[1,1,2]);
assert.ok(s.upgrade(a.id,0));assert.deepEqual(a.upgradeLevels,[2,1,2]);assert.equal(JSON.stringify(b),before);
const legacy={...a,x:600,y:400,z:1,goalZ:.5,homeZ:1.5,upgradeLevels:undefined};const [p]=migratePlanes([legacy],1);assert.equal(p.x,1000);assert.equal(p.y,1000);assert.equal(p.z,CRUISE_ALT);assert.equal(p.goalZ,MIN_ALT);assert.equal(p.homeZ,MAX_ALT);assert.deepEqual(migratePlanes([p],2),[p]);
a.homeZ=a.goalZ=MIN_ALT;a.hold=180;
for(let i=0;i<400;i++){s.step();for(const q of s.planes){assert.ok(Number.isFinite(q.z));assert.ok(q.z>=MIN_ALT-1e-8&&q.z<=MAX_ALT+1e-8);assert.ok(q.x>=0&&q.x<W&&q.y>=0&&q.y<H);}for(const w of s.wakes)assert.ok(w.z>=0);}
console.log('World coordinates, upgrade isolation, migration and flight bounds passed');

import {toGeo,fromGeo,regionWidth,normalizeRegion} from '../src/geography.ts';
const region={lat:30.42,lon:-87.21,radiusMi:200};assert.ok(Math.abs(regionWidth(region)-64373.76)<1e-8);for(const [x,y] of [[0,0],[10000,10000],[-20000,5000],[0,-32000]]){const g=toGeo(region,x,y),p=fromGeo(region,g.lat,g.lon);assert.ok(Math.abs(p.x-x)<1e-6&&Math.abs(p.y-y)<1e-6);}assert.equal(normalizeRegion({...region,radiusMi:300}).radiusMi,200);console.log('Geographic projection round trips passed');

const economy=new Sim();assert.ok(economy.add());const startingCash=economy.cash,rate=economy.income();for(let i=0;i<60;i++)economy.step();assert.ok(Math.abs(economy.cash-startingCash-rate/60)<1e-8);for(let i=60;i<3600;i++)economy.step();assert.ok(Math.abs(economy.cash-startingCash-rate)<1e-7);console.log('Fractional earnings: per-second and per-minute totals passed');

const circular=new Sim(1000);assert.ok(circular.add());const edge=circular.planes[0];edge.x=1900;edge.y=1000;edge.heading=edge.target=0;for(let i=0;i<3000;i++){const previousX=edge.x,previousY=edge.y;circular.step();assert.ok(Math.hypot(edge.x-1000,edge.y-1000)<=1000);assert.ok(Math.hypot(edge.x-previousX,edge.y-previousY)<5);}circular.resizeRadius(32000);assert.ok(Math.hypot(edge.x-32000,edge.y-32000)<32000);assert.equal(circular.width,64000);assert.ok(Math.abs(migratePlanes(circular.planes,3,64000)[0].x-edge.x)<1e-8);console.log('Circular boundary, no wrap, and regional save coordinates passed');

import {offlineIncome,AwayClock} from '../src/offline.ts';
assert.ok(Math.abs(offlineIncome(23.76,0,3600000).earned-712.8)<1e-8);assert.equal(offlineIncome(24,0,36000000).earned,5760);assert.equal(offlineIncome(24,1000,0).earned,0);const clock=new AwayClock();clock.hide(1000);clock.hide(2000);assert.equal(clock.resume(61000,24)?.earned,12);assert.equal(clock.resume(62000,24),null);console.log('Offline income cap and duplicate resume protection passed');

import {mapTileURL,mapStyle,STYLES} from '../src/basemaps.ts';
assert.equal(mapTileURL(8,61,105),'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/8/105/61');assert.ok(mapTileURL(8,61,105,'auto',true).includes('/World_Imagery/'));assert.equal(mapStyle('carto'),'auto');for(const style of STYLES)assert.ok(!mapTileURL(8,61,105,style).includes('cartocdn'));console.log('Basemap selection and ArcGIS tile order passed');

import {placeLabel,overlaps,type LabelRect} from '../src/label-layout.ts';
const occupied:LabelRect[]=[];for(let i=0;i<10;i++){const r=placeLabel(160,90,110,24,320,180,occupied);if(r){assert.ok(r.x>=0&&r.y>=0&&r.x+r.w<=320&&r.y+r.h<=180);assert.ok(!occupied.some(o=>overlaps(o,r)));occupied.push(r);}}assert.ok(occupied.length>1&&occupied.length<10);assert.ok(placeLabel(0,0,110,24,320,180,[],true));assert.equal(placeLabel(0,0,110,24,80,20,[]),null);console.log('Aircraft label layout passed');

import {RollingFPS,AdaptiveQuality,qualityValue} from '../src/adaptive-quality.ts';
const tally=new RollingFPS();let reading=tally.sample(0);for(let i=1;i<=300;i++)reading=tally.sample(i*5000/300);assert.equal(reading.ready,true);assert.ok(Math.abs(reading.fps-60)<1e-9);tally.reset();assert.equal(tally.sample(80000).ready,false);
const adaptive=new AdaptiveQuality();for(let t=0;t<=5000;t+=250)adaptive.update(t,60,60,false,true,8,true);assert.equal(adaptive.quality,2);adaptive.update(5250,45,9,false,true,8,true);assert.equal(adaptive.emergency,true);assert.equal(adaptive.quality,1);for(let t=5500;t<=10750;t+=250)adaptive.update(t,20,20,false,true,8,true);assert.equal(adaptive.emergency,false);assert.equal(adaptive.quality,1);assert.equal(qualityValue(99),8);assert.equal(offlineIncome(66.2,0,3000,true).earned,0);assert.ok(Math.abs(offlineIncome(66.2,0,3000).earned-1.655)<1e-9);console.log('Rolling FPS, emergency recovery and update reload earnings passed');

import {regionRoots,rootZoom,fullZoom,selectSplits,uniformSplits,desiredTiles,drawnTiles,tileKey,parseKey,isAncestor,terrainProfile,MAX_ZOOM} from '../src/terrain-lod.ts';
{
const pensacola={lat:30.4213,lon:-87.2169,radiusMi:200},roots=regionRoots(pensacola);
assert.ok(roots.length>=4&&roots.length<=40);assert.ok(roots.every(t=>t.z===rootZoom(pensacola)));
// Distance LOD: deepest detail lands under the camera, within budget.
const error=(t:{x:number;y:number;z:number})=>2**(t.z-8)*(t.z<15?4:0.5);
const split=selectSplits(roots,error,120,MAX_ZOOM),want=desiredTiles(roots,split);
const leaves=want.filter(t=>!split.has(tileKey(t)));assert.ok(leaves.length<=120);
// Drawn tiles never overlap and never leave holes, whatever subset has loaded.
for(const fraction of [0,0.3,0.7,1]){
  const loaded=new Set(want.filter((t,i)=>t.z===roots[0].z||((i*7919)%100)/100<fraction).map(tileKey));
  const drawn=drawnTiles(roots,split,k=>loaded.has(k)).map(parseKey);
  for(let i=0;i<drawn.length;i++)for(let j=0;j<drawn.length;j++)if(i!==j)assert.ok(!isAncestor(drawn[i],drawn[j])&&tileKey(drawn[i])!==tileKey(drawn[j]),'overlapping terrain tiles');
  // Area check: drawn tiles exactly tile the roots (sum of 4^-depth equals root count).
  const area=drawn.reduce((s,t)=>s+4**-(t.z-roots[0].z),0);assert.ok(Math.abs(area-roots.length)<1e-9,'hole in terrain');
}
// Full region: uniform detail rises with quality and the loading total is fixed for a view.
const zs=[1,2,3,4,5,6,7,8].map(q=>fullZoom(pensacola,terrainProfile(q).fullBudget));
for(let i=1;i<zs.length;i++)assert.ok(zs[i]>=zs[i-1]);assert.ok(zs[7]>=10,'Full Q8 should reach z10+ for a 200 mi region, got '+zs[7]);
const fullA=desiredTiles(roots,uniformSplits(pensacola,roots,zs[7])).length,fullB=desiredTiles(roots,uniformSplits(pensacola,roots,zs[7])).length;assert.equal(fullA,fullB);
const small={lat:30.4213,lon:-87.2169,radiusMi:10};assert.ok(fullZoom(small,terrainProfile(8).fullBudget)>=14,'small regions get sharp Full detail');
// Every quality level changes something visible.
for(let q=2;q<=8;q++){const a=terrainProfile(q-1),b=terrainProfile(q);assert.ok(b.texelRatio<a.texelRatio&&b.lodBudget>a.lodBudget&&b.fullBudget>a.fullBudget);}
console.log('Terrain LOD: no overlaps, no holes, Full detail scales with quality (Q1–Q8 Full zooms: '+zs.join(',')+')');
}

import {groundStyle,usesImagery,GROUND_STYLES,GROUND_LABELS} from '../src/ground-style.ts';
assert.deepEqual([...GROUND_STYLES],['satellite','detail','textures','colours']);assert.equal(groundStyle(undefined),'satellite');assert.equal(groundStyle('bogus'),'satellite');assert.equal(groundStyle('colours'),'colours');
assert.ok(usesImagery('satellite')&&usesImagery('detail')&&!usesImagery('textures')&&!usesImagery('colours'),'painted styles must not download satellite photos');for(const s of GROUND_STYLES)assert.ok(GROUND_LABELS[s]);
console.log('Ground styles: saved setting fallback and photo-free painted styles passed');
