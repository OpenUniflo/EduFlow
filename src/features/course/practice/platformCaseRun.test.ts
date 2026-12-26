import {it,expect} from "vitest";
import {addCaseSelection,localPlatformCases,matchesPlatformCase,platformRunLists,reconcileCaseHistory,type CaseSelection} from "./platformCaseRun";

const launch={courseId:"course",assignmentId:"task",workflowTemplateId:"template",releaseId:"revision",
  caseId:"case",outputInputs:{a:"v1",b:"selected"}};
const run={workflowId:"work",status:"success" as const,mode:"live" as const,launchContext:launch};
it("restores the exact input versions independent of selection order",()=>{
  expect(matchesPlatformCase(run,"work",{...launch,outputInputs:{b:"selected",a:"v1"}})).toBe(true);
});
it("rejects unrelated or stale runs of the same work",()=>{
  for(const change of [{deliveryId:"class"},{courseId:"other"},{assignmentId:"other"},{caseId:"other"},
    {workflowTemplateId:"other"},{releaseId:"old"},{outputInputs:{a:"v2",b:"selected"}},{outputInputs:undefined}]){
    expect(matchesPlatformCase({...run,launchContext:{...launch,...change}},"work",launch)).toBe(false);
  }
  expect(matchesPlatformCase({...run,status:"failed"},"work",launch)).toBe(false);
  expect(matchesPlatformCase(run,"copy",launch)).toBe(false);
});

it("partitions local cases by task and published revision without an output grant", () => {
  const assignment = {
    id: "a", courseId: "c", title: "Sample", description: "", order: 1,
    requirements: [], acceptanceCriteria: [], expectedOutput: "", mode: "workflow" as const,
    workflowTemplateId: "wf", classPractice: {minimumRuns: 1, cases: [{id: "one", name: "Example", input: {}}]},
  };
  const view = localPlatformCases(assignment, "published");
  expect(view?.task.cases).toEqual(assignment.classPractice.cases);
  expect(view?.releaseId).toBe("published");
  expect(localPlatformCases({...assignment, id: "other"}, "published")?.id).not.toBe(view?.id);
  expect(localPlatformCases(assignment, "")).toBeUndefined();
  expect(localPlatformCases({...assignment, outputContract: {outputs: [{id: "x", name: "X", type: "workflow"}], references: []}}, "published")).toBeUndefined();
  expect(localPlatformCases({...assignment, outputContract: {outputs: [], references: []}}, "published")).toEqual(view);
});

function choice(id:string,version:string,caseId="one"):CaseSelection {
  const outputInputs={left:version};
  return {key:"student/course/task",run:{...run,runId:id,launchContext:{...launch,caseId,outputInputs}},
    row:{runId:id,caseId,outputInputs,document:{definition:{workflowId:"work"}},references:[]}} as unknown as CaseSelection;
}

it("keeps prior outputs selectable without crediting their cases to a changed input",()=>{
  const first=choice("a","v1"), second=choice("b","v1","two"), replacement=choice("c","v2");
  const lists=(items:CaseSelection[],left:string)=>platformRunLists(items,first.key,"work","revision",{left});
  const before=[first,second];
  expect(lists(before,"v2")).toEqual({current:[],outputs:[first.row,second.row]});
  const after=addCaseSelection(before,replacement,false);
  expect(lists(after,"v2")).toEqual({current:[replacement],outputs:[replacement.row,first.row,second.row]});
  expect(lists(after,"v1").current).toEqual(before);
  const newer=choice("d","v2");
  expect(lists(addCaseSelection(after,newer,false),"v2").current).toEqual([newer]);
  expect(lists(addCaseSelection(after,newer,true),"v2").current).toEqual([replacement,newer]);
  expect(lists(addCaseSelection(after,newer,false),"v1").current).toEqual(before);
});

it("isolates saved runs by account, assignment, release, work and workflow logic",()=>{
  const first=choice("a","v1"),next=choice("b","v2");
  const unrelated=choice("c","v2");
  unrelated.run.launchContext={...launch,deliveryId:"class"};
  for (const [key,work,release] of [["other","work","revision"],[first.key,"copy","revision"],
    [first.key,"work","old"],[first.key,"work",undefined]]) {
    expect(platformRunLists([first],key!,work,release,{left:"v1"})).toEqual({current:[],outputs:[]});
  }
  expect(platformRunLists([unrelated],first.key,"work","revision",{left:"v2"}).outputs).toEqual([]);
  next.row.document.definition.entryNodeId="revised";
  expect(addCaseSelection([first],next,false)).toEqual([next]);
});

it("drops retired runs from both input groups only within the refreshed scope",()=>{
  const retired=choice("old","v1"), newer=choice("new","v2"), other=choice("other","v1");
  other.key="other/student";
  const previous=choice("previous","v1");
  previous.run.launchContext={...launch,releaseId:"previous"};
  const initial=[retired,newer,other,previous];
  const refresh=(history:{runId:string;workflowId:string}[])=>
    reconcileCaseHistory(initial,retired.key,"work","revision",history);
  const retained=Array.from({length:20},(_,i)=>({workflowId:"work",runId:i===0?"new":"run-"+i}));
  expect(refresh([...retained,{runId:"old",workflowId:"work"}])).toBe(initial);
  const after=refresh([...retained,{runId:"old",workflowId:"copy"}]);
  expect(after).toEqual([newer,other,previous]);
  expect(platformRunLists(after,retired.key,"work","revision",{left:"v1"}))
    .toEqual({current:[],outputs:[newer.row]});
  expect(refresh([])).toEqual([other,previous]);
});

it("does not carry a prior case across a revision with the same execution shape",()=>{
  const first=choice("one","v1"), second=choice("two","v1","two");
  first.row.document.definition.revision=1;
  second.row.document.definition.revision=2;
  expect(addCaseSelection([first],second,true)).toEqual([second]);
});
