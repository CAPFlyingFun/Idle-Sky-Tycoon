export class RollingFPS {
 private frames:number[]=[];private start=-1;
 reset(){this.frames=[];this.start=-1;}
 sample(now:number){if(this.start<0)this.start=now;this.frames.push(now);while(this.frames.length&&this.frames[0]<=now-5000)this.frames.shift();const elapsed=Math.min(5000,now-this.start);return {fps:elapsed>0?(this.frames.length-(elapsed<5000?1:0))*1000/elapsed:0,ready:elapsed>=5000};}
}
export class AdaptiveQuality {
 quality=1;emergency=false;private lowSince=-1;private highSince=-1;private safeSince=-1;private changedAt=-Infinity;private retryAt=-Infinity;
 resetTimers(){this.lowSince=this.highSince=this.safeSince=-1;}
 update(now:number,fps:number,fastFps:number,loading:boolean,auto:boolean,maximum:number,active:boolean){
 if(!active){this.resetTimers();return;}
 if(fastFps<10||fps<10){if(!this.emergency){this.emergency=true;this.quality=1;this.changedAt=now;this.retryAt=now+30000;}this.safeSince=-1;this.lowSince=this.highSince=-1;return;}
 if(this.emergency){if(fps>=15&&fastFps>=15){if(this.safeSince<0)this.safeSince=now;if(now-this.safeSince>=5000){this.emergency=false;this.quality=1;this.changedAt=now;this.resetTimers();}}else this.safeSince=-1;return;}
 if(!auto){this.quality=now<this.retryAt?1:maximum;return;}
 this.quality=Math.min(this.quality,maximum);
 if(fps<25){if(this.lowSince<0)this.lowSince=now;this.highSince=-1;const severe=fps<15;if(now-this.lowSince>=5000&&now-this.changedAt>=5000){this.quality=Math.max(1,this.quality-(severe?2:1));this.changedAt=now;this.retryAt=now+30000;this.lowSince=now;}}
 else{this.lowSince=-1;if(fps>=50&&!loading&&now>=this.retryAt){if(this.highSince<0)this.highSince=now;if(now-this.highSince>=5000&&now-this.changedAt>=5000&&this.quality<maximum){this.quality++;this.changedAt=now;this.highSince=-1;}}else this.highSince=-1;}
 }
}
export const qualityValue=(value:number)=>Number.isFinite(value)?Math.max(1,Math.min(8,Math.round(value))):8;
