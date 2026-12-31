import type {KnowledgeGraph} from "@/features/knowledge/types";
import {microReviewSteps,type MicroLearningPath} from "@/features/learning/micro/microLearning";
import {previewMicroChoices,type IssuedMicroVersion} from "../authoring/previewMicroChoices";
import type {ClassCourseMap} from "./courseMap";
import type {PracticeTask} from "./model";
import type {SimulationScope} from "./courseSimulation";

export type TeachingPlan=SimulationScope & {
  /** Only an isolated preview may list exercises without formal deliveries. */
  independent?: PracticeTask[];
  requirements:ClassCourseMap;tasks:PracticeTask[];paths:MicroLearningPath[];micro:IssuedMicroVersion[];
  revision:number|string;source?:"draft"|"catalog";aliases?:Record<string,string>;
};
export type TeachingEdition=Omit<TeachingPlan,"tasks"> & {
  map:ClassCourseMap;revision:number;graph:KnowledgeGraph;
  tasks:(PracticeTask & {releaseId:string;roundNumber?:number})[];
  versions:number[];classId:string;classes:{id:string;name:string}[];
};

// Match the original location before counting its steps. An empty list of
// frozen activities never means "use whatever the teacher can learn today".
export function simulationActivities(snapshot:ClassCourseMap,paths:MicroLearningPath[],issued?:IssuedMicroVersion[]){
  const byId=new Map(issued?.map(item=>[item.id,item]));
  return [...new Set(snapshot.chapters.flatMap(ch=>ch.nodes.map(n=>n.id)))].flatMap(pointId=>
    previewMicroChoices(paths,pointId,issued).map(({id,path,label})=>{
      const frozen=byId.get(id);
      const steps=path?microReviewSteps(path).map(s=>JSON.stringify([s.unitId,s.stepId])):[];
      return {id,pointId,title:label,sourceCourseId:frozen?.sourceCourseId??path?.courseId,
        required:frozen?.required??path?.required??false,revision:frozen?.revision??path?.revision??1,
        available:steps.length>0,steps};
    }));
}
