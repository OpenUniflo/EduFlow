import type {MicroLearningPath,MicroUnit} from "@/features/learning/micro/microLearning";
import type {Exercise} from "@/features/course/authoring/exerciseDraft";

/** Optional, versioned exercise for the isolated classroom sample only. */
export function sampleExercises(courseId:string):MicroLearningPath {
  const id="sample-data-boundaries";
  const group=(position:number,title:string,steps:Exercise[]):MicroUnit=>({
    id:id+"-unit-"+position,pathId:id,position,title,estimatedMinutes:4,required:true,steps
  });
  const pairs=["查询已授权的数据","查看所授班级的作业","维护系统配置"];
  const order=["报告负责人","按授权控制进一步传播","配合核查并记录"];
  return {id,courseId,knowledgeId:"quality",scope:"course",status:"draft",mode:"learn",required:false,
    title:"数据使用与授权",estimatedMinutes:8,units:[
    group(0,"访问边界",[
      {id:"sample-access",kind:"interaction",title:"账号使用",body:"同事要求在群里发送管理员密码，你会怎么做？",
        interaction:{type:"choice",options:["直接发到工作群","使用经批准的最小权限账号","公开到项目网页"],correctIndex:1},
        successFeedback:"按授权访问，不共享管理员凭据。",retryFeedback:"想一想对方实际需要的权限。"},
      {id:"sample-private",kind:"interaction",title:"敏感信息",body:"哪些信息应限制访问？",
        interaction:{type:"multiple-choice",options:["学生成绩","数据库密钥","已获授权的公开 CSV","同学联系方式"],correctIndexes:[0,1,3]},
        successFeedback:"公开 CSV 仍需保留来源与使用条件。"},
      {id:"sample-public",kind:"interaction",title:"公开数据",body:"项目使用公开碳排放数据，所以学生个人资料也可以公开。这个说法正确吗？",
        interaction:{type:"choice",options:["正确","错误"],correctIndex:1},
        exercise:{type:"judgment",reason:{type:"choice",options:["公共数据的许可不适用于学生的个人资料。","凡是参与公开项目的资料都可以公开。"],correctIndex:0}}}
    ]),
    group(1,"操作与判断",[
      {id:"sample-pair",kind:"interaction",title:"角色与权限",body:"将每个角色与其职责范围内的权限配对。",
        exercise:{type:"pair"},interaction:{type:"categorize",items:["普通业务人员","教师","管理员"].map((label,n)=>({id:"role-"+n,label})),categories:pairs,correctCategories:pairs}},
      {id:"sample-order",kind:"interaction",title:"误发处理",body:"发现敏感资料误发后，按本课规定排出处置顺序。",
        interaction:{type:"ordering",items:order,correctOrder:order}},
      {id:"sample-context",kind:"application",title:"外部 AI 服务",body:"有人要求把包含学生姓名与成绩的整份文件传给外部 AI 服务。你会如何回应？",
        exercise:{type:"scenario",reference:"我会暂停外发，核实用途和批准范围，优先使用去标识化的汇总数据或在获批的内部环境处理。",criteria:["指出姓名与成绩外发的风险","核实授权和用途，未经批准不外发","提出最小化、去标识化或内部处理方案"]}}
    ])]};
}
