export const STYLES=['auto','dark','terrain','satellite','streets'] as const;
export type MapStyle=typeof STYLES[number];
const root='https://services.arcgisonline.com/ArcGIS/rest/services/';
const services={dark:'Canvas/World_Dark_Gray_Base',terrain:'Elevation/World_Hillshade',satellite:'World_Imagery',streets:'World_Street_Map'} as const;
export const MAP_CREDIT='Esri, HERE, Garmin, USGS, NOAA, Maxar, Earthstar Geographics, NGA, © OpenStreetMap contributors';
export function mapStyle(value:unknown):MapStyle{return STYLES.includes(value as MapStyle)?value as MapStyle:'auto'}
export function mapTileURL(z:number,x:number,y:number,style:MapStyle='auto',terrain=false){const resolved=style==='auto'?(terrain?'satellite':'streets'):style;return root+services[resolved]+'/MapServer/tile/'+z+'/'+y+'/'+x;}
export function tileXY(lat:number,lon:number,z:number){const n=2**z,p=Math.max(-85.05112878,Math.min(85.05112878,lat))*Math.PI/180;return{x:(lon+180)/360*n,y:(1-Math.asinh(Math.tan(p))/Math.PI)*n/2}}
export function tileGeo(x:number,y:number,z:number){const n=2**z;return{lon:x/n*360-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI}}
