import { inspectNavigation } from "./navigationDecision.js";
import { courseStatusLabel } from "../../src/shared/learning/courseFrontier.js";
import type { AssistantPracticeTurn } from "./assistantPracticeTurn.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import {selectedDirectoryItem,type DirectoryItem} from "../../src/features/course/classroom/courseDirectory.js";
import { missing } from "./classStudent.js";
import { readAssistantClasswork } from "./assistantClassroom.js";
import { readPlatformPractice } from "./platformOutputs.js";
import { assistantEvaluation } from "./assistantEvaluation.js";
import { fetchNavigationRowsByChunks } from "./rowChunks.js";
import { courseDirectory } from "./courseDirectory.js";

/** Resolve only the exact selections against this turn's reader. Never accept
 * embedded metadata, artefacts or a previous conversation as authority. */
export async function directoryContext(client:SupabaseClient,db:SupabaseClient,actor:string,ids:string[],
  read:()=>Promise<readonly DirectoryItem[]> = ()=>courseDirectory(client,db,actor,true),practice?:AssistantPracticeTurn){
  const selected=ids.filter(value=>value.startsWith("knowledge:")).map(value=>value.slice("knowledge:".length));
  const [directory,points]=await Promise.all([
    selected.length===ids.length ? [] : read(),
    fetchNavigationRowsByChunks(selected,batch=>client.from("knowledge_nodes").select("id,title")
      .eq("status","active").in("id",batch).order("id"),"Selected assistant points"),
  ]);
  return Promise.all(ids.map(async id=>{
    if(id.startsWith("knowledge:")){
      const point=points.find(row=>"knowledge:"+row.id===id);
      return point ? {kind:"knowledge",nodeId:point.id,title:point.title} : {unavailable:true};
    }
    const item=selectedDirectoryItem(directory,id);
    if(!item)return {unavailable:true};
    try{
      const selected=await selectedContext(client,db,actor,item,directory);
      if(item.assignmentId && !item.classEntryId && !item.attemptId)practice?.observe(item.courseId,item.revision);
      return selected;
    }
    catch{return {unavailable:true};}
  }));
}

async function selectedContext(client:SupabaseClient,db:SupabaseClient,actor:string,item:DirectoryItem,directory:readonly DirectoryItem[]) {
  const {classEntryId,courseId,assignmentId,attemptId,course,revision,path,title,chapter,chapterId,lesson,lessonId,positionId,pointId}=item;
  const source={course,revision,path,title,chapter,chapterId,lesson,lessonId,positionId,pointId};
  if(classEntryId)return {...source,...await readAssistantClasswork(db,actor,{classEntryId,
    classDeliveryId:item.classDeliveryId,classChapterId:chapterId,classLessonId:lessonId,classPositionId:positionId,
    classPointId:item.classPointId,classReceiptId:item.classReceiptId})};
  if(item.kind==="course"){
    // Inspect the learner's own edition. Never create a navigation decision
    // or pick a point based on a matching label or a truncated search page.
    const plan=await inspectNavigation(client,actor,courseId);
    if(!("courseRevision" in plan) || plan.courseRevision!==revision)throw missing();
    const status=plan.courseStatus;
    if(!status)return {...source,courseId};
    const action=plan.nextAction;
    const rows=directory.filter(row=>!row.classEntryId && !row.attemptId && row.courseId===courseId && row.revision===revision);
    const candidates=action.resourceKind==="assignment" && action.resourceId ?
      rows.filter(row=>row.assignmentId===action.resourceId) :
      action.nodeId ? rows.filter(row=>row.pointId===action.nodeId) : [];
    const nextStudy=status.state==="open" && candidates.length ? {
      title:candidates[0].title, reason:action.reason,
      ...(candidates.length===1 ? {path:candidates[0].path} :
        {chooseChapter:candidates.map(({chapter,lesson})=>({chapter,lesson}))}),
    }:undefined;
    return {...source,courseId,courseStatus:courseStatusLabel(status),
      requiredPoints:status.requiredCount,learned:status.completedCount,nextStudy};
  }
  if(item.materialId || item.personal){
    return {...source,kind:item.kind,courseId,materialId:item.materialId,assignmentId:item.assignmentId};
  }
  if(attemptId){
    return {...source,attemptId,evaluation:await assistantEvaluation(client,actor,attemptId)};
  }
  if(assignmentId){
    const task=await readPlatformPractice(client,db,actor,courseId,assignmentId);
    if(String(task.revision)!==String(revision))throw missing();
    return {...source,...task};
  }
  return {...source,courseId};
}
