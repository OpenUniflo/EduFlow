import {
  buildPlaneChapterLayout,
  cachedLayout,
  PLANE_CARD_HEIGHT,
  PLANE_CARD_GAP,
  PLANE_CHAPTER_HEADER,
} from "../graph/elkCourseLayout";
import { composeCoursePlane } from "@/features/archive/model/coursePlaneLayout";
import { buildPlaneDependencyRoutes } from "@/features/archive/model/coursePlaneDependencies";
import type { ClassCourseMap } from "./courseMap";
import {coursePlacements} from "./coursePlacements";

type Structure = {
  chapters: { id: string; ids: string[] }[];
  edges: { id: string; source: string; target: string; relation: string }[];
};
export function classStructure(map: ClassCourseMap) {
  const locations=coursePlacements(map);
  const chapters=map.chapters.map(ch=>({
    id:ch.id,ids:locations.filter(p=>p.chapter===ch).map(p=>p.viewId),
  }));
  return JSON.stringify({
    chapters,
    edges: (map.relations ?? []).map(({ id, source, target }) => ({
      id,
      source,
      target,
      relation: "prerequisite",
    })),
  });
}

// Stretch the same ELK plane to accommodate editing handles and the action
// row on all three classroom surfaces. Model order resolves unconstrained rows.
async function layout({ chapters, edges }: Structure) {
  const locals = await Promise.all(
    chapters.map((chapter) =>
      buildPlaneChapterLayout({
        chapterId: chapter.id,
        nodes: chapter.ids.map((id, lesson) => ({ id, lesson })),
        edges,
        preserveTeachingOrder: true,
      }),
    ),
  );
  const plane = composeCoursePlane(
    new Map(locals.map((local) => [local.chapterId, local])),
    chapters.map(({ id }, order) => ({ id, order, title: "" })),
    "elk-course",
  );
  const pitch = PLANE_CARD_HEIGHT + PLANE_CARD_GAP;
  const frames = plane.chapters.map((ch, i) => {
    const height = frameHeight(locals[i].nodes.length);
    return {
      id: ch.id,
      x: 144 + ((ch.x - plane.chapters[0].x) * 320) / ch.width,
      y: 42 + height / 2,
      width: 248,
      height,
    };
  });
  const points = locals.flatMap((local, i) =>
    local.nodes.map((n) => ({
      id: n.nodeId,
      x: frames[i].x,
      y: rowCenter((n.y - PLANE_CHAPTER_HEADER) / pitch),
    })),
  );
  const dependencies = routeClassEdges({points,frames},edges);
  return { frames, points, dependencies };
}

const rowCenter=(index:number)=>142+index*98;
const frameHeight=(rows:number)=>Math.max(144,122+rows*98);

// Both projections use these frames, even when a chapter has more flags than
// points. Filtering a chain or switching views never changes the row slots.
export function milestonePlane(layout:Awaited<ReturnType<typeof classPlane>>,
  structure:string){
  const {slots,links}=JSON.parse(structure) as {
    slots:[string,string][];links:import("./courseSurface").MilestoneLink[];
  };
  const rows=new Map<string,number>();
  const points=[];
  const columns=new Map(layout.frames.map(frame=>[frame.id,frame.x]));
  for(const [id,chapter] of slots){
    const x=columns.get(chapter);
    if(x===undefined)continue;
    const index=rows.get(chapter)??0;
    rows.set(chapter,index+1);
    points.push({id,x,y:rowCenter(index)});
  }
  const frames=layout.frames.map(frame=>{
    const height=Math.max(frame.height,frameHeight(rows.get(frame.id)??0));
    return {...frame,height,y:frame.y+(height-frame.height)/2};
  });
  const dependencies=routeClassEdges({frames,points},links.map(edge=>({
    ...edge,id:JSON.stringify([edge.source,edge.target]),relation:"progress",
  })));
  return {frames,points,dependencies,rows};
}

export function routeClassEdges({points,frames}:{
  points:{id:string;x:number;y:number}[];
  frames:{x:number;y:number;width:number;height:number}[];
},edges:Structure["edges"]) {
  return buildPlaneDependencyRoutes({
    positions: Object.fromEntries(
      points.map((p) => [p.id, { x: p.x, y: -p.y, z: 0 }]),
    ),
    chapters: frames.map((ch) => ({
      ...ch,
      x: ch.x - ch.width / 2,
      y: ch.height / 2 - ch.y,
    })),
    cardWidth: 184,
    cardHeight: 64,
    edges,
  }).map((edge) => {
    const first=edge.points[0],last=edge.points[edge.points.length-1];
    // Reserve the outer corridor for intentional reverse dependencies.
    if(edge.relation==="prerequisite" && first.x>last.x && edge.points.length>=4){
      const bottom=Math.min(...frames.map(f=>-f.y-f.height/2))-12;
      const a=first.x-24,b=last.x+24;
      edge.points=[first,{...first,x:a},{...first,x:a,y:bottom},{...last,x:b,y:bottom},{...last,x:b},last];
    }
    return {
    ...edge,
    kind: edge.relation==="progress" ? "plain" as const : "knowledge" as const,
    points: edge.points.map((p) => ({ ...p, y: -p.y })),
  };});
}

const planes = new Map<string, ReturnType<typeof layout>>();
export function classPlane(courseId: string, structure: string) {
  const key = courseId + ":" + structure;
  return cachedLayout(planes, key, () => layout(JSON.parse(structure) as Structure), 24);
}
