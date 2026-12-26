import type { SupabaseClient } from "@supabase/supabase-js";
import type { DirectoryItem } from "../../src/features/course/classroom/courseDirectory.js";
import { missing } from "./classStudent.js";
import { readAssistantClasswork } from "./assistantClassroom.js";
import { readPlatformPractice } from "./platformOutputs.js";
import { assistantEvaluation } from "./assistantEvaluation.js";
import { courseDirectory } from "./courseDirectory.js";

/** Resolve only the exact selections against this turn's reader. Never accept
 * embedded metadata, artefacts or a previous conversation as authority. */
export async function directoryContext(client:SupabaseClient,db:SupabaseClient,actor:string,ids:string[],
  read:()=>Promise<readonly DirectoryItem[]> = ()=>courseDirectory(client,db,actor)){
  const entries=new Map((await read()).map(item=>[item.id,item]));
  return Promise.all(ids.map(async id=>{
    const item=entries.get(id);
    if(!item)return {unavailable:true};
    try{return await selectedContext(client,db,actor,item);}
    catch{return {unavailable:true};}
  }));
}

async function selectedContext(client:SupabaseClient,db:SupabaseClient,actor:string,item:DirectoryItem) {
  const {classEntryId,courseId,assignmentId,attemptId,course,revision,path,title,chapter,chapterId,lesson,lessonId,positionId,pointId}=item;
  const source={course,revision,path,title,chapter,chapterId,lesson,lessonId,positionId,pointId};
  if(classEntryId)return {...source,...await readAssistantClasswork(db,actor,{classEntryId,
    classDeliveryId:item.classDeliveryId,classChapterId:chapterId,classLessonId:lessonId,classPositionId:positionId,
    classPointId:item.classPointId,classReceiptId:item.classReceiptId})};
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
