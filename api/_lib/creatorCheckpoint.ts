import { z } from "zod";
import type { VercelRequest } from "@vercel/node";
import { createServerSupabase,createUserSupabase } from "./supabase.js";
import { ApiError } from "./http.js";
import { dataOrThrow } from "./query.js";

const names=z.array(z.string().max(1200)).max(1200);
const progress=z.object({stage:z.number().int().min(0).max(5),confirmed:z.number().int().min(-1).max(5),
  design:z.object({requirements:z.object({goal:z.string().max(4000),learnerFoundation:z.string().max(4000),timeConstraint:z.string().max(1500),
    preferences:names,requestedAdjustments:z.string().max(4000).optional(),referenceCourseId:z.string().optional(),referenceMaterialNames:names}),
    scope:z.object({targetKnowledgeIds:names,prerequisiteKnowledgeIds:names,optionalKnowledgeIds:names,excludedKnowledgeIds:names}),
    curriculum:z.object({chapters:z.array(z.object({id:z.string(),title:z.string(),knowledgeIds:names})).max(1200)}),
    assets:z.object({desiredMaterialKnowledgeIds:names,desiredMicroKnowledgeIds:names,desiredAssignmentKnowledgeIds:names})
  })});

export async function creatorCheckpoint(req:VercelRequest,id:string) {
  const {client,user}=await createUserSupabase(req);
  const msg=await client.from("assistant_messages").select("structured_content,assistant_sessions!inner(user_id)").eq("id",id).eq("assistant_sessions.user_id",user.id).maybeSingle();
  if(dataOrThrow(msg.data,msg.error,"课程简报")?.structured_content?.type!=="course_creation_brief")
    throw new ApiError(404,"brief_not_found","未找到本人的课程简报。");
  const table=createServerSupabase().from("private_creator_checkpoints");
  if(req.method==="GET"){
    const row=await table.select("revision,progress").eq("brief_id",id).eq("owner_id",user.id).maybeSingle();
    return dataOrThrow(row.data,row.error,"续建进度") ?? {revision:0,progress:null};
  }
  const data=progress.safeParse(req.body?.progress);
  const rev=req.body?.revision;
  if(!data.success || !Number.isSafeInteger(rev) || rev<0 || JSON.stringify(data.data).length>240000)
    throw new ApiError(422,"invalid_checkpoint","当前简报进度无法保存。");
  const record={owner_id:user.id,brief_id:id,revision:rev+1,progress:data.data};
  const change=rev ? table.update(record).eq("brief_id",id).eq("owner_id",user.id).eq("revision",rev) : table.insert(record);
  const result=await change.select("revision").maybeSingle();
  if(result.error?.code==="23505" || (!result.error && !result.data))throw new ApiError(409,"checkpoint_changed","另一窗口已保存更新，请刷新后继续。");
  return dataOrThrow(result.data,result.error,"保存续建进度");
}
