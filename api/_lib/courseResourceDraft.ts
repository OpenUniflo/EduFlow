import {z} from "zod";
import type {SupabaseClient} from "@supabase/supabase-js";
import {courseReadiness} from "./courseReadiness.js";
import {createJsonGenerationClient} from "./llm.js";
import {dataOrThrow} from "./query.js";
import {ApiError} from "./http.js";

const question=z.object({prompt:z.string().trim().min(5).max(900),options:z.array(z.string().trim().min(1).max(450)).min(2).max(5),
  correct:z.number().int().nonnegative(),reason:z.string().trim().min(5).max(850)}).refine(q=>q.correct<q.options.length&&new Set(q.options).size===q.options.length);
const draft=z.object({items:z.array(z.object({id:z.coerce.string(),lesson:z.string().trim().min(25).max(2600),practice:question,
  check:question.nullish(),work:z.string().max(1000).nullish()})).min(1).max(12)});

export async function proposeNodeResources(db:SupabaseClient,owner:string,course:string,node:string,studio:boolean) {
  const report=await courseReadiness(db,course,studio,undefined,undefined,owner);
  const gaps = report.gaps.filter(s => s.node_id === node && s.id);
  if(!gaps.length) throw new ApiError(409,"no_resource_gap","请先确认学习标准并重新核对缺口。");
  const context=await db.from("courses").select("title,description,target_outcome").eq("id",course).single();
  const generator=createJsonGenerationClient();
  async function generateBatch(missing: typeof gaps) {
    let feedback="";
    async function generate(){const answer=await generator.generateJson({stage:"coverage",schemaVersion:"1",promptVersion:"course-repair-assets-v3",temperature:0,maxTokens:6200,
      system:"为一门真实课程的同一学习点补齐可执行的正式教学内容。根据每个给定 id 逐一提供具体示例 lesson、练习 practice、独立检查 check。独立检查须用不同情境或输入，选项确实可以检验完整标准。对于辨别多种情形及后果的标准，给出多个新案例，要求一次正确匹配所有案例与后果；不能完整覆盖则返回 null。要求亲自构建、演示或解释过程等无法仅凭选择证明时 check 为 null，work 明确陈述需评审的真实操作。不得把练习作为证据。每题含情境 prompt、不同选项 options、从零计数的正确项 correct、理由 reason。输出 JSON {items:[{id,lesson,practice,check,work}]}；例题与独立题不得互相泄露答案。不要改写 id。practice 必须是对象，绝不能返回题目字符串或 null。check 可以为 null。问题对象固定为 {\"prompt\":\"情境题干\",\"options\":[\"第一项\",\"第二项\",\"第三项\"],\"correct\":1,\"reason\":\"选择该项的原因\"}，correct 为零基整数，数组选项不能重复。每项必须返回一个完整练习，即使没有可用的独立检查。",
      user:JSON.stringify({course:dataOrThrow(context.data,context.error,"课程内容"),feedback,standards:missing.map((s,i)=>({id:String(i+1),title:s.title,teaching:s.teaching,independent_check:s.independent_check,work:s.work.map(item => item.rubric)}))})});
      return draft.safeParse(answer.value);
    }
    let result=await generate();
    if(!result.success){feedback=result.error.issues.map(i=>i.path.join(".")+" "+i.message).join("；").slice(0,1000);result=await generate();}
    if(!result.success || result.data.items.length!==missing.length || !missing.every((_,i)=>result.data.items.some(item=>item.id===String(i+1))))
      {const detail=result.success?"条目与标准序号不一致":result.error.issues.slice(0,2).map(i=>i.path.join(".")).join("、");throw new ApiError(502,"invalid_resource_draft","资源草稿缺少完整字段（"+detail+"），请重新生成。");}
    const generated=result.data.items.map(i=>{const s=missing[Number(i.id)-1];return {...i,id:s.id!,check:i.check ?? null,work:i.work ?? "",title:s.title,version:s.version,needsTeaching:!s.teaching,needsCheck:!s.independent_check && !s.work.length};});
    const withChecks=generated.filter(i=>i.needsCheck && i.check);
    if(withChecks.length) {
      const review=await generator.generateJson({stage:"coverage",schemaVersion:"1",promptVersion:"independent-check-review-v2",temperature:0,maxTokens:2600,
        system:"独立审题。只批准在新情境中必须运用整个标准且答案唯一、索引正确、教学材料不会泄题的独立选择题。遗漏任何子要求，或者只验证复合标准中的一个情形时，拒绝。若要求真正产出作品、解释过程或完成操作，不批准选择题取证。返回 JSON {approved:[通过的id]}。",user:JSON.stringify(withChecks)});
      const verified=z.object({approved:z.array(z.string())}).safeParse(review.value);
      if(!verified.success) throw new ApiError(502,"invalid_check_review","独立审题未完成，请重试。");
      for(const item of withChecks)if(!verified.data.approved.includes(item.id)){item.check=null;item.work ||= "需要冻结作品及分项评价。";}
    }
    return generated;
  }
  // Limit each model request, while keeping one reviewed proposal for the entire knowledge node.
  const generated: Awaited<ReturnType<typeof generateBatch>> = [];
  for (let offset = 0; offset < gaps.length; offset += 6) {
    generated.push(...await generateBatch(gaps.slice(offset, offset + 6)));
  }
  const stored=await db.from("course_resource_drafts").insert({course_id:course,node_id:node,actor_id:owner,items:generated}).select("id").single();
  return {id:dataOrThrow(stored.data,stored.error,"保存待审核资源").id,items:generated};
}
