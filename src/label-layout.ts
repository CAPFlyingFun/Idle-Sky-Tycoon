export interface LabelRect {x:number;y:number;w:number;h:number}
export function overlaps(a:LabelRect,b:LabelRect,gap=3){return a.x<b.x+b.w+gap&&a.x+a.w+gap>b.x&&a.y<b.y+b.h+gap&&a.y+a.h+gap>b.y;}
export function placeLabel(x:number,y:number,w:number,h:number,width:number,height:number,occupied:LabelRect[],priority=false):LabelRect|null{
 if(width<w||height<h)return null;
 for(const offset of [0,-h-5,h+5,-2*h-10,2*h+10]){
 const rect={x:Math.max(2,Math.min(width-w-2,x-w/2)),y:Math.max(2,Math.min(height-h-2,y-h/2+offset)),w,h};
 if(!occupied.some(o=>overlaps(rect,o)))return rect;
 }return priority?{x:Math.max(2,Math.min(width-w-2,x-w/2)),y:Math.max(2,Math.min(height-h-2,y-h/2)),w,h}:null;
}
