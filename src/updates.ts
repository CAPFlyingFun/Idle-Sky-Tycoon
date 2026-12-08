export function setupUpdates(save:()=>void,render:(status:string,ready:boolean)=>void){
 let reg:ServiceWorkerRegistration|undefined,checking=false,applying=false,last=0,status='Checking for updates…';
 const report=(message:string)=>{status=message;render(status,!!reg?.waiting&&!!navigator.serviceWorker.controller)};
 const check=async(manual=false)=>{if(!reg||checking)return;if(!manual&&Date.now()-last<60000)return;checking=true;last=Date.now();report('Checking for updates…');try{await reg.update();report(reg.waiting?'Update available':reg.installing?'Downloading update…':'Up to date');}catch{report('Update check unavailable. Try again online.');}finally{checking=false;}};
 const apply=()=>{if(!reg?.waiting||applying)return;save();applying=true;report('Installing update…');reg.waiting.postMessage({type:'SKIP_WAITING'});};
 if(!import.meta.env.PROD||!('serviceWorker' in navigator)){report('Updates unavailable in this environment');return {check,apply};}
 navigator.serviceWorker.addEventListener('controllerchange',()=>{if(applying){save();location.reload();}});
 void navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(r=>{reg=r;const watch=(worker:ServiceWorker|null)=>{if(!worker)return;worker.addEventListener('statechange',()=>{if(worker.state==='installed')report(navigator.serviceWorker.controller?'Update available':'Up to date');if(worker.state==='redundant')report('Update download failed. Try again.');});};r.addEventListener('updatefound',()=>watch(r.installing));watch(r.installing);report(r.waiting?'Update available':'Checking for updates…');void check(true);}).catch(()=>report('Update service unavailable'));
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void check();});window.addEventListener('online',()=>void check(true));setInterval(()=>{if(!document.hidden)void check();},300000);
 return {check,apply};
}
