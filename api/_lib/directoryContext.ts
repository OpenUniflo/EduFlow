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
      const selected=await selectedContext(client,db,actor,item);
      if(item.assignmentId && !item.classEntryId && !item.attemptId)practice?.observe(item.courseId,item.revision);
      return selected;
    }
    catch{return {unavailable:true};}
  }));
}

async function selectedContext(client:SupabaseClient,db:SupabaseClient,actor:string,item:DirectoryItem) {
  const {classEntryId,courseId,assignmentId,attemptId,course,revision,path,title,chapter,chapterId,lesson,lessonId,positionId,pointId}=item;
  const source={course,revision,path,title,chapter,chapterId,lesson,lessonId,positionId,pointId};
  if(classEntryId)return {...source,...await readAssistantClasswork(db,actor,{classEntryId,
    classDeliveryId:item.classDeliveryId,classChapterId:chapterId,classLessonId:lessonId,classPositionId:positionId,
    classPointId:item.classPointId,classReceiptId:item.classReceiptId})};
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
