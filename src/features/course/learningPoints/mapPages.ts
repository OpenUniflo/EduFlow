import type {ClassMapPoint} from "./classMap";

type MapPage={viewer?:string;points:ClassMapPoint[];learningPoints?:boolean;next?:number};
export async function readMapPages(actor:string,load:(offset:number)=>Promise<MapPage>,live:()=>boolean) {
  const points:ClassMapPoint[]=[];
  let offset=0;
  while(live()) {
    const page=await load(offset);
    if(!live() || (page.viewer!==undefined && page.viewer!==actor) ||
      ((offset || page.next!==undefined) && (!page.learningPoints || page.viewer!==actor)))
      throw Error("学习账号或地图权限已变化，请重新打开地图。");
    points.push(...page.points);
    if(page.next===undefined) {
      const changed=new Set(points.filter(p=>p.draft).map(p=>p.id));
      return {learningPoints:page.learningPoints,points:points.filter(p=>p.draft || !p.authored || !changed.has(p.id))};
    }
    if(!Number.isSafeInteger(page.next) || page.next<=offset || !page.points.length)
      throw Error("地图数据未完整载入，请重试。");
    offset=page.next;
  }
  throw Error("已停止加载地图。");
}
