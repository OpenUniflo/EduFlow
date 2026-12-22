import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClassMapPoint } from "../../src/features/course/learningPoints/classMap.js";
import { allRows } from "./query.js";

export async function readClassMapPoints(db:SupabaseClient, actor:string):Promise<ClassMapPoint[]> {
  const rows=await allRows(db.from("class_map_points")
    .select("class_id,course_id,revision,node_id,revision_id,title,description,node_type,authored")
    .eq("viewer_id",actor).order("course_id").order("class_id").order("node_id"),"Class map points");
  const drafts=await allRows(db.from("class_draft_map_points")
    .select("course_id,revision,node_id,revision_id,title,description,node_type")
    .eq("viewer_id",actor).order("course_id").order("node_id"),"Author map drafts");
  const changed=new Set(drafts.map(row=>row.node_id));
  const visible:Record<string,unknown>[]=[
    ...rows.filter(row=>!row.authored || !changed.has(row.node_id)),
    ...drafts.map(row=>({...row,class_id:null,authored:true,draft:true})),
  ];
  return visible.map(row=>({
    ...(row.draft ? {draft:true} : {}),
    id:String(row.node_id),revisionId:String(row.revision_id),title:String(row.title),
    description:String(row.description),type:row.node_type as ClassMapPoint["type"],
    courseId:String(row.course_id),classId:row.class_id===null ? null : String(row.class_id),
    revision:Number(row.revision),authored:row.authored===true,
  }));
}
