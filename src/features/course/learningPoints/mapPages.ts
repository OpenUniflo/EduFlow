import type {ClassMapPoint} from "./classMap";

type MapPage={viewer?:string;version?:string;points:ClassMapPoint[];learningPoints?:boolean;next?:number};
export async function readMapPages(actor:string,load:(offset:number)=>Promise<MapPage>,live:()=>boolean) {
  const points:ClassMapPoint[]=[];
  let offset=0;
  let version:string|undefined;
  while(live()) {
    const page=await load(offset);
    if(!offset) version=page.version;
    if(!live() || (page.learningPoints && (!version || page.version!==version || page.viewer!==actor)) || (page.viewer!==undefined && page.viewer!==actor) ||
      ((offset || page.next!==undefined) && (!page.learningPoints || page.viewer!==actor)))
      throw Error("学习账号或地图权限已变化，请重新打开地图。");
    points.push(...page.points);
    if(page.next===undefined) {
      const changed=new Set(points.filter(p=>p.draft).map(p=>JSON.stringify([p.courseId,p.id])));
      return {learningPoints:page.learningPoints,points:points.filter(p=>p.draft || !p.authored || !changed.has(JSON.stringify([p.courseId,p.id])))};
    }
    if(!Number.isSafeInteger(page.next) || page.next<=offset || !page.points.length)
      throw Error("地图数据未完整载入，请重试。");
    offset=page.next;
  }
  throw Error("已停止加载地图。");
}
