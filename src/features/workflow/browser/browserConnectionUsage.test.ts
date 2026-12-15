import { describe, expect, it } from "vitest";
import { createNodeV2, createWorkflowV2, createEditorV2 } from "../domain/v2/factory";
import type { AccountData } from "./BrowserWorkflowApi";
import { applyGetQuery } from "./browserTools";
import { connectionUsage } from "./browserConnectionUsage";
import type { BrowserToolConnection } from "./browserToolTypes";
import { runBrowserScript } from "./browserScript";
import { executeBrowserNodeTest } from "./executeBrowserWorkflow";

const connection: BrowserToolConnection = {id:"test",version:1,kind:"http",url:"https://example.test",
  title:"Example",auth:"none",method:"GET",transport:"direct",tools:[]};
function sample() {
  const definition={...createWorkflowV2("测试"),workflowId:"child",revision:1};
  const node=createNodeV2("core.tool","query");
  node.label="查询";
  node.config={toolRef:"browser:test:1:http",contractDigest:"digest"};
  node.writes={};
  definition.nodes.push(node);
  return {node, definition};
}

describe("local connection lifecycle",()=>{
  it("omits only optional empty GET values and supports intentional blanks",()=>{
    const url=new URL("https://example.test/api?lang=zh");
    applyGetQuery(url,{q:"sample",extra:"",required:"",nil:null,flag:false,count:0},{required:["required"]});
    expect(url.search).toBe("?lang=zh&q=sample&required=&flag=false&count=0");
    applyGetQuery(url,{extra:""},{},true);
    expect(url.searchParams.get("extra")).toBe("");
  });
  it("checks the exact version, including unsaved edits and authorized tools",()=>{
    const {definition,node}=sample();
    expect(connectionUsage(undefined,connection,definition)).toEqual(["测试 › 查询"]);
    expect(connectionUsage(undefined,{...connection,version:2},definition)).toEqual([]);
    node.type="core.tool_dispatch";
    node.config={allowedToolRefs:["browser:test:1:read"]};
    expect(connectionUsage(undefined,connection,definition)).toHaveLength(1);
  });
  it("protects pinned children without permanently locking unreferenced history",()=>{
    const {definition}=sample();
    const root=createWorkflowV2("父流程");
    const child=createNodeV2("core.subgraph","child");
    child.config={workflowRef:{workflowId:definition.workflowId,revision:definition.revision},environmentRef:"browser",stateMode:"independent"};
    root.nodes.push(child);
    const older={definition,editor:createEditorV2(definition)};
    const data:AccountData={documents:{[definition.workflowId]:{
      document:{...older,definition:{...definition,revision:definition.revision+1,nodes:[]}},
      previous:[older],updatedAt:"",createdAt:""
    }},runs:{}};
    expect(connectionUsage(data,connection)).toEqual([]);
    expect(connectionUsage(data,connection,root)).toEqual(["父流程 › 测试 › 查询"]);
  });
  it("requires a nonempty result only when configured and preserves valid falsy output",async()=>{
    const {definition,node}=sample();
    node.config.expectedField="nested.value";
    const tool={ref:String(node.config.toolRef),name:"example",contractDigest:"digest",inputSchema:{type:"object"},declaredReadOnly:true};
    const test=(value:boolean|number|string[])=>executeBrowserNodeTest(definition,node.id,{},{},{},true,
      new AbortController().signal,{tools:[tool],executeTool: async()=>({result:{nested:{value}}})});
    await expect(test([])).rejects.toThrow("没有结果");
    await expect(test(false)).resolves.toMatchObject({output:{result:{nested:{value:false}}}});
    await expect(test(0)).resolves.toMatchObject({output:{result:{nested:{value:0}}}});
  });
});

describe("script diagnostics",()=>{
  const run=(body:string)=>runBrowserScript("function process(input){"+body+"}",{value:"sensitive"},{},new AbortController().signal);
  it("shows literal guidance without leaking dynamic data or keys",async()=>{
    await expect(run("throw Error('没有有效结果，请检查输入。')")).rejects.toThrow("没有有效结果");
    await expect(run("throw Error(input.value)")).rejects.toThrow("函数执行失败");
    await expect(run("throw Error('API Key: sensitive')")).rejects.toThrow("函数执行失败");
    await expect(run("if(")).rejects.toThrow("语法错误");
  });
  it("identifies an interrupted infinite loop",async()=>{
    await expect(run("while(true){}")).rejects.toThrow("超时");
  });
});
