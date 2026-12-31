import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pointSections,type PointSection } from "../../src/features/course/classroom/coursePlacements.js";
import { courseEditionLabel,directoryPointPath,classSearchItems, directoryMention, matchesDirectory, type DirectoryItem } from "../../src/features/course/classroom/courseDirectory.js";
import { groupStudentDeliveries } from "../../src/features/course/classroom/courseCatalog.js";
import { practiceDestination } from "../../src/shared/learning/practiceLink.js";
import { fetchAllNavigationRows,fetchNavigationRowsByChunks } from "./rowChunks.js";
import { listOwnClassReceipts } from "./classReceipts.js";
import { studentCatalog, missing, type DB } from "./classStudent.js";
import { planCPreview } from "./planCPreview.js";
import { platformEditions } from "./platformEdition.js";
import { ownerAttemptLocations } from "./attemptLocations.js";

export async function classDirectory(db:DB,actor:string){
  if(!planCPreview())throw missing();
  const [{access,deliveries,counts},receipts]=await Promise.all([studentCatalog(db,actor,true,true),listOwnClassReceipts(db,actor)]);
  return classSearchItems(groupStudentDeliveries(deliveries,access),counts??[],true,receipts)
    .map(item=>item.positionId?{...item,id:"classpoint:"+addressKey(item)}:item);
}

export async function classMentions(db:DB,actor:string) {
  return (await classDirectory(db,actor)).map(directoryMention);
}

export async function findClasswork(db:DB,actor:string,query:string) {
  const matches=(await classDirectory(db,actor)).filter(item=>matchesDirectory(item,query));
  return {total:matches.length,matches:matches.slice(0,20)};
}

// A short, stable selector for the exact address and revision. It conveys no authority.
function addressKey(item:Pick<DirectoryItem,"path"|"revision">) {
  return createHash("sha256").update(JSON.stringify([item.path,item.revision])).digest("base64url");
}
function entry(item:Omit<DirectoryItem,"id">):DirectoryItem {
  return {...item,id:"learning:"+addressKey(item)};
}

export async function platformDirectory(client:SupabaseClient,db:SupabaseClient,actor:string,forMentions=false) {
  if(!planCPreview())throw missing();
  const [standard,attempts,personal]=await Promise.all([
    fetchAllNavigationRows(client.from("courses").select("id,title,revision,updated_at").eq("lifecycle","published")
      .eq("course_type","standard").eq("class_scoped",false).order("id"),"Course search"),
    fetchAllNavigationRows(client.from("learning_attempts").select("id,course_id,assignment_id,attempt_number,submitted_at")
      .eq("user_id",actor).is("withdrawn_at",null).is("action_run_id",null).order("id"),"Submission search"),
    forMentions ? fetchAllNavigationRows(client.from("courses").select("id,title,revision,updated_at")
      .eq("course_type","personal").eq("owner_user_id",actor).eq("lifecycle","published").eq("class_scoped",false)
      .order("id"),"Personal course mentions"):[]
  ]);
  const courses=[...standard,...personal];
  const owned=new Set(personal.map(row=>row.id));
  const [editions,history]=await Promise.all([platformEditions(db,actor,standard.map(row=>String(row.id))),ownerAttemptLocations(actor,attempts)]);
  const legacy=courses.filter(row=>!editions.has(String(row.id))).map(row=>String(row.id));
  const [tasks,chapters,lessons,placements,materials]=await Promise.all([
    fetchNavigationRowsByChunks(legacy,ids=>client.from("course_assignments").select("course_id,id,title").in("course_id",ids).order("course_id").order("id"),"Task search"),
    fetchNavigationRowsByChunks(legacy,ids=>client.from("curriculum_chapters").select("course_id,id,title").in("course_id",ids).order("course_id").order("id"),"Chapter search"),
    fetchNavigationRowsByChunks(legacy,ids=>client.from("curriculum_lessons").select("course_id,id,chapter_id,title").in("course_id",ids).order("course_id").order("id"),"Lesson search"),
    fetchNavigationRowsByChunks(legacy,ids=>client.from("curriculum_coverages").select("course_id,id,lesson_id,node_id").in("course_id",ids).order("course_id").order("id"),"Position search"),
    forMentions?fetchNavigationRowsByChunks(legacy,ids=>client.from("materials").select("course_id,id,title")
      .in("course_id",ids).order("course_id").order("id"),"Material mentions"):[]
  ]);
  const nodes=await fetchNavigationRowsByChunks(placements.map(r=>String(r.node_id)),ids=>client.from("knowledge_nodes")
    .select("id,title").eq("status","active").in("id",ids).order("id"),"Point search");
  const titles=new Map(nodes.map(n=>[n.id,n.title]));
  const items=new Map<string,DirectoryItem>();
  const add=(item:DirectoryItem)=>items.set(item.id,item);
  for(const row of courses){
    const courseId=String(row.id), edition=editions.get(courseId);
    const course=String(edition?.content.courses.title??row.title);
    const revision=String(edition?.revision??row.revision??"");
    const base=entry({courseId,course,revision,title:course,kind:"course",path:"/courses/"+encodeURIComponent(courseId),
      ...(owned.has(courseId)?{personal:true}:{}),
      meta:(owned.has(courseId)?"个人课程":"自主学习")+" · "+courseEditionLabel(revision),updatedAt:String(row.updated_at)});
    // Keep stored mention keys stable. The address additionally pins the
    // authorized version when followed from search or a tool result.
    const link=(item:DirectoryItem)=>revision?{...item,path:item.path+"?"+new URLSearchParams({edition:revision})}:item;
    add(link(base));
    const meta=base.meta+" · "+course;
    const point=({id:pointId,...place}:PointSection)=>add(entry({...base,kind:"knowledge",pointId,...place,
      meta:[meta,place.chapter,place.lesson].filter(Boolean).join(" · "),path:directoryPointPath(base.path,pointId,place,revision)}));
    if(edition){
      if(edition.course_map)pointSections(edition.course_map).forEach(point);
    }else{
      for(const p of placements.filter(r=>r.course_id===courseId)){
        const lesson=lessons.find(l=>l.course_id===courseId && l.id===p.lesson_id);
        const chapter=chapters.find(c=>c.course_id===courseId && c.id===lesson?.chapter_id);
        if(lesson && chapter && titles.has(p.node_id))point({id:String(p.node_id),title:String(titles.get(p.node_id)),
          chapter:String(chapter.title),chapterId:String(chapter.id),lesson:lesson.title==null?undefined:String(lesson.title),
          lessonId:String(lesson.id),positionId:String(p.id)});
      }
    }
    for(const task of edition?.content.course_assignments??tasks.filter(t=>t.course_id===courseId)){
      const assignmentId=String(task.id);
      add(link(entry({...base,kind:"task",title:String(task.title),meta,assignmentId,
        path:practiceDestination({kind:"platform",courseId,assignmentId})})));
    }
    if(forMentions)for(const material of edition?.content.materials??materials.filter(row=>row.course_id===courseId)){
      if(material.course_id!==courseId || typeof material.id!=="string" || typeof material.title!=="string")continue;
      add(link(entry({...base,kind:"material",materialId:material.id,title:material.title,meta:"资料 · "+meta,
        path:base.path+"/materials/"+encodeURIComponent(material.id)})));
    }
    if(owned.has(courseId))continue;
    for(const a of attempts.filter(r=>r.course_id===courseId)){
      const attemptId=String(a.id), assignmentId=String(a.assignment_id);
      const original=history.get(attemptId);
      const title=original?.title??"历史实践提交";
      const version=original?.revision??"", name=original?.courseTitle??"原课程信息待核";
      add(entry({...base,kind:"task",title:String(title),course:name,revision:version,assignmentId,attemptId,
        meta:"自主学习 · "+(courseEditionLabel(version)||"原版本待核")+" · "+name+" · 第 "+a.attempt_number+" 次提交",updatedAt:String(a.submitted_at),
        path:practiceDestination({kind:"platform",courseId,assignmentId,attemptId})}));
    }
  }
  return [...items.values()];
}

export async function courseDirectory(client:SupabaseClient,db:SupabaseClient,actor:string,forMentions=false) {
  const [classes,platform]=await Promise.all([classDirectory(db,actor),platformDirectory(client,db,actor,forMentions)]);
  return [...classes,...platform];
}
