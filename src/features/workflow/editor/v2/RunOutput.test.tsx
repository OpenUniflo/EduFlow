import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readableAnswer, ReadableRunOutput, ToolStepOutput, FinalRunResult, presentRunResult } from "./RunOutput";

it("shows actual tool values and correlates their source by call identity without executing HTML", () => {
  const html = renderToStaticMarkup(<ToolStepOutput step={{stepId:"s",runId:"r",nodeId:"n",invocation:1,attempt:1,status:"completed",input:{toolCalls:[{id:"c",name:"registered_tool"}]},output:{toolMessages:[{id:"m",toolCallId:"c",content:[{type:"text",text:JSON.stringify({total:128,currency:"CNY",note:"<script>alert(1)</script>"})}]}]}}}/>);
  expect(html).toContain("registered_tool"); expect(html).toContain("第 1 次调用"); expect(html).toContain("输入摘要"); expect(html).toContain("128"); expect(html).toContain("CNY"); expect(html).toContain("&lt;script&gt;"); expect(html).not.toContain("<script>");
});
it("shows the latest assistant reply directly while retaining safe rendering",()=>{
  const value={answer:{messages:[{role:"user",content:[{type:"text",text:"question"}]},{role:"assistant",content:[{type:"text",text:"earlier"}]},{role:"assistant",content:[{type:"text",text:"<script>latest reply</script>"}]}]}};
  expect(readableAnswer(value)).toBe("<script>latest reply</script>");
  const html=renderToStaticMarkup(<ReadableRunOutput value={value} text=""/>);
  expect(html).toContain("&lt;script&gt;latest reply");expect(html).not.toContain("<script>");
  expect(readableAnswer({arbitrary:"raw data"})).toBeUndefined();
});

describe("workflow final result presentation", () => {
  const base = { status: "success", statusText: "已完成", value: { answer: "结论", summary: { total: 2 }, status: false } };

  it("keeps historical answer detection and supports a different explicitly mapped conclusion", () => {
    expect(presentRunResult(base).text).toBe("结论");
    expect(presentRunResult({
      ...base,
      value: { ...base.value, translated: "自定义的结论字段" },
      presentation: { mode: "text", field: "translated" },
    }).text).toBe("自定义的结论字段");
    expect(presentRunResult({ ...base, presentation: { mode: "text", field: "summary" } }).text)
      .toBe("本次运行没有返回所选结论。");
  });

  it("keeps the configured field order and labels in the display and clipboard", () => {
    const result = presentRunResult({
      ...base,
      presentation: { mode: "fields", fields: ["status", "summary"] },
      schema: { type: "object", properties: { status: { title: "是否通过" }, summary: { title: "统计" } } },
    });
    expect(result.text).toBe("是否通过：否\n统计：total：2");
    const html = renderToStaticMarkup(<FinalRunResult result={result}/>);
    expect(html.indexOf("是否通过")).toBeLessThan(html.indexOf("统计"));
    expect(html).not.toContain("结论");
  });

  it("shows status-only results and avoids treating partial state as a failed run's conclusion", () => {
    expect(presentRunResult({ ...base, presentation: { mode: "status" } }).text).toBe("已完成");
    expect(presentRunResult({ ...base, status: "failed", statusText: "执行失败" }).text).toBe("执行失败");
    expect(presentRunResult({ ...base, value: {} }).text).toBe("已完成");
  });
});

it("renders 120 top-level records with a compact preview and a complete copy",()=>{
  const value=Array.from({length:120},(_,i)=>({id:i+1, text:"测试"}));
  const result=presentRunResult({value,status:"success",statusText:"完成"});
  expect(result.text).toContain("id：120");
  expect(result.preview).toContain("120 条");
  const html=renderToStaticMarkup(<FinalRunResult result={result}/>);
  expect(html).toContain("数据表 · 120 条");
  expect(html.match(/<tr>/g)).toHaveLength(21);
  expect(html).toContain("跳转页码");
  expect(html).toContain("全部 CSV");
});

it("keeps identical headers and copied text after snapshot storage reorders keys", () => {
  const rows = [{ name: "First", rank: 2, details: "Longer descriptive text" }, { name: "Second", rank: 1, details: "Short" }];
  const render = (items: typeof rows) => {
    const result = presentRunResult({value:{ items },status:"success",statusText:"完成",presentation:{mode:"table",field:"items"}});
    return [result.text, renderToStaticMarkup(<FinalRunResult result={result}/>)];
  };
  const before = render(rows);
  expect(render(rows.map(({ rank, details, name }) => ({ details, rank, name })))).toEqual(before);
  expect(before[0]).toContain("name：First\nrank：2\ndetails：");
});

describe("final dispatch results",()=>{
  const reply=(id:string,text:string)=>({id:"msg-"+id,role:"tool",name:"convert",toolCallId:id,content:[{type:"text",text:JSON.stringify(text)}]});
  const messages=[reply("b","second <script>"),reply("a","费用,金额\n交通费,36\n办公费,58")];
  const step={stepId:"s",nodeId:"tool",runId:"r",status:"success",invocation:1,attempt:1,
    input:{toolCalls:[{id:"a",name:"convert"},{id:"b",name:"convert"}]},output:{toolMessages:messages}};
  const render=(values=messages,steps=[step])=>renderToStaticMarkup(<FinalRunResult steps={steps} result={presentRunResult({
    status:"success",statusText:"完成",value:{results:values}
  })}/>);
  it("projects a CSV envelope from an explicitly structured output",()=>{
    const csv="项目,金额\r\n交通费,36\r\n办公费,58";
    const item=reply("a","");
    item.content[0].text=JSON.stringify({columns:["项目","金额"],rows:2,csv});
    const dispatch={...step,input:{toolCalls:step.input.toolCalls.slice(0,1)},output:{toolMessages:[item]}};
    const result=presentRunResult({status:"success",statusText:"完成",value:{chosen:[item]},
      presentation:{mode:"structured",field:"chosen"}});
    const html=renderToStaticMarkup(<FinalRunResult steps={[dispatch]} result={result}/>);
    expect(html).toContain("实际返回");
    expect(html).toContain("办公费,58");
    expect(html).not.toContain("toolCallId");
  });
  it("matches selected replies by identity, preserves order and escapes text",()=>{
    const html=render();
    expect(html).toContain("交通费");
    expect(html).toContain("second &lt;script&gt;");
    expect(html.indexOf("交通费")).toBeLessThan(html.indexOf("second"));
    expect(html).not.toContain("<script>");
  });
  it("never substitutes intermediate results or infers tool provenance from a generic array",()=>{
    expect(render(messages,[])).not.toContain("实际返回");
    expect(render([reply("a","changed")])).not.toContain("交通费");
    expect(render([reply("b","second <script>")])).not.toContain("交通费");
    expect(render([reply("","missing")])).not.toContain("实际返回");
  });
});
