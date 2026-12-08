import {fromGeo,regionWidth,type Region} from './geography';
import {tileXY,tileGeo,mapTileURL,type MapStyle} from './basemaps';
export {MAP_CREDIT} from './basemaps';
type Tile={x:number;y:number;z:number;image:HTMLImageElement};
export class RegionalMap{
 private tiles:Tile[]=[];private generation=0;private key='';private failed=0;private pending=0;
 reset(){this.generation++;this.key='';this.tiles=[];this.failed=0;this.pending=0;}
 get status(){return this.pending?'Map loading…':this.tiles.length?(this.failed?'Partial map coverage':'Map ready'):'Map unavailable';}
 draw(ctx:CanvasRenderingContext2D,region:Region,cx:number,cy:number,k:number,style:MapStyle='auto'){const key=[region.lat,region.lon,region.radiusMi,style].join(',');if(this.key!==key){this.reset();this.key=key;this.load(region,style);}
 for(const t of this.tiles){const n=4;for(let j=0;j<n;j++)for(let i=0;i<n;i++){const a=tileGeo(t.x+i/n,t.y+j/n,t.z),b=tileGeo(t.x+(i+1)/n,t.y+(j+1)/n,t.z),p=fromGeo(region,a.lat,a.lon),q=fromGeo(region,b.lat,b.lon);ctx.drawImage(t.image,i*t.image.width/n,j*t.image.height/n,t.image.width/n,t.image.height/n,cx+p.x*k,cy+p.y*k,(q.x-p.x)*k+.5,(q.y-p.y)*k+.5);}}}
 private load(region:Region,style:MapStyle){const gen=this.generation,z=Math.max(2,Math.min(12,Math.floor(Math.log2(40075016.686*Math.cos(region.lat*Math.PI/180)/(regionWidth(region)*10/3))))),p=tileXY(region.lat,region.lon,z),n=2**z;const queue:{x:number;y:number}[]=[];for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){const x=((Math.floor(p.x)+dx)%n+n)%n,y=Math.floor(p.y)+dy;if(y>=0&&y<n&&!queue.some(t=>t.x===x&&t.y===y))queue.push({x,y});}this.pending=queue.length;const worker=async()=>{while(queue.length&&gen===this.generation){const t=queue.shift()!;try{const image=await loadMapImage(z,t.x,t.y,style);if(gen===this.generation)this.tiles.push({...t,z,image});}catch{if(gen===this.generation)this.failed++;}finally{if(gen===this.generation)this.pending--;}}};for(let i=0;i<3;i++)void worker();}
}
function requestImage(url:string):Promise<HTMLImageElement>{return new Promise((resolve,reject)=>{const img=new Image();img.crossOrigin='anonymous';const timer=setTimeout(()=>{img.onload=null;img.onerror=null;img.src='';reject(Error('Map timeout'));},12000);img.onload=()=>{clearTimeout(timer);resolve(img)};img.onerror=()=>{clearTimeout(timer);reject(Error('Map unavailable'))};img.src=url;});}

// Do not request unauthenticated CARTO tiles, including as a fallback.
export async function loadMapImage(z:number,x:number,y:number,style:MapStyle='auto',terrain=false):Promise<HTMLImageElement>{try{return await requestImage(mapTileURL(z,x,y,style,terrain));}catch{if(style!=='auto')throw Error('Selected map unavailable');return requestImage(mapTileURL(z,x,y,terrain?'streets':'satellite'));}}
