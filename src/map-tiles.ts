import {fromGeo,regionWidth,type Region} from './geography';
import {tileXY,tileGeo} from './terrain';
export const MAP_CREDIT='© OpenStreetMap contributors © CARTO';
export function mapTileURL(z:number,x:number,y:number){return 'https://basemaps.cartocdn.com/dark_all/'+z+'/'+x+'/'+y+'.png';}
type Tile={x:number;y:number;z:number;image:HTMLImageElement};
export class RegionalMap{
 private tiles:Tile[]=[];private generation=0;private key='';private failed=0;private pending=0;
 reset(){this.generation++;this.key='';this.tiles=[];this.failed=0;this.pending=0;}
 get status(){return this.pending?'Map loading…':this.tiles.length?(this.failed?'Partial map coverage':'Map ready'):'Map unavailable';}
 draw(ctx:CanvasRenderingContext2D,region:Region,cx:number,cy:number,k:number){const key=[region.lat,region.lon,region.radiusMi].join(',');if(this.key!==key){this.reset();this.key=key;this.load(region);}
 for(const t of this.tiles){const n=4;for(let j=0;j<n;j++)for(let i=0;i<n;i++){const a=tileGeo(t.x+i/n,t.y+j/n,t.z),b=tileGeo(t.x+(i+1)/n,t.y+(j+1)/n,t.z),p=fromGeo(region,a.lat,a.lon),q=fromGeo(region,b.lat,b.lon);ctx.drawImage(t.image,i*t.image.width/n,j*t.image.height/n,t.image.width/n,t.image.height/n,cx+p.x*k,cy+p.y*k,(q.x-p.x)*k+.5,(q.y-p.y)*k+.5);}}}
 private load(region:Region){const gen=this.generation,z=Math.max(2,Math.min(12,Math.floor(Math.log2(40075016.686*Math.cos(region.lat*Math.PI/180)/(regionWidth(region)*10/3))))),p=tileXY(region.lat,region.lon,z),n=2**z;const queue:{x:number;y:number}[]=[];for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){const x=((Math.floor(p.x)+dx)%n+n)%n,y=Math.floor(p.y)+dy;if(y>=0&&y<n&&!queue.some(t=>t.x===x&&t.y===y))queue.push({x,y});}this.pending=queue.length;const worker=async()=>{while(queue.length&&gen===this.generation){const t=queue.shift()!;try{const image=await loadMapImage(z,t.x,t.y);if(gen===this.generation)this.tiles.push({...t,z,image});}catch{if(gen===this.generation)this.failed++;}finally{if(gen===this.generation)this.pending--;}}};for(let i=0;i<3;i++)void worker();}
}
export function loadMapImage(z:number,x:number,y:number):Promise<HTMLImageElement>{return new Promise((resolve,reject)=>{const img=new Image();img.crossOrigin='anonymous';const timer=setTimeout(()=>{img.onload=null;img.onerror=null;img.src='';reject(Error('Map timeout'));},12000);img.onload=()=>{clearTimeout(timer);resolve(img)};img.onerror=()=>{clearTimeout(timer);reject(Error('Map unavailable'))};img.src=mapTileURL(z,x,y);});}
