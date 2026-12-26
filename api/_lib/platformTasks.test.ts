import {it,expect} from "vitest";
import {draftCriterionIssues,pinDraftCriteria,platformTasks,readDraftCriteria} from "./platformTasks";

const base={curriculumCoverages:[{nodeId:"p"}]};
const task={id:"a",mode:"instruction",pointPlacement:{nodeId:"p",required:true},completionCriterion:"accepted",
  outputContract:{outputs:[{type:"text",name:"Answer",id:"x",field:"answer"}],references:[]}};
it("retains point, evaluation and learner output settings",()=>{
  expect(platformTasks({...base,assignments:[task]})[0]).toMatchObject({id:"a",pointPlacement:task.pointPlacement,
    completionCriterion:"accepted",outputContract:task.outputContract});
});
it("rejects ambiguous positions, missing inputs and cycles",()=>{
  expect(()=>platformTasks({...base,assignments:[task],assignmentCoverages:[{assignmentId:"a",nodeId:"p",required:true}]})).toThrow();
  const link=(id:string,taskId:string)=>({...task,id,outputContract:{...task.outputContract,
    references:[{input:"answer",outputId:"x",taskId,required:true}]}});
  expect(()=>platformTasks({...base,assignments:[link("a","b")]})).toThrow();
  expect(()=>platformTasks({...base,assignments:[link("a","b"),link("b","a")]})).toThrow();
  expect(platformTasks({...base,assignments:[task,link("b","a")]})).toHaveLength(2);
});
it("omits grading-only values and disallows private inputs in the published projection",()=>{
  const publish=(input:unknown)=>platformTasks({...base,assignments:[{id:"a",mode:"workflow",workflowTemplateId:"template",pointPlacement:task.pointPlacement,completionCriterion:"submitted",
    classPractice:{cases:[{id:"c",name:"case",input,expected:"private"}],minimumRuns:1}}]});
  expect(publish({example:true})[0].practice?.cases).toEqual([{id:"c",name:"case",input:{example:true}}]);
  expect(()=>publish({password:"private"})).toThrow();
});

it("requires identifiable cases for platform workflow outputs",()=>{
  const workflow={...task,mode:"workflow",workflowTemplateId:"sample",
    outputContract:{outputs:[{id:"w",name:"Sample",type:"workflow"}],references:[]}};
  const sample={id:"case",name:"Sample",input:{}};
  expect(()=>platformTasks({...base,assignments:[workflow]})).toThrow();
  const publish=(cases:typeof sample[])=>platformTasks({...base,assignments:[{...workflow,classPractice:{minimumRuns:1,cases}}]});
  expect(()=>publish([sample,sample])).toThrow();
  expect(publish([sample])).toHaveLength(1);
});

it("rejects ambiguous case IDs even without retained outputs",()=>{
  const sample={id:"case",name:"Sample",input:{}};
  const task={id:"a",mode:"workflow",workflowTemplateId:"template",
    classPractice:{minimumRuns:1,cases:[sample,sample]}};
  expect(()=>platformTasks({...base,assignments:[task]})).toThrow();
});

it("validates platform prerequisites and retained outputs together without making optional links mandatory",()=>{
  const edge=(sourceAssignmentId:string,targetAssignmentId:string,strength="hard")=>({sourceAssignmentId,targetAssignmentId,strength});
  const consumer=(required:boolean)=>({...task,id:"b",outputContract:{...task.outputContract,
    references:[{input:"answer",outputId:"x",taskId:"a",required}]}});
  const release=(assignmentDependencies:ReturnType<typeof edge>[],other=consumer(true))=>
    platformTasks({...base,assignments:[task,other],assignmentDependencies});
  expect(release([edge("a","b")])).toHaveLength(2);
  expect(release([edge("b","a","soft")])).toHaveLength(2);
  expect(release([edge("b","a")],consumer(false))).toHaveLength(2);
  expect(()=>release([edge("b","a")])).toThrow();
  expect(()=>release([edge("a","b"),edge("b","a")],consumer(false))).toThrow();
  expect(()=>release([edge("a","absent")])).toThrow();
  expect(()=>release([edge("absent","b")])).toThrow();
});

it("explains a required reference to an optional source and allows independent input",()=>{
  const source={...task,title:"Draft notes",pointPlacement:{nodeId:"p",required:false}};
  const publish=(required:boolean)=>platformTasks({...base,assignments:[source,{
    ...task,id:"target",outputContract:{outputs:[],references:[
      {taskId:"a",outputId:"x",input:"answer",required},
    ]},
  }]});
  expect(()=>publish(true)).toThrow(/选做任务“Draft notes”.*取消“必须引用此成果”/);
  expect(publish(false)[1].outputContract?.references[0].required).toBe(false);
});

it("allows an output to travel out and an approval to gate a different task back at the first point",async()=>{
  const {releaseIssues}=await import("../../src/features/course/classroom/courseRelease");
  const placements=[{nodeId:"p"},{nodeId:"q"}];
  const assignments=[
    task,
    {...task,id:"b",pointPlacement:{nodeId:"q",required:true},outputContract:{
      outputs:[],references:[{input:"answer",outputId:"x",taskId:"a",required:true}]}},
    {...task,id:"c",outputContract:{outputs:[],references:[]}},
  ];
  const nodes=placements.map(({nodeId:id})=>({id,title:id,content:"",materials:[],
    tasks:assignments.filter(t=>t.pointPlacement.nodeId===id).map(t=>({id:t.id,title:t.id,required:true}))}));
  const map={title:"Course",chapters:[{id:"ch",title:"Chapter",nodes}]};
  const publish=(targetAssignmentId:string)=>platformTasks({curriculumCoverages:placements,assignments,
    assignmentDependencies:[{sourceAssignmentId:"b",targetAssignmentId,strength:"hard"}]});
  const rows=publish("c");
  const check=(target:string)=>releaseIssues(map,rows.map(row=>({...row,mode:"instruction" as const,prerequisites:row.id===target?["b"]:[]})));
  expect(check("c")).toEqual([]);
  expect(check("a")).toContain("unreachable:run:a");
  expect(()=>publish("a")).toThrow(/互相等待/);
});

it("rejects ambiguous imports and preserves legacy settings when pinning a draft",()=>{
  const unmarked={...task,completionCriterion:undefined};
  const previewRuntime={...base,assignments:[unmarked]};
  expect(()=>platformTasks(previewRuntime)).toThrow(/完成标准/);
  const save=(state:unknown,previous?:unknown)=>pinDraftCriteria({state,previewRuntime},previous);
  expect(pinDraftCriteria({state:{},previewRuntime},undefined,undefined,true))
    .toMatchObject({previewRuntime:{assignments:[{completionCriterion:"submitted"}]}});
  expect(save({})).toMatchObject({previewRuntime});
  expect(save({},{previewRuntime})).toMatchObject({previewRuntime});
  expect(draftCriterionIssues({},previewRuntime)).toEqual(new Set(["a"]));
  const conflict={state:{assignments:[task]},previewRuntime:{assignments:[{...task,completionCriterion:"submitted"}]}};
  expect(draftCriterionIssues(conflict.state,conflict.previewRuntime)).toEqual(new Set(["a"]));
  expect(readDraftCriteria(conflict)).toEqual({state:{assignments:[unmarked]},previewRuntime:{assignments:[unmarked]}});
  expect(readDraftCriteria({state:conflict.state,previewRuntime})).toMatchObject({previewRuntime:{assignments:[task]}});
  expect(save({assignments:[task]})).toMatchObject({previewRuntime:{assignments:[{completionCriterion:"accepted"}]}});
  expect(()=>pinDraftCriteria({state:{assignments:[task]},previewRuntime:{assignments:[
    {...task,completionCriterion:"submitted"}]}},undefined)).toThrow(/完成标准/);
  const legacy={id:"prior",mode:"instruction"};
  const next={id:"new",mode:"instruction"};
  const both={assignments:[legacy,next]};
  const pinned=pinDraftCriteria({state:both,previewRuntime:both},{previewRuntime:{assignments:[legacy]}});
  expect(pinned.state).toEqual({assignments:[legacy,{...next,completionCriterion:"submitted"}]});
  expect(pinned.previewRuntime).toEqual(pinned.state);
  expect(()=>platformTasks({...base,assignments:[legacy],assignmentCoverages:[{assignmentId:"prior",nodeId:"p",required:true}]}))
    .toThrow(/完成标准待核对/);
  const first={state:{assignments:[next]},previewRuntime:both};
  expect(pinDraftCriteria(first,undefined,undefined,true).previewRuntime).toEqual(pinned.state);
  expect(pinDraftCriteria(first,undefined).previewRuntime).toEqual(both);
});
