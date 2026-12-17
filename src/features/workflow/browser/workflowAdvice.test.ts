import { describe, expect, it } from "vitest";
import { adviceFailure, adviceEvidence, parseAdvice, type Evidence } from "./workflowAdvice";
import { publicTask } from "@/features/course/classroom/assessment";
import type { PracticeTask } from "@/features/course/classroom/model";

describe("workflow feedback",()=>{
  const definition={
    inputSchema:{properties:{file:{default:"source data"}}},
    nodes:[{id:"n",label:"Read",type:"core.llm",config:{prompt:{
      messages:[{content:[{type:"text",text:"Describe the output"},{type:"text",text:"private-key-value"},{type:"param",name:"items"}]}]
    }}}],
    transitions:[]
  } as unknown as Evidence["definition"];
  it("sends only structure and reviewed instructions",()=>{
    const summary=adviceEvidence({definition,steps:[{nodeId:"n",status:"success"}],status:"success",
      output:{table:[{value:"row contents",detail:"source data"}]}},["private-key-value"]);
    expect(summary).toContain("Describe the output");
    expect(JSON.parse(summary).nodes[0].variables).toEqual(["items"]);
    expect(summary).not.toMatch(/source data|row contents|private-key-value/);
    expect(JSON.parse(summary).output.table).toEqual({type:"array"});
    expect(summary).not.toContain("textLength");
  });
  it("keeps generated figures out of qualitative advice",()=>{
    const data={overview:"对照差异为 10",strengths:["覆盖 ６０ 项","规则清晰"],suggestions:[{action:"命中 97%"},{action:"尝试对照实验"}]};
    const result=parseAdvice(JSON.stringify(data),definition,[]);
    expect(result.overview).not.toContain("10");
    expect(result.strengths).toEqual(["规则清晰"]);
    expect(result.suggestions).toEqual([{action:"尝试对照实验"}]);
  });
  it("preserves complete safe templates, order, roles and placeholders beyond old limits",()=>{
    const system=[519,520,521,1081,31000].map(n=>({type:"text",text:"规".repeat(n)+"第八条"}));
    const messages=[{role:"assistant",content:[{type:"param",name:"batch",format:"json"},{type:"text",text:"请核对"}]}];
    const doc={...definition,nodes:[{...definition.nodes[0],config:{prompt:{system,messages}}}]} as unknown as Evidence["definition"];
    const data=JSON.parse(adviceEvidence({definition:doc,steps:[],status:"success",output:{diff:[]}},[]));
    expect(data.nodes[0].instructions).toEqual([{role:"system",content:system},...messages]);
    expect(data.output.diff).toEqual({type:"array"});
  });
  it("validates the entire response before selecting three highlights",()=>{
    const strengths=["甲","乙","丙","丁"];
    const data={overview:"概述",strengths,suggestions:strengths.map(action=>({action}))};
    const read=()=>parseAdvice(JSON.stringify(data),definition,["private-value"]);
    expect(read().strengths).toEqual(strengths.slice(0,3));
    expect(read().suggestions).toEqual(data.suggestions.slice(0,3));
    data.strengths[3]="private-value";
    expect(read).toThrow();
  });
  it("allows no recommendations or a non-localised action",()=>{
    for(const suggestions of [[],[{action:"试着比较两次结果"}]]){
      const answer={overview:"完成",strengths:[],suggestions};
      expect(parseAdvice(JSON.stringify(answer),definition,[])).toEqual(answer);
    }
  });
  it("explains capacity failures without echoing the provider payload",()=>{
    expect(adviceFailure(new Error("context_length_exceeded: sensitive"))).toContain("上下文");
    expect(adviceFailure({statusCode:413})).toContain("容量");
    expect(adviceFailure(new Error("sensitive"))).not.toContain("sensitive");
  });
  it("rejects unknown targets and sensitive feedback and strips score fields",()=>{
    const data={overview:"ok",strengths:[],score:91,suggestions:[{nodeId:"n",issue:"missing",action:"check"}]};
    const read=()=>parseAdvice(JSON.stringify(data),definition,["hidden"]);
    expect(read()).not.toHaveProperty("score");
    data.suggestions[0].nodeId="missing";
    expect(read).toThrow();
    data.suggestions[0].nodeId="n";
    data.overview="hidden";
    expect(read).toThrow();
  });
  it("keeps criteria without grades or answer keys on old releases",()=>{
    const task={cases:[{id:"x",input:{},expected:"private"}], rubric:{source:"preset",criteria:[
      {id:"one",name:"Format",description:"A table",maxScore:100}
    ]}} as unknown as PracticeTask;
    const read=publicTask(task);
    expect(read.guidance?.criteria).toEqual([{id:"one",name:"Format",description:"A table"}]);
    expect(read).not.toHaveProperty("rubric");
    expect(read.cases[0]).not.toHaveProperty("expected");
    expect(task.rubric).toBeDefined();
  });
});
