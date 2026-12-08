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
