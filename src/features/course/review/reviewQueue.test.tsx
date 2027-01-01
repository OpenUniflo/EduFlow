// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter,useSearchParams} from "react-router-dom";
import {expect,it,vi} from "vitest";
import {receiptReview} from "@/shared/learning/practiceLifecycle";
import {filterReviews,reviewDestination} from "./reviewQueue";
import {ReviewCounts,ReviewStatus} from "./ReviewControls";
import {HistoricalReview} from "./HistoricalReview";
import {SubmissionGrade} from "../classroom/SubmissionGrade";
import type {ClassSubmission} from "../classroom/SubmittedWorkflow";

const {read,send}=vi.hoisted(()=>({read:vi.fn(),send:vi.fn()}));
vi.mock("@/app/services/applicationServices",()=>({applicationServices:{learnerStateService:{getAssignmentSubmissionReview:read}}}));
vi.mock("../classroom/client",()=>({classRequest:send,observeClasswork:()=>()=>{},statusText:()=>""}));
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

it.each(["platform","invited"])("C01/C02 retires %s links without applying the wrong filters",source=>{
  const original={course:"demo",task:"second",node:"sample",group:"release-乙",version:"2",status:"none"};
  const roster=new URLSearchParams(original);
  expect(reviewDestination(roster)).toEqual({kind:"class"});
  const query=new URLSearchParams({source,version:"obsolete",course:"other",pending:"1"});
  expect(reviewDestination(query)).toEqual({kind:"redirect",search:""});
  query.set("classFilters",roster.toString());
  const back=reviewDestination(query);
  expect(back.kind).toBe("redirect");
  if(back.kind==="redirect")expect(Object.fromEntries(new URLSearchParams(back.search))).toEqual(original);
  query.set("receipt","old&attempt");
  expect(reviewDestination(query)).toEqual({kind:"history",attemptId:"old&attempt"});
  query.append("receipt","other");
  expect(reviewDestination(query)).toEqual({kind:"history",attemptId:""});
});

it("C01/C02 keeps authorized history read-only even when legacy permissions allow grading",()=>page(async(host,render)=>{
  read.mockResolvedValueOnce({submission:{attemptId:"old",response:{kind:"answer",text:"Original answer"},
    assignmentTitle:"Original assignment",review:{canGrade:true,canSupplement:true}}});
  await render(<HistoricalReview key="old" attemptId="old"/>);
  expect(read).toHaveBeenCalledWith("old");
  expect(host.textContent).toContain("Original answer");
  expect(host.textContent).not.toMatch(/可批阅|邀请|评审|可补充/);
  expect(host.querySelector("button,form,textarea,select")).toBeNull();
  read.mockResolvedValueOnce({submission:{attemptId:"other",response:{kind:"answer",text:"Wrong answer"}}});
  await render(<HistoricalReview key="second" attemptId="second"/>);
  expect(host.textContent).not.toContain("answer");
  expect(host.querySelector("[role=alert]")).not.toBeNull();
  read.mockRejectedValueOnce(Error("denied"));
  await render(<HistoricalReview key="denied" attemptId="denied"/>);
  expect(host.textContent).not.toContain("answer");
  expect(host.querySelector("[role=alert]")?.textContent).toContain("已无查看权限");
}));

it("C02 ignores a previous account's late response and shows only the withdrawal audit",()=>page(async(host,render)=>{
  let finish!: (data:unknown)=>void;
  read.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  await render(<HistoricalReview key="first" attemptId="old"/>);
  read.mockResolvedValueOnce({submission:{attemptId:"old",submittedAt:"2026-01-01",withdrawnAt:"2026-01-02"}});
  await render(<HistoricalReview key="second" attemptId="old"/>);
  await act(async()=>finish({submission:{attemptId:"old",response:{kind:"answer",text:"Previous answer"}}}));
  expect(host.textContent).toContain("撤回");
  expect(host.textContent).not.toContain("Previous answer");
  expect(host.querySelector("button,form,textarea,select")).toBeNull();
}));

it("A57 binds feedback to the exact class task and original criterion",()=>page(async(host,render)=>{
  const id="receipt";
  const status="submitted";
  const review=receiptReview({scope:"class",current:true,status,
    hasQuestion:true,criteria:["Original"],resultAvailable:true});
  const saved=vi.fn(async()=>{});
  send.mockResolvedValue({receipt:{id,status:"needs_revision",feedback:"Retry"}});
  const form=(actor:string)=><SubmissionGrade key={actor} actor={actor} entry={{review,releaseId:"original",submission:{id,status,runs:[]},versions:[],task:{acceptanceCriteria:["Original"]}} as unknown as ClassSubmission} onSaved={saved}/>;
  await render(form("teacher"));
  const change=async(el:HTMLSelectElement|HTMLTextAreaElement,value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value")!.set!.call(el,value);
    el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));
  });
  expect(host.querySelector("button")?.disabled).toBe(true);
  {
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
  await change(host.querySelectorAll("textarea")[1],"Retry");
  expect(host.querySelector(".cw-review-gaps a")).toBeNull();
  const save=()=>act(async()=>{
    const action=Array.from(host.querySelectorAll("button")).find(button=>button.textContent==="退回修改")!;
    action.click();
    action.click();
  });
  const endpoint=send;
  endpoint.mockClear();
  endpoint.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await save();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("未收到保存结果");
  expect(saved).not.toHaveBeenCalled();
   expect(document.activeElement).toBe(host.querySelector("[role=alert]"));
  await save();
  expect(endpoint).toHaveBeenCalledTimes(2);
  const calls=endpoint.mock.calls;
  expect(calls[calls.length-1]).toEqual(calls[calls.length-2]);
  expect(saved).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith("review",{id},{releaseId:"original",requestId:expect.any(String),feedback:"Retry",
    judgments:[{index:0,rubric:"Original",passed:false,evidence:"Sample feedback"}]});
}));
