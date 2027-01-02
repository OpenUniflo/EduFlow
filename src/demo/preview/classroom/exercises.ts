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
        scoring:{max:2,standard:"先肯定协作的意图，再追问学生如何判断授权范围。",rules:[
          {id:"send",note:"学生若强调都是同事，请引导他思考怎样追溯操作人，暂时不要直接给出正确选项。"},
          {id:"approved",note:""},{id:"post",note:""}]},
        successFeedback:"按授权访问，不共享管理员凭据。",retryFeedback:"想一想对方实际需要的权限。"},
      {id:"sample-private",kind:"interaction",title:"敏感信息",body:"哪些信息应限制访问？",
        interaction:{type:"multiple-choice",options:["学生成绩","数据库密钥","已获授权的公开 CSV","同学联系方式"],correctIndexes:[0,1,3]},
        scoring:{max:3,standard:"逐项区分可查看和可公开的范围。",rules:[
          {id:"grade",note:""},{id:"key",note:""},{id:"csv",note:""},{id:"contact",note:"",omitted:"漏选联系方式时，追问公开个人信息需要谁的授权。"}]},
        successFeedback:"公开 CSV 仍需保留来源与使用条件。"},
      {id:"sample-public",kind:"interaction",title:"公开数据",body:"项目使用公开碳排放数据，所以学生个人资料也可以公开。这个说法正确吗？",
        interaction:{type:"choice",options:["正确","错误"],correctIndex:1},
        scoring:{max:2,standard:"分别评价判断和理由，再让学生举出依据。",rules:[
          {id:"yes",note:""},{id:"no",note:""},{id:"permission",note:""},{id:"all",note:""},
          {id:"partial",note:"关注到了隐私，给 0.5 分。追问公开数据的许可范围。"}]},
        exercise:{type:"judgment",reason:{type:"choice",options:["公共数据的许可不适用于学生的个人资料。","凡是参与公开项目的资料都可以公开。","学生的隐私很重要。"],correctIndex:0}}}
    ]),
    group(1,"操作与判断",[
      {id:"sample-pair",kind:"interaction",title:"角色与权限",body:"将每个角色与其职责范围内的权限配对。",
        scoring:{max:3,standard:"",rules:[{id:"staff",note:""},{id:"teacher",note:"配错时追问教师批改作业需要哪些权限。"},{id:"admin",note:""}]},
        exercise:{type:"pair"},interaction:{type:"categorize",items:["普通业务人员","教师","管理员"].map((label,n)=>({id:"role-"+n,label})),categories:pairs,correctCategories:pairs}},
      {id:"sample-order",kind:"interaction",title:"误发处理",body:"发现敏感资料误发后，按本课规定排出处置顺序。",
        interaction:{type:"ordering",items:order,correctOrder:order}},
      {id:"sample-context",kind:"application",title:"外部 AI 服务",body:"有人要求把包含学生姓名与成绩的整份文件传给外部 AI 服务。你会如何回应？",
        scoring:{max:3,standard:"接受等义表达，结合学生原话解释评价依据。",rules:[
          {id:"risk",note:""},{id:"check",note:"没提到时，先问谁能批准这次用途，提醒核实授权。"},
          {id:"alternative",note:"举例帮助学生比较处理办法。"}]},
        exercise:{type:"scenario",reference:"我会暂停外发，核实用途和批准范围，优先使用去标识化的汇总数据或在获批的内部环境处理。",criteria:["指出姓名与成绩外发的风险","核实授权和用途，未经批准不外发","提出最小化、去标识化或内部处理方案"]}}
    ])]};
}

export function chartExercises(courseId:string):MicroLearningPath {
  const id="sample-chart-reading";
  const series=[12,18,15,21,24];
  const steps:Exercise[]=[
    {id:"chart-type",kind:"interaction",title:"选择图表",
      body:"哪张图最能看出人数的变化趋势？",series,
      hint:"想想周二到周三发生了什么。",example:"想象这是一周的气温。哪一天降了温？再看看后面几天，气温又怎么变了？",
      interaction:{type:"choice",options:["柱状图","折线图","环形图"],correctIndex:1},
      scoring:{max:2,standard:"看所选图表能否直观地显示每天人数的升降。只按选中的一项计分，不推测学生的理由。",
        rules:[
          {id:"bars",chart:"bar",feedback:"柱高能比较人数。再看看，哪张图更容易看出相邻两天的升降？",note:"能按天比较人数，给 1 分。引导学生留意相邻两天的升降。"},
          {id:"line",chart:"line",feedback:"连线让周三的回落和之后的上升都很清楚。",note:"连线能清楚呈现逐日变化，给 2 分。请学生找出一次下降。"},
          {id:"ring",chart:"ring",feedback:"环形图适合比较占比。题目问的是人数随时间怎样变化。",note:"只能体现各天人次的占比，给 0 分。提醒学生注意时间顺序。"}
        ]},
      seriesLabel:"周一到周五，步行到校的人数依次为",seriesUnit:"人",
      successFeedback:"连线让周三的回落和之后的上升都很清楚。",
      retryFeedback:"看看哪张图把相邻两天连起来了。"},
    {id:"chart-reason",kind:"application",title:"读懂变化",body:"步行到校的人数每天都在增加吗？",
      series,seriesLabel:"周一到周五",seriesUnit:"人",hint:"对比相邻两天的数据，再看看整周的变化。",example:"想象你在爬山。即使终点比起点高，沿途会不会有一小段下坡？",
      exercise:{type:"scenario",reference:"没有。周二有 18 人，周三降至 15 人。整周总体上升，但并非每天都增加。",
        criteria:["指出周三人数回落","用周二、周三的人数说明"]},
      scoring:{max:2,standard:"接受意思相同的回答，分别核对判断和举证。",rules:[
        {id:"drop",note:"能找出回落，给 1 分。"},
        {id:"proof",note:"准确引用两天的数据，给 1 分。"}]}}
  ];
  return {id,courseId,knowledgeId:"notes",scope:"course",status:"draft",mode:"learn",required:false,
    title:"图表里的变化",estimatedMinutes:3,units:[{id:id+"-unit",pathId:id,position:0,title:"看图判断",estimatedMinutes:3,required:false,steps}]};
}
