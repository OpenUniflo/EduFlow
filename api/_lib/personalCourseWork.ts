import { createHash } from "node:crypto";
import { readNavigationDecision } from "./navigationDecision.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { allRows,dataOrThrow } from "./query.js";
import { fetchNavigationRowsByChunks } from "./rowChunks.js";
import { createJsonGenerationClient } from "./llm.js";
import { ApiError } from "./http.js";
import { satisfiesTeachingPrerequisite } from "../../src/shared/learning/teachingPrerequisites.js";

export async function proposePersonalWork(client:SupabaseClient,userClient:SupabaseClient,owner:string,courseId:string) {
  const course = await client.from("courses").select("id,title,target_outcome").eq("id",courseId)
    .eq("course_type","personal").eq("owner_user_id",owner).eq("lifecycle","published").maybeSingle();
  const context=dataOrThrow(course.data,course.error,"Private course");
  if (!context) throw new ApiError(404,"course_unavailable","无法读取自己的课程");
  const [covered,state]=await Promise.all([
    allRows(client.from("curriculum_coverages").select("node_id").eq("course_id",courseId).order("display_order").order("id"),"Private scope"),
    allRows(client.from("user_knowledge_states").select("node_id,status").eq("user_id",owner).order("node_id"),"Current knowledge")
  ]);
  const nodes=covered.map(c=>String(c.node_id));
  const standards=await fetchNavigationRowsByChunks(nodes,ids=>client.from("mastery_criteria")
    .select("id,version,title,knowledge_id").eq("status","active").eq("required",true).in("knowledge_id",ids).order("id").order("version"),"Private work standards");
  const learned=new Set(state.filter(s=>satisfiesTeachingPrerequisite(String(s.status))).map(s=>s.node_id));
  const navigation=await readNavigationDecision(userClient,owner,courseId);
  const goal=navigation.personalLearning.find(g=>!g.assignmentId);
  const missing=standards.filter(s=>goal?.steps.some(step=>step.criterionId===s.id && step.version===s.version && !step.proof && !step.blocked));
  const eligible=missing.filter(s=>learned.has(s.knowledge_id));
  const pool=eligible.length?eligible:missing;
  if(!pool.length) throw new ApiError(422,"standards_required","当前没有可用作品继续证明的标准，请先查看课程路线。");
  const firstNode = nodes.find(node => pool.some(c => c.knowledge_id === node));
  const candidates=pool.filter(c => c.knowledge_id===firstNode).slice(0,12).map(s=>({id:s.id,version:s.version,title:s.title}));
  const scopeKey=createHash("sha256").update(JSON.stringify(candidates)).digest("hex");
  const fields="id,title,description,requirements,deliverable,standards";
  const getExisting=()=>client.from("personal_work_proposals").select(fields).eq("course_id",courseId)
    .eq("owner_id",owner).eq("format_version",5).eq("scope_key",scopeKey).maybeSingle();
  const existing=await getExisting();
  const reusable=dataOrThrow(existing.data,existing.error,"Private work draft");
  if (reusable) return reusable;
  const generator=createJsonGenerationClient();
  let correction="";
  for(let attempt=0;attempt<2;attempt++) {
    const result=await generator.generateJson({stage:"coverage",promptVersion:"personal-work-v5",schemaVersion:"3",temperature:0,maxTokens:2600,
      system:"为私有课设计一个可独立提交的作品。首要目标是直接检验候选标准要求的动作，课程名称只提供场景。场景与输入应属于课程主题。即使课程名称包含其他技能，也只能依据所选标准设计必做任务。必须逐字把选中的标准原文作为必做要求。设计能呈现这些具体动作的初始情境和存在问题的原始产物。交付方式仅支持直接填写文本或附 txt、md、csv。编写足以独立完成任务的输入材料，把实际数据、需分析的原报告或样本全文直接写入 material。不可仅称数据已提供或要求用户另找数据。先核对材料的实际结构：字段、每个观测单位、可用样本和单位必须逐一符合标准原文。任何有歧义的输入先改写。选一至三个确实能检验的标准。requirements 逐项要求展示相应能力，给出交付物，不给答案。返回 JSON {title,description,material,requirements:[string],deliverable,standards:[id]}。",
      user:JSON.stringify({课程场景:context.title,必须检验的学习表现:candidates.map(c=>({id:c.id,标准原文:c.title})),correction})});
    const parsed=z.object({title:z.string().trim().min(2).max(140),description:z.string().trim().min(8).max(2200),material:z.string().trim().min(20).max(4000),
      requirements:z.array(z.string().trim().min(2).max(1200)).min(1).max(8),deliverable:z.string().trim().min(3).max(1200),
      standards:z.array(z.string()).min(1).max(3)}).safeParse(result.value);
    if(!parsed.success || new Set(parsed.data.standards).size!==parsed.data.standards.length || parsed.data.standards.some(id=>!candidates.some(c=>c.id===id))) {
      correction="使用所给标准，补全题目输入与可核验的交付要求。"; continue;
    }
    const {standards:ids,material,...draft}=parsed.data;
    const refs=ids.map(id=>candidates.find(c=>c.id===id)!);
    if (!refs.every(ref => draft.requirements.some(text => text.includes(String(ref.title))))) {
      correction="每个选择的标准原文必须原样写入必做要求，并围绕这些要求设计任务和输入材料。";continue;
    }
    const check=await generator.generateJson({stage:"coverage",promptVersion:"private-work-review-v3",schemaVersion:"2",temperature:0,maxTokens:600,
      system:"你是独立课程审阅者。尝试仅凭题目求解：提及的输入是否逐一真实给出？是否必须完成每个标准的全部动作才可交付？使用了课程领域外的场景、仅主题接近、无法从任务中证明、缺数据、给出答案或校验信息不足一律退回。先从实际材料中独立读出字段、每条记录代表什么、单位或样本对应关系，再对照题目陈述、标准与交付物。遇到口径矛盾、要求的提交格式不受支持，或必须纠正题目才能作答时，consistent 必须为 false，reason 写出具体矛盾与修正方法。返回 JSON {selfContained:boolean, aligned:boolean,consistent:boolean,reason:string}。",
      user:JSON.stringify({courseTheme:context.title,draft,material,standards:refs})});
    const review=z.object({selfContained:z.boolean(),aligned:z.boolean(),consistent:z.boolean(),reason:z.string()}).safeParse(check.value);
    if(!review.success || !review.data.selfContained || !review.data.aligned || !review.data.consistent) {
      correction=review.success?review.data.reason:"检查学习标准与实际的输入材料。";continue;
    }
    const saved=await client.from("personal_work_proposals").upsert({owner_id:owner,course_id:courseId,...draft,format_version:5,scope_key:scopeKey,
      description:draft.description+"\n\n任务材料\n"+material,standards:refs},{onConflict:"owner_id,course_id,format_version,scope_key",ignoreDuplicates:true});
    dataOrThrow(saved.data,saved.error,"Save private work draft");
    const read=await getExisting();
    return dataOrThrow(read.data,read.error,"Read saved private work");
  }
  throw new ApiError(422,"incomplete_private_work","作品建议未通过材料完整性与标准核对。"+correction);
}
