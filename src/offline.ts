export const OFFLINE_CAP=8*60*60;
export function offlineIncome(rate:number,from:number,to:number,updateReload=false){const seconds=Number.isFinite(from)&&Number.isFinite(to)?Math.max(0,Math.min(OFFLINE_CAP,(to-from)/1000)):0;if(updateReload)return{seconds:0,earned:0};return{seconds,earned:Math.max(0,Number.isFinite(rate)?rate:0)*seconds/120};}
export class AwayClock {
 private since:number|null=null;
 hide(now:number){if(this.since===null)this.since=now;}
 resume(now:number,rate:number){if(this.since===null)return null;const from=this.since;this.since=null;return offlineIncome(rate,from,now);}
 get hidden(){return this.since!==null;}
}
