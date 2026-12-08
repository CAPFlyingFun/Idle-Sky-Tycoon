// Shared flight simulation. All positions use compressed metres (1 world unit = 10 real metres). z is altitude MSL; x/y are horizontal east/south.
export const W=2000,H=2000,TAU=Math.PI*2;
export const FEET_TO_WORLD=.03048, CRUISE_ALT=20000*FEET_TO_WORLD, MIN_ALT=10000*FEET_TO_WORLD, MAX_ALT=30000*FEET_TO_WORLD;
export const VERTICAL_SEPARATION=1000*FEET_TO_WORLD, CLIMB_STEP=.004*CRUISE_ALT;
export const clamp=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
export const angle=(a:number,b:number)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
export const wrap=(x:number,w:number)=>((x%w)+w)%w;
export const delta=(a:number,b:number,w:number)=>wrap(a-b+w/2,w)-w/2;
export const types=[{name:'Light Prop',cost:350,seats:4,speed:.75,wake:.4},{name:'Twin Turboprop',cost:1200,seats:12,speed:1,wake:.65},{name:'Regional',cost:5000,seats:72,speed:1.3,wake:.8},{name:'Jet',cost:18000,seats:180,speed:1.6,wake:1},{name:'Jumbo',cost:65000,seats:400,speed:1.9,wake:1.4}];
export interface Plane {id:number;kind:number;x:number;y:number;z:number;heading:number;target:number;bank:number;speed:number;cruise:number;vision:number;seats:number;level:number;upgradeLevels?:number[];goalZ:number;homeZ:number;state:string;hold:number;driftX:number;driftY:number;exposure:number}
export interface Wake{x:number;y:number;z:number;heading:number;age:number;power:number;owner:number;side:number}
export class Sim{
 public radius:number;
 constructor(radius=0){this.radius=radius;}
 get width(){return this.radius?this.radius*2:W}
 get height(){return this.radius?this.radius*2:H}
 private diff(a:number,b:number,w:number){return this.radius?a-b:delta(a,b,w)}
 private coord(a:number,w:number){return this.radius?a:wrap(a,w)}
 resizeRadius(radius:number){const oldW=this.width,oldH=this.height;this.radius=radius;for(const p of this.planes){p.x=(p.x-oldW/2)*this.width/oldW+this.width/2;p.y=(p.y-oldH/2)*this.height/oldH+this.height/2;this.contain(p);}this.wakes=[];}
 private contain(p:Plane){if(!this.radius)return;const x=p.x-this.radius,y=p.y-this.radius,d=Math.hypot(x,y),limit=this.radius*.999;if(d>limit){p.x=this.radius+x/d*limit;p.y=this.radius+y/d*limit;p.target=Math.atan2(-y,-x);}}
 planes:Plane[]=[];wakes:Wake[]=[];tick=0;cash=1000;nextId=1;violations=0;holds=0;
 add(kind=0){const t=types[kind];if(!t||this.planes.length>=48)return false;
 for(let k=0;k<150;k++){const x=Math.random()*this.width,y=Math.random()*this.height;if(this.radius&&Math.hypot(x-this.radius,y-this.radius)>this.radius*.85)continue;if(this.planes.some(p=>Math.hypot(this.diff(x,p.x,this.width),this.diff(y,p.y,this.height))<85))continue;
 const h=Math.random()*TAU;this.planes.push({id:this.nextId++,kind,x,y,z:CRUISE_ALT,heading:h,target:h,bank:0,speed:t.speed,cruise:t.speed,vision:200+Math.random()*200,seats:t.seats,level:1,upgradeLevels:[1,1,1],goalZ:CRUISE_ALT,homeZ:CRUISE_ALT,state:'CRUISE',hold:0,driftX:0,driftY:0,exposure:0});return true;}return false;}
 upgrade(id:number,kind:number){const p=this.planes.find(q=>q.id===id);if(!p||!Number.isInteger(kind)||kind<0||kind>2)return false;
 const levels=p.upgradeLevels??[1,1,1];const cost=100*levels[kind];if(this.cash<cost)return false;
 this.cash-=cost;p.upgradeLevels=[...levels];p.upgradeLevels[kind]++;p.level++;if(kind===0)p.cruise+=.08;else if(kind===1)p.seats+=Math.max(1,Math.ceil(p.seats*.1));else p.vision+=25;return true;}
 income(){return this.planes.reduce((s,p)=>s+p.seats*p.cruise*4,0)}
 step(){this.tick++;const ps=this.planes;const old=ps.map(p=>({...p}));const threats=new Map<number,Plane>();const yielding=new Set<number>();
 // Shared snapshot: choose one responsible aircraft per predicted conflict.
 for(let i=0;i<old.length;i++)for(let j=i+1;j<old.length;j++){const a=old[i],b=old[j];const dx=this.diff(b.x,a.x,this.width),dy=this.diff(b.y,a.y,this.height);
 if(Math.hypot(dx,dy)>Math.max(a.vision,b.vision))continue;
 const vx=Math.cos(b.heading)*b.speed-Math.cos(a.heading)*a.speed,vy=Math.sin(b.heading)*b.speed-Math.sin(a.heading)*a.speed;
 const t=clamp(-(dx*vx+dy*vy)/Math.max(.0001,vx*vx+vy*vy),0,180);
 const az=a.z+clamp(a.goalZ-a.z,-CLIMB_STEP*t,CLIMB_STEP*t),bz=b.z+clamp(b.goalZ-b.z,-CLIMB_STEP*t,CLIMB_STEP*t);
 if(Math.hypot(dx+vx*t,dy+vy*t)>65||Math.abs(az-bz)>VERTICAL_SEPARATION*1.2)continue;
 const fast=a.cruise>b.cruise||a.cruise===b.cruise&&a.id<b.id?a:b, slow=fast===a?b:a; threats.set(fast.id,slow);yielding.add(slow.id);}
 for(const p of ps){const a=old.find(q=>q.id===p.id)!;const b=threats.get(p.id);p.hold=Math.max(0,p.hold-1);
 if(b){p.state='EVADING';if(!p.hold){let best=-Infinity,bh=p.heading,bz=p.z;
 for(const dz of [0,VERTICAL_SEPARATION*2,-VERTICAL_SEPARATION*2])for(const off of [0,30,-30,60,-60,90,-90,120,-120,150,-150,180]){
 const h=p.heading+off*Math.PI/180,z=clamp(p.z+dz,MIN_ALT,MAX_ALT);let score=-Math.abs(off)*.3-Math.abs(z-p.z)/CRUISE_ALT*28,min=300,px=p.x,py=p.y,ph=p.heading,pz=p.z,bank=p.bank;
 for(let t=5;t<=150;t+=5){for(let s=0;s<5;s++){const cap=.014/Math.max(.5,p.cruise);const want=clamp(angle(h,ph)*.05,-cap,cap);bank+=clamp(want-bank,-cap/24,cap/24);ph+=bank;px+=Math.cos(ph)*p.cruise;py+=Math.sin(ph)*p.cruise;pz+=clamp(z-pz,-CLIMB_STEP,CLIMB_STEP);}
 for(const q of old){if(q.id===p.id)continue;const qz=q.z+clamp(q.goalZ-q.z,-CLIMB_STEP*t,CLIMB_STEP*t);if(Math.abs(pz-qz)>VERTICAL_SEPARATION)continue;const d=Math.hypot(this.diff(px,q.x+Math.cos(q.heading)*q.speed*t,this.width),this.diff(py,q.y+Math.sin(q.heading)*q.speed*t,this.height));min=Math.min(min,d);}
 }score+=Math.min(120,min);if(min<58)score-=300+(58-min)*5;if(score>best){best=score;bh=h;bz=z;}}
 p.target=bh;p.goalZ=bz;p.hold=45;}}
 else {p.state=yielding.has(p.id)?'YIELDING':'CRUISE';if(!p.hold&&!yielding.has(p.id))p.goalZ=p.homeZ;}
 let wx=0,wy=0;for(const w of this.wakes){if(w.owner===p.id)continue;const d=Math.hypot(this.diff(p.x,w.x,this.width),this.diff(p.y,w.y,this.height));if(d>24||Math.abs(p.z-w.z)>VERTICAL_SEPARATION)continue;const f=w.power*(1-w.age/300)*(1-d/24)*(1-Math.abs(p.z-w.z)/VERTICAL_SEPARATION)*.13;wx-=Math.cos(w.heading)*f;wy-=Math.sin(w.heading)*f;}
 p.driftX+=(clamp(wx,-.45,.45)-p.driftX)*.12;p.driftY+=(clamp(wy,-.45,.45)-p.driftY)*.12;p.exposure=Math.min(1,Math.hypot(wx,wy));
 if(this.radius){const dx=p.x-this.radius,dy=p.y-this.radius,d=Math.hypot(dx,dy),outward=Math.cos(p.heading)*dx+Math.sin(p.heading)*dy;const margin=Math.min(this.radius*.45,Math.max(300,p.cruise*p.cruise/.014*2+100));if(d>this.radius-margin&&outward>0){p.target=Math.atan2(-dy,-dx);if(p.state==='CRUISE')p.state='BOUNDARY TURN';}}
 const cap=.014/Math.max(.5,p.cruise),want=clamp(angle(p.target,p.heading)*.05,-cap,cap);p.bank+=clamp(want-p.bank,-cap/24,cap/24);p.heading+=p.bank;p.z+=clamp(p.goalZ-p.z,-CLIMB_STEP,CLIMB_STEP);p.speed+=(p.cruise-p.speed)*.025;
 p.x=this.coord(a.x+Math.cos(p.heading)*p.speed+p.driftX,this.width);p.y=this.coord(a.y+Math.sin(p.heading)*p.speed+p.driftY,this.height);this.contain(p);}
 // Validate proposed positions together, including wrapping and altitude.
 for(let k=0;k<3;k++)for(let i=0;i<ps.length;i++)for(let j=i+1;j<ps.length;j++){const a=ps[i],b=ps[j];if(Math.abs(a.z-b.z)<VERTICAL_SEPARATION&&Math.hypot(this.diff(a.x,b.x,this.width),this.diff(a.y,b.y,this.height))<50){for(const p of [a,b]){const o=old.find(q=>q.id===p.id)!;p.x=o.x;p.y=o.y;p.z=o.z;p.state='HOLD';p.speed*=.95;p.goalZ=clamp(p.z+(p===a?1:-1)*VERTICAL_SEPARATION*2,MIN_ALT,MAX_ALT);}this.holds++;}}
 for(const w of this.wakes){w.age++;w.z=Math.max(0,w.z-.00035*CRUISE_ALT);const spread=.018;w.x=this.coord(w.x+Math.cos(w.heading+Math.PI/2)*w.side*spread,this.width);w.y=this.coord(w.y+Math.sin(w.heading+Math.PI/2)*w.side*spread,this.height);}
 this.wakes=this.wakes.filter(w=>w.age<300&&(!this.radius||Math.hypot(w.x-this.radius,w.y-this.radius)<=this.radius));
 if(this.tick%6===0)for(const p of ps)for(const side of [-1,1])this.wakes.push({x:this.coord(p.x+Math.cos(p.heading+Math.PI/2)*side*12,this.width),y:this.coord(p.y+Math.sin(p.heading+Math.PI/2)*side*12,this.height),z:p.z,heading:p.heading,age:0,power:types[p.kind].wake,owner:p.id,side});
 this.cash+=this.income()/3600;
 }
}

// Legacy v0.2.0 stored normalized altitude and a 1200x800 arena.
export function migratePlanes(planes:Plane[],version:number,storedWidth=W):Plane[]{return planes.map(p=>({...p,x:version<2?wrap(p.x/1200*W,W):wrap(p.x,storedWidth),y:version<2?wrap(p.y/800*H,H):wrap(p.y,storedWidth),z:clamp(version<2?p.z*CRUISE_ALT:p.z,MIN_ALT,MAX_ALT),goalZ:clamp(version<2?p.goalZ*CRUISE_ALT:p.goalZ,MIN_ALT,MAX_ALT),homeZ:clamp(version<2?p.homeZ*CRUISE_ALT:p.homeZ,MIN_ALT,MAX_ALT),upgradeLevels:p.upgradeLevels?[...p.upgradeLevels]:[1,1,1]}));}
