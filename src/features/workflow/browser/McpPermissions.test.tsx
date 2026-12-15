import {describe,expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {McpPermissions,batchTools} from "./McpPermissions";
import {readBrowserMcpMarket} from "./browserMcpCatalog";

describe("MCP permissions",()=>{
 it("keeps hidden selections across pages and never duplicates matches",()=>{
  const all=Array.from({length:65},(_,i)=>String(i));
  const scope=all.filter((_,i)=>i%2===1);
  const current=all.slice(0,27);
  const joined=batchTools(current,scope,true);
  expect(joined).toHaveLength(46);
  expect(batchTools(joined,scope,false)).toEqual(current.filter(n=>!scope.includes(n)));
  expect(batchTools(joined,all,false)).toEqual([]);
  expect(batchTools(current,all,true)).toEqual(all);
  expect(current).toHaveLength(27);
 });
 it("limits guided authorization to the requested operation even outside the first page",()=>{
   const tools=Array.from({length:65},(_,i)=>({
     externalName:"op"+i,name:"Tool "+i,description:undefined,inputSchema:{},outputSchema:{},
     destructive:false,readOnly:false,unknownPermission:true,
   }));
   const render=(operation:string)=>renderToStaticMarkup(
     <McpPermissions tools={tools} selected={[]} change={vi.fn()} locked={false} busy={false} operation={operation}/>
   );
   const html=render("op64");
   expect(html).toContain("Tool 64");
   expect(html).toContain("权限未知");
   expect(html).not.toMatch(/Tool 0|全选|下一页/);
   expect(render("missing")).toContain("此连接未提供");
   expect(render("missing")).not.toContain("查看全部工具");
 });
 it("filters authorization before counting and paging an entire catalog",async()=>{
   const items=Array.from({length:65},(_,i)=>({id:String(i),category:"test",authHint:i%2?"none":"oauth",title:"Service"}));
   vi.stubGlobal("fetch",async()=>({ok:true,json:async()=>({items,categories:[],updatedAt:"today",total:65})}));
   try {
    const page=await readBrowserMcpMarket({auth:"none",q:"service",category:"test",limit:10,page:4});
    expect(page.total).toBe(32);
    expect(page.items.map(t=>t.id)).toEqual(["61","63"]);
    expect(page.hasMore).toBe(false);
   }finally{vi.unstubAllGlobals()}
 });
});
