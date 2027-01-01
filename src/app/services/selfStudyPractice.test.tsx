// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import {expect,it,vi} from "vitest";
import {PracticeObject} from "@/features/course/practice/PracticeObject";
import {samplePublicCourse, sampleGraph} from "@/demo/preview/classroom/catalog";

const {course,history,start}=vi.hoisted(()=>({course:vi.fn(),history:vi.fn(),start:vi.fn()}));
vi.mock("@/features/assistant/components/EduFlowAssistant",()=>({EduFlowAssistant:()=>null}));
vi.mock("@/app/services/applicationServices",()=>({
  applicationServices:{
    courseRepository:{getCourse:course},
    learnerStateService:{getAssignmentResult:history,startAssignment:start},
    knowledgeRepository:{getVisibleGraph:()=>sampleGraph},
    userKnowledgeRepository:{subscribe:()=>()=>{},getUserKnowledge:()=>sampleGraph.nodes.map(node=>({nodeId:node.id,status:"learned"}))},
    learningProgressRepository:{subscribe:()=>()=>{},getCourseState:()=>({assignmentStates:{},materialStates:{}})},
    microLearningRepository:{listPathsForKnowledge:()=>[],getPath:()=>undefined},
  },
  refreshLearnerState:async()=>{},
}));

it.each(["standard","personal"])("C01/C02 opens %s practice without a preview provider or submission controls",async courseType=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const session={role:"student" as const,userId:"student",name:"Sample",email:"sample@example.test",createdAt:"2026-01-01",capabilities:[]};
  const host=document.body.appendChild(document.createElement("div"));
  const root=createRoot(host);
  const {id:assignmentId,courseId}=samplePublicCourse.assignments[0];
  course.mockReturnValue({...samplePublicCourse,course:{...samplePublicCourse.course,courseType}});
  history.mockResolvedValue({result:null,history:[{attemptId:"previous",attemptNumber:1,submittedAt:"2026-01-01",outcome:"pending"}]});
  start.mockResolvedValue({status:"started"});
  try {
    const show=async(key:string)=>act(async()=>root.render(<MemoryRouter key={key} initialEntries={["/?source=invited&repeatAttemptId=previous"]}>
      <PracticeObject session={session} courseId={courseId} assignmentId={assignmentId} size="immersive"/>
    </MemoryRouter>));
    await show("first");
    expect(host.textContent).toContain("无需提交");
    expect(host.querySelector("a[href*='attemptId=previous']")).not.toBeNull();
    expect([...host.querySelectorAll("button")].map(b=>b.textContent).join(" ")).not.toMatch(/提交|撤回|评审|转交|批阅|再交/);
    expect(start).not.toHaveBeenCalled();
    const input=host.querySelector("textarea")!;
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(input,"practice note");
      input.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await show("revisit");
    expect(host.querySelector("textarea")?.value).toBe("practice note");
  }finally{
    await act(async()=>root.unmount());
    host.remove();sessionStorage.clear();vi.unstubAllGlobals();vi.clearAllMocks();
  }
});
