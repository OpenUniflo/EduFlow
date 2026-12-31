// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter,useSearchParams} from "react-router-dom";
import {expect,it,vi} from "vitest";
import {receiptReview} from "@/shared/learning/practiceLifecycle";
import {filterReviews,reviewScopeSearch} from "./reviewQueue";
import {ReviewCounts,ReviewStatus} from "./ReviewControls";
import {PersonalGoalReview} from "../pages/PersonalGoalReview";
import {SubmissionGrade} from "../classroom/SubmissionGrade";
import type {ClassSubmission} from "../classroom/SubmittedWorkflow";

const {api,send}=vi.hoisted(()=>({api:vi.fn(),send:vi.fn()}));
vi.mock("@/shared/api/apiClient",async original=>({...await original<typeof import("@/shared/api/apiClient")>(),apiRequest:api}));
vi.mock("../classroom/client",()=>({classRequest:send,statusText:()=>""}));
vi.mock("@/features/workflow/editor/v2/AdvicePanel",()=>({AdvicePanel:()=>null}));
const rows=["accepted","needs_revision","submitted","none"].map((status,i)=>({id:"receipt-"+i,revision:i===3?2:1,status,
  review:receiptReview({scope:"class",status,current:true,hasQuestion:true,criteria:["Original"],resultAvailable:true})}));

function Board() {
  const [query]=useSearchParams();
  const queue=filterReviews(rows,query);
  return <><ReviewStatus value={queue.status} includeMissing/><ReviewCounts queue={queue}/>
    {queue.visible.map(row=><p key={row.id}>{row.id}</p>)}</>;
}
async function page(body:(host:HTMLDivElement,render:(component:React.ReactNode)=>Promise<void>)=>Promise<void>){
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  try{await body(host,async component=>{await act(async()=>root.render(component));});}
  finally{await act(async()=>root.unmount());host.remove();sessionStorage.clear();vi.unstubAllGlobals();}
}

it("A57 keeps queue counts equal to visible original receipts after version, status and receipt filters",()=>page(async(host,render)=>{
  await render(<MemoryRouter initialEntries={["/?version=1"]}><Board/></MemoryRouter>);
  const counts=()=>Array.from(host.querySelectorAll("dd")).map(item=>item.textContent);
  expect(counts()).toEqual(["3","2","1","1"]);
  const filter=host.querySelector("select")!;
  await act(async()=>{filter.value="needs_revision";filter.dispatchEvent(new Event("change",{bubbles:true}));});
  expect(counts()).toEqual(["1","0","0","0"]);
  expect(host.querySelector("p")?.textContent).toBe("receipt-1");
  expect(filterReviews(rows,new URLSearchParams("receipt=receipt-0&version=2")).total).toBe(0);
}));

it.each(["platform","class"] as const)("counts a current %s receipt with missing terms as submitted but never pending",scope=>{
  const row=(id:string,status:string,criteria:string[],current=true)=>({id,status,revision:1,
    review:receiptReview({scope,current,status,hasQuestion:true,
      criteria:scope==="class"?criteria:criteria.map(rubric=>({rubric})),resultAvailable:true,standardsAvailable:true})});
  const missing=row("missing","submitted",[]);
  const filter=(query:string,items=[missing])=>filterReviews(items,new URLSearchParams(query));
  expect(filter("")).toMatchObject({total:1,submitted:1,accepted:0,pending:0});
  const ready=row("ready","submitted",["Criterion"]);
  const items=[missing,ready,row("reviewed","accepted",["Criterion"]),row("old","submitted",["Criterion"],false)];
  for(const query of ["status=submitted","pending=1","version=1&pending=1"]){
    expect(filter(query,items)).toMatchObject({visible:[ready],total:1,submitted:1,accepted:0,pending:1});
    expect(filter(query)).toMatchObject({visible:[],total:0,submitted:0,accepted:0,pending:0});
  }
});

it("keeps historical receipts addressable without increasing the current counts or falling back",()=>{
  const review=receiptReview({scope:"action",current:false,status:"submitted",hasQuestion:true,criteria:[{rubric:"Original"}],resultAvailable:true});
  const history={id:"previous",status:"submitted",revision:1,review};
  const filter=(selection:string)=>filterReviews([...rows,history],new URLSearchParams(selection));
  expect(filter("receipt=previous")).toMatchObject({visible:[history],total:1,submitted:0,accepted:0,pending:0});
  expect(filter("").visible).not.toContain(history);
  expect(filter("receipt=").visible).toHaveLength(0);
  expect(filter("receipt=unknown").visible).toHaveLength(0);
  expect(filter("receipt=previous&version=2").visible).toHaveLength(0);
});

it("restores the selected class round across review links without applying another queue's version or receipt",()=>{
  const context={course:"demo",task:"second",node:"sample"};
  const original={...context,group:"release-乙",version:"2",status:"none"};
  const roster=new URLSearchParams(original);
  const platform=new URLSearchParams(reviewScopeSearch(roster,"platform"));
  expect(Object.fromEntries(platform)).toMatchObject({...context,source:"platform"});
  for(const key of ["group","version","status"])expect(platform.has(key)).toBe(false);
  platform.set("version","platform-3");
  platform.set("receipt","old&attempt");
  const invited=new URLSearchParams(reviewScopeSearch(platform,"invited"));
  expect(invited.get("source")).toBe("invited");
  expect(invited.has("receipt")||invited.has("version")).toBe(false);
  const back=new URLSearchParams(reviewScopeSearch(invited,"class"));
  expect(Object.fromEntries(back)).toMatchObject(original);
  expect(back.has("source")||back.has("receipt")).toBe(false);
  const again=new URLSearchParams(reviewScopeSearch(back,"platform"));
  expect(Object.fromEntries(again)).toMatchObject({version:"platform-3",receipt:"old&attempt"});
  expect(filterReviews(rows,again).visible).toEqual([]);
});

it.each(["platform","class"])("A57 binds feedback to the exact %s task and original criterion",source=>page(async(host,render)=>{
  const id="receipt";
  const status="submitted";
  const review=receiptReview({scope:source==="platform"?"platform":"class",current:true,status,
    hasQuestion:true,criteria:source==="platform"?[{rubric:"Original"}]:["Original"],resultAvailable:true});
  const saved=vi.fn(async()=>{});
  send.mockResolvedValue({receipt:{id,status:"needs_revision",feedback:"Retry"}});
  api.mockResolvedValue({});
  const form=(actor:string)=>source==="platform"
    ? <PersonalGoalReview key={actor} actor={actor} submission={{review,resultId:"pending",courseRevision:"original",attemptId:id,learnerUserId:"learner",learnerName:"L",courseId:"c",
      assignmentId:"a",status,criteria:[{rubric:"Original"}]}} onSaved={saved}/>
    : <SubmissionGrade key={actor} actor={actor} entry={{review,releaseId:"original",submission:{id,status,runs:[]},versions:[],task:{acceptanceCriteria:["Original"]}} as unknown as ClassSubmission} onSaved={saved}/>;
  await render(form("teacher"));
  const change=async(el:HTMLSelectElement|HTMLTextAreaElement,value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value")!.set!.call(el,value);
    el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));
  });
  expect(host.querySelector("button")?.disabled).toBe(true);
  if(source==="class") {
    const gaps=host.querySelectorAll<HTMLAnchorElement>(".cw-review-gaps a");
    expect(Array.from(gaps,a=>a.textContent)).toEqual(["第 1 项判定","第 1 项依据","教师总评"]);
    await act(async()=>gaps[1].click());
    expect(document.activeElement).toBe(host.querySelector("textarea"));
  }
  await change(host.querySelector("select")!,"需修改");
  expect(host.querySelector("button")?.disabled).toBe(true);
  await change(host.querySelector("textarea")!,"Sample feedback");
  await render(form("other"));
  expect(host.querySelector("textarea")?.value).toBe("");
  await render(form("teacher"));
  expect(host.querySelector("textarea")?.value).toBe("Sample feedback");
  if(source==="class")await change(host.querySelectorAll("textarea")[1],"Retry");
  expect(host.querySelector(".cw-review-gaps a")).toBeNull();
  const save=()=>act(async()=>{
    const action=Array.from(host.querySelectorAll("button")).find(button=>button.textContent==="退回修改")!;
    action.click();
    if(source==="class")action.click();
  });
  const endpoint=source==="platform"?api:send;
  endpoint.mockClear();
  endpoint.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await save();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("未收到保存结果");
  expect(saved).not.toHaveBeenCalled();
  if(source==="class") expect(document.activeElement).toBe(host.querySelector("[role=alert]"));
  await save();
  expect(endpoint).toHaveBeenCalledTimes(2);
  const calls=endpoint.mock.calls;
  expect(calls[calls.length-1]).toEqual(calls[calls.length-2]);
  expect(saved).toHaveBeenCalledOnce();
  if(source==="platform")expect(JSON.parse(api.mock.calls[0][1].body)).toMatchObject({
    attemptId:id,resultId:"pending",courseRevision:"original",requestId:expect.any(String),
    judgments:[{index:0,rubric:"Original",passed:false,evidence:"Sample feedback"}],
  });
  else expect(send).toHaveBeenCalledWith("review",{id},{releaseId:"original",requestId:expect.any(String),feedback:"Retry",
    judgments:[{index:0,rubric:"Original",passed:false,evidence:"Sample feedback"}]});
}));
