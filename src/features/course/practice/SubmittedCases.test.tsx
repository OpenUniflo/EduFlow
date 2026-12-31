import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SubmittedCases } from "./SubmittedCases";

it("keeps run outputs attached by case identity, preserves unknown cases and does not render private criteria",()=>{
  const cases=[{id:"a",expected:"private"},{id:"b",expected:"secret"}];
  const rows=["old","b","a"].map((caseId,i)=>({
    caseId,name:"Case "+caseId,revision:2,runId:"run-"+i,output:[4,75,200][i],
  }));
  const html=renderToStaticMarkup(<SubmittedCases cases={cases} rows={rows}/>);
  expect(html).toMatch(/Case a.*200.*Case b.*75.*Case old.*4/);
  expect(html).not.toMatch(/private|secret/);
  expect(rows.map(row=>row.caseId)).toEqual(["old","b","a"]);
  expect(renderToStaticMarkup(<SubmittedCases rows={rows}/>)).toMatch(/Case old.*Case b.*Case a/);
});

it("uses the submitted edition's field titles without projecting any unsubmitted fields", () => {
  const rows = [{ caseId: "a", name: "A", runId: "run-1", revision: 3,
    output: { "/items/total": 0, visible: false, old: "Historical" } }];
  const outputSchema = { type: "object", properties: {
    items: { type: "object", properties: { total: { type: "integer", title: "记录量", unit: "件" } } },
    hidden: { type: "string", title: "Private comment", default: "not sent" },
    visible: { type: "boolean", title: "已核对" },
  } };
  const html = renderToStaticMarkup(<SubmittedCases rows={rows} outputSchema={outputSchema}/>);
  expect(html).toMatch(/记录量.*0 件.*已核对.*false.*old.*Historical/);
  expect(html).not.toMatch(/Private comment|not sent|items\/total/);
  expect(html).toMatch(/<details>.*运行凭证.*运行编号 run-1.*<\/details>/);
});
