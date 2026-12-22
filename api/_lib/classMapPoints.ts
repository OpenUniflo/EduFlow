import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClassMapPoint } from "../../src/features/course/learningPoints/classMap.js";
import { dataOrThrow } from "./query.js";
import { ApiError } from "./http.js";

const pageSize=100;
type Row=Record<string,unknown>;
function point(row:Row,draft:boolean):ClassMapPoint {
  return {
    ...(draft ? {draft:true} : {}),
    id:String(row.node_id),revisionId:String(row.revision_id),title:String(row.title),
    description:String(row.description),type:row.node_type as ClassMapPoint["type"],
    courseId:String(row.course_id),classId:draft || row.class_id===null ? null : String(row.class_id),
    revision:Number(row.revision),authored:draft || row.authored===true,
  };
}

// Both views are filtered by the authenticated actor on every request. Advance
// together by the number of row pairs that fit below the response size limit.
export async function readClassMapPage(db:SupabaseClient, actor:string, offset:number) {
  const end=offset+pageSize;
  const [published,author]=await Promise.all([
    db.from("class_map_points")
      .select("class_id,course_id,revision,node_id,revision_id,title,description,node_type,authored")
      .eq("viewer_id",actor).order("course_id").order("class_id").order("node_id").order("revision_id").range(offset,end),
    db.from("class_draft_map_points")
      .select("course_id,revision,node_id,revision_id,title,description,node_type")
      .eq("viewer_id",actor).order("course_id").order("node_id").order("revision_id").range(offset,end),
  ]);
  const rows=dataOrThrow(published.data,published.error,"Class map points")??[];
  const drafts=dataOrThrow(author.data,author.error,"Author map drafts")??[];
  const points:ClassMapPoint[]=[];
  const length=Math.max(rows.length,drafts.length);
  let bytes=0,i=0;
  for(;i<Math.min(pageSize,length);i++) {
    const pair:ClassMapPoint[]=[];
    if(rows[i]) pair.push(point(rows[i],false));
    if(drafts[i]) pair.push(point(drafts[i],true));
    bytes+=Buffer.byteLength(JSON.stringify(pair));
    if(bytes>3_500_000) {
      if(!i) throw new ApiError(413,"oversized_point","学习点内容过大，请联系教师核对。");
      break;
    }
    points.push(...pair);
  }
  return {viewer:actor,points,...(i<length ? {next:offset+i} : {})};
}
