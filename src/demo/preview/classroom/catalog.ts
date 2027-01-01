import { templates, surveyCases } from "./workflow";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import type { PracticeClass } from "@/features/course/classroom/model";
import type { DomainGovernanceState } from "@/features/knowledge/domain/DomainGovernanceRepository";
import type { KnowledgeGraph } from "@/features/knowledge/types";

const time = "2026-09-01T00:00:00Z";
const author = "00000000-0000-4000-8000-000000000001";
const areas = [
  ["observe","观察方法","#6258DD"],["organize","数据整理","#0B9489"],["explain","分析表达","#CC6A33"],
];
const points = [
  ["notes","观察与记录","observe","第一组有 24 份有效问卷，其中 12 人步行。第二组有 18 份，其中 9 人步行。先记录原始数字，再比较两组的比例。"],
  ["scope","样本范围","observe","问卷只代表填写问卷的同学。一共收到 42 份有效问卷，不能据此推断全校的出行方式。"],
  ["quality","数据质量","organize","对照原始记录，检查缺失值、重复项和计量单位。缺失值和零代表不同的含义。"],
  ["table","表格整理","organize","用一行表示一份问卷，用一列表示一个问题。将出行方式统一成同一套分类。"],
  ["proportion","初步分析","explain","步行人数除以有效问卷数得到步行占比。两组的步行人数不同，占比都是 50%。"],
  ["report","结果表达","explain","结论应写明样本范围、数据依据和局限。可用并列条形图展示人数，在图注中注明比例。"],
];
const tasks = [
  ["compare","notes","比较两组样本","比较两组样本的有效人数和出行方式，各写出一个观察。","观察笔记"],
  ["journal","notes","补充观察日记","记录一个还需要进一步调查的问题。","观察日记"],
  ["scope-note","scope","说明样本范围","说明哪些同学的出行情况可以由这次调查代表。","样本说明"],
  ["check","quality","检查数据完整性","核对两组的问卷数量，指出需要补充的数据。","完整性报告"],
  ["audit","quality","检查重复记录","说明如何识别重复问卷。","检查清单"],
  ["sum","table","汇总出行问卷","分别运行两组问卷，核对步行与其他出行人数之和。","汇总结果"],
  ["conclusion","report","撰写分析结论","结合记录和检查结果，写出结论及其适用范围。","分析结论"],
];

// The published class still uses the first text. Teachers can compare it
// with an independently revised library entry before adopting it.
const revisedQuality = points[2][3]+" 缺失的数据请标为未填写，并单独统计。";
export const sampleGraph: KnowledgeGraph = {
  nodes: points.map(([id,title,,description]) => ({
    id, title, description:id==="quality"?revisedQuality:description, type:"conceptual", scope:"global", status:"active",
    currentRevisionId:id==="quality"?"quality-v2":id+"-v1",
    provenance:[{sourceType:"manual",sourceId:id}], masteryCriteria:["能用问卷数据说明"+title+"的方法。"],
    createdAt:time, updatedAt:time,
  })),
  revisions:[...points.map(([nodeId,title,,description])=>({
    id:nodeId+"-v1",nodeId,title,description,version:1,type:"conceptual" as const,createdAt:time,createdBy:author,
    masteryCriteria:["能用问卷数据说明"+title+"的方法。"],
  })),{
    id:"quality-v2",nodeId:"quality",title:points[2][1],description:revisedQuality,version:2,type:"conceptual",
    createdAt:"2026-09-02T00:00:00Z",createdBy:author,masteryCriteria:["能用问卷数据说明数据质量的方法。"],
  }],
  edges:[...[
    ["notes","scope","记录数据时需要明确样本范围"],["notes","quality","用原始记录检查数据质量"],
    ["quality","table","整理表格时检查缺失值"],["proportion","scope","计算占比时要确认分母的范围"],

  ].map(([source,target,reason])=>({id:source+"-"+target,source,target,reason,relation:"related" as const,strength:1})),
  {id:"proportion-report",source:"proportion",target:"report",reason:"先理解占比，再解释分析结果。",relation:"prerequisite",strength:"hard"}],
};

export const sampleGovernance: DomainGovernanceState = {
  domains:areas.map(([id,name,canonicalColor])=>({id,name,canonicalColor,status:"active",
    createdAt:time,updatedAt:time,createdBy:author,updatedBy:author})),
  assignments:points.map(([nodeId,,domainId])=>({nodeId,domainId,source:"admin",pinned:true,assignedAt:time,assignedBy:author})),
  candidates:[],proposals:[],revision:1,
};

export const classroom: PracticeClass = {
  id:"00000000-0000-4000-8000-000000000010",name:"示例一班",
  students:[{id:"00000000-0000-4000-8000-000000000002",name:"示例 · 林同学",number:"1001"},
    {id:"00000000-0000-4000-8000-000000000003",name:"示例 · 周同学",number:"1002"}],
};

export function emptyCourse(id:string,title:string,targetOutcome:string): CourseRuntimeData {
  return {
    course:{id,title,targetOutcome,description:targetOutcome,courseType:"standard",classScoped:true,lifecycle:"draft",generationStatus:"draft"},
    curriculum:{id:"curriculum-"+id,courseId:id,generationMode:"manual"},
    chapters:[],lessons:[],curriculumCoverages:[],curriculumSequences:[],assignments:[],assignmentCoverages:[],
    assignmentDependencies:[],chapterOutcomes:[],assignmentOutcomeCompositions:[],finalProjects:[],finalProjectOutcomeCompositions:[],
    materials:[],materialKnowledgeCoverages:[],revision:"sample-v1",
  };
}

function course(courseId:string,title:string,classScoped:boolean): CourseRuntimeData {
  const base=emptyCourse(courseId,title,"用问卷数据完成一份出行调查报告");
  const units=classScoped?areas:areas.slice(0,2);
  const lessons=points.filter(([, ,area])=>units.some(([id])=>id===area));
  const work=classScoped ? tasks : [tasks[2]];
  return {
    ...base, course:{...base.course,classScoped,lifecycle:"published",generationStatus:"ready",accentColor:"#6258DD"},
    chapters:units.map(([id,name,color],order)=>({id,courseId,title:name,order,color,description:name,outcome:name})),
    lessons:lessons.map(([id,title,chapterId],order)=>({id:"lesson-"+id,title,courseId,chapterId,order})),
    curriculumCoverages:lessons.map(([nodeId])=>({id:"cover-"+nodeId,courseId,nodeId,lessonId:"lesson-"+nodeId,role:"introduce",order:0})),
    // The self-study samples have no assessment or prerequisite evidence for this
    // optional exercise. Use a practice-only placement at the same point.
    assignments:work.map(([id,nodeId,title,description,name],order)=>({
      ...(!classScoped && {pointPlacement:{nodeId,required:false}}),
      id,courseId,order,title,description,mode:"instruction",expectedOutput:"一份有数据依据的"+name+"。",
      requirements:["写清观察对象和范围。"],acceptanceCriteria:["说明判断依据","给出结论"],
      estimatedMinutes:10,completionCriterion:"submitted",workflowTemplateId:"",
      outputContract:{outputs:[{id:"note",type:"text",field:"answer",name}],
        references:id==="journal" || id==="audit" ? [
          {taskId:id==="journal"?"compare":"check",outputId:"note",input:"answer",required:true,allowSelf:id==="audit"}
        ]:[]},
      ...(id==="sum" && {mode:"workflow" as const,workflowTemplateId:templates[0].workflowId,classPractice:surveyCases,
        requirements:["分别运行第一组和第二组问卷。"],acceptanceCriteria:["第一组数量正确","第二组数量正确"],
        expectedOutput:"两组问卷各自的总数。",outputContract:undefined}),
    })),
    assignmentCoverages:!classScoped ? [] : work.map(([assignmentId,nodeId])=>({
      id:"apply-"+assignmentId,nodeId,role:"apply",assignmentId,required:assignmentId!=="scope-note",
    })),
  };
}
export const sampleClassCourse=course("sample-observation","数据观察与表达",true);
export const samplePublicCourse=course("sample-basics","示例课 · 数据分析入门",false);
// The sample learner has studied these topics. This is independent of course readings and grades.
export const sampleLearned=["notes","scope","quality","table","report"];
export function personalCourses(ownerUserId:string) {
  return (["published","draft"] as const).map(lifecycle=>{
    const draft=lifecycle==="draft";
    const r=course(draft?"sample-personal-draft":"sample-personal",draft?"示例个人课 · 问卷设计草稿":"示例个人课 · 我的调查笔记",false);
    return {...r,course:{...r.course,ownerUserId,courseType:"personal" as const,lifecycle,
      generationStatus:draft?"draft" as const:"ready" as const},targetKnowledge:[{courseId:r.course.id,nodeId:"scope",required:true}]};
  });
}

export const samplePlan={
  marked:["compare","check","conclusion"],
  links:[{source:"compare",target:"check"},{source:"check",target:"conclusion"}],
  required:{"scope-note":false},
};

export const sampleMicro: import("@/features/learning/micro/microLearning").MicroLearningPath={
  id:"sample-notes",knowledgeId:"notes",scope:"global",title:"比较两组问卷",mode:"learn",
  estimatedMinutes:2,required:true,status:"published",revision:1,
  units:[{id:"ratio",pathId:"sample-notes",title:"比较人数与比例",position:0,estimatedMinutes:2,required:true,steps:[
    {id:"read",kind:"explanation",title:"读人数，也读总数",body:points[0][3]},
    {id:"choose",kind:"check",title:"比较比例",body:"哪组同学的步行比例更高？",
      interaction:{type:"choice",options:["第一组","第二组","两组相同"],correctIndex:2},
      retryFeedback:"试试把步行人数分别除以两组的问卷总数。"},
    {id:"summary",kind:"summary",title:"同样的比例",body:"12 除以 24 和 9 除以 18 都等于 50%。"},
  ]}],
};
