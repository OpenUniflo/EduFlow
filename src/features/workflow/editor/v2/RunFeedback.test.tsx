import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunDock, RunTabs } from "./WorkflowWorkspace";
import { RunFeedback, runTime, savedResultView, type SavedRunOutput } from "./RunFeedback";
import { runUsage } from "../../domain/v2/runUsage";
import type { WorkflowDefinitionV2, WorkflowStepV2 } from "../../domain/v2/types";

describe("common run feedback", () => {
  const definition = { revision: 3, nodes: [{ id: "n", type: "core.llm" }] } as WorkflowDefinitionV2;
  const saved = { runId: "x", document: { definition }, startedAt: "2026-01-01T00:00:00Z",
    finishedAt: "2026-01-01T00:00:01Z", steps: [], references: [], output: "demo" } as unknown as SavedRunOutput;
  const record = savedResultView(saved);
  it("keeps the same actions and tabs when collapsed", () => {
    for (const collapsed of [true,false]) {
      const html = renderToStaticMarkup(<RunDock status="运行成功" success preview="摘要" collapsed={collapsed}
        toggle={()=>{}} inspect={()=>{}} action={null}>内容</RunDock>);
      expect(html).toContain("查看详情");
      expect(html).toContain(">改进建议<");
    }
    expect(renderToStaticMarkup(<RunTabs value="review" select={()=>{}}/>)).toMatch(/运行结果.*执行过程.*>改进建议</);
  });
  it("keeps the same order without exposing retained inputs", () => {
    for (const inputLocked of [true,false]) {
      const html = renderToStaticMarkup(<RunFeedback record={record} source="上次运行结果" status="运行成功"
        result={{text:"demo",preview:"demo"}} loading={false} detail steps={[]} definition={definition}
        references={[]} inputLocked={inputLocked} currentRevision={3} onCopy={()=>{}}
        environment="环境" actions="重新运行"/>);
      expect(html).toMatch(/最终输出.*demo.*执行步骤.*启动输入快照.*不可用.*用量明细.*执行环境与运行版本.*重新运行/);
      expect(html).not.toContain("undefined");
    }
  });
  it("distinguishes missing receipts and time from real zeroes", () => {
    expect(runTime(record)).toBe("1.0 秒");
    expect(runTime({})).toBeNull();
    expect(runTime({...record, finishedAt:record.startedAt})).toBe("0 毫秒");
    const steps = [{nodeId:"n"}, {nodeId:"n",modelUsage:{totalTokens:0}}] as WorkflowStepV2[];
    expect(runUsage(steps, definition, [])).toEqual({calls:2,tokens:0,missingReceipts:1});
  });
});

it("keeps the shared run title, controls and table in the read-only snapshot", async () => {
  const {RunDetailsPanel} = await import("./RunDetailsPanel");
  const {presentRunResult} = await import("./RunOutput");
  const output = {records: Array.from({length:120},(_,i)=>({index:i+1}))};
  const result = presentRunResult({value:output,status:"success",statusText:"已完成"});
  const record = savedResultView({runId:"r",startedAt:"2026-01-01T00:00:00Z",
    finishedAt:"2026-01-01T00:00:01Z",document:{definition:{revision:3}},output,steps:[],references:[]} as unknown as SavedRunOutput);
  const html=renderToStaticMarkup(<RunDetailsPanel select={()=>{}} page="output">
    <RunFeedback record={record} source="提交快照" status="运行成功" result={result}
      loading={false} detail steps={[]} references={[]} inputLocked currentRevision={5}
      onCopy={()=>{}} environment={null} actions={null}/>
  </RunDetailsPanel>);
  expect(html).toMatch(/运行详情.*放大运行详情.*运行结果.*执行过程.*改进建议.*提交快照.*工作流 v3.*数据表 · 120 条.*跳转页码.*下载 JSON/s);
  expect(html).not.toMatch(/<button[^>]*>[^<]*重新运行/);
});
