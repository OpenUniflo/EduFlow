import { readReleaseHeaders } from "../../plan-c/read-release.mjs";
import {mkdirSync as ensureWorkflowArtifacts} from "node:fs";
ensureWorkflowArtifacts("artifacts/workflow/acceptance/evidence",{recursive:true});
ensureWorkflowArtifacts("artifacts/workflow/acceptance/reports",{recursive:true});
// Local-only preparation through ordinary authenticated APIs. No resets or model calls.
import {createClient} from '@supabase/supabase-js';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
process.loadEnvFile('.env.local');
const target=new URL(process.env.SUPABASE_URL);
if(!['127.0.0.1','localhost'].includes(target.hostname)||target.port!=='54321')throw Error('Local Supabase only');
const baseURL='http://127.0.0.1:5173';
const {headers:releaseHeaders,paths} = await readReleaseHeaders(true);
const auth=createClient(target.href,process.env.VITE_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false}});
const login=await auth.auth.signInWithPassword({email:process.env.LOCAL_STUDENT_EMAIL,password:process.env.LOCAL_STUDENT_PASSWORD});
if(login.error)throw Error('Local learner login failed');
async function api(query,method='GET',body){const r=await fetch(baseURL+paths.workflows+query,{redirect:"error",method,headers:{...releaseHeaders, Authorization:'Bearer '+login.data.session.access_token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const d=await r.json();if(!r.ok)throw Error('API '+r.status+' '+(d.error?.code??'FAILED'));return d;}
const capability=await api('resource=capabilities');
const out='artifacts/workflow/acceptance/evidence/workflow-manual-demo-20261020.json';
const report=existsSync(out)?JSON.parse(readFileSync(out)): {date:'2026-10-20',environment:'Local',url:baseURL,account:process.env.LOCAL_STUDENT_EMAIL,ownerId:login.data.user.id,executorDigest:capability.dependencyManifest.executorDigest,automaticModelCalls:0,created:[],references:[]};
if(report.ownerId!==login.data.user.id)throw Error('Manifest owner changed; preserve previous examples');
const save=()=>writeFileSync(out,JSON.stringify(report,null,2)+'\n');
const obj=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false}),lit=value=>({source:'literal',value}),state=key=>({source:'state',pointer:'/'+key,onMissing:{mode:'error'}}),input=key=>({source:'input',pointer:'/'+key,onMissing:{mode:'error'}});
const n=(id,type,config={},inputs={},writes={},label=id)=>({id,label,type,typeVersion:1,config,inputs,writes}),edge=(from,to,outlet='next')=>({id:from+'-'+outlet+'-'+to,from,to,outlet});
const policy={timeoutMs:120000,nodeTimeoutMs:30000,maxNodeExecutions:100,maxToolCalls:10,maxInputBytes:65536,maxStateBytes:1048576,maxEventBytes:65536,maxOutputTokens:512,maxAttempts:1,authoring:{checkpoint:'superstep',recursionLimit:50,waitTimeoutMs:86400000}};
function base(name,fields={total:{type:'number'}},initial={total:0}){return{schemaVersion:'2.0',workflowId:'',revision:0,name,description:'2026-10-20 Local 人工演示准备；真实运行，不调用前端模拟。',inputSchema:obj({}),outputSchema:obj(fields),state:{schema:obj(fields),initial,inputBindings:{},reducers:{}},entryNodeId:'start',nodes:[],transitions:[],outputBindings:Object.fromEntries(Object.keys(fields).map(k=>[k,state(k)])),policy:structuredClone(policy),requiredCapabilities:[]};}
async function create(key,definition,metadata={}){
 let row=report.created.find(x=>x.key===key);
 if(row?.workflowId){await api('resource=definitions&id='+row.workflowId);return row;}
 if(!row){row={key,name:definition.name,creationId:randomUUID(),...metadata};report.created.push(row);save();}
 const editor={schemaVersion:1,workflowId:'',editorRevision:0,definitionRevision:0,nodes:Object.fromEntries(definition.nodes.map((node,i)=>[node.id,{x:60+i*290,y:180}])),edges:{}};
 function childEditors(graph,path=[]){for(const node of graph.nodes){if(node.type==='core.subgraph'){const p=[...path,node.id];editor.graphs??={};editor.graphs[JSON.stringify(p)]={nodes:Object.fromEntries(node.config.graph.nodes.map((n,i)=>[n.id,{x:60+i*290,y:160}])),edges:{}};childEditors(node.config.graph,p);}}}childEditors(definition);
 const saved=await api('resource=definitions','POST',{definition,editor,creationId:row.creationId});Object.assign(row,saved,{url:baseURL+'/workflows/'+saved.workflowId});save();return row;
}
const references=[['expense','d5de21f1-9ba5-4b9f-b181-b22f77a147db'],['parallel','a13d878d-1831-4fd2-83a7-74673c94e364'],['send','2241715a-10d9-4a6f-878a-08cd364c8f4a'],['waits','54007e48-10f4-4ea2-afbc-928f3ad3945f'],['cache','689fc908-67f8-419b-a399-bebb95344c9d'],['retry','8751c2f3-ef42-40ab-ad68-d1041074c7f1'],['code-waits','e9335a0c-f9ce-4c2b-8c22-66126a46767d'],['rounds','35a9527a-0e4e-460e-b710-6891ff117db7'],['memory','2eae0d26-5818-4bba-89b3-2972fab85ef9'],['history','c20330b0-9616-4a6c-9d73-ae79c76f2d8a']];
for(const[key,id]of references){const d=await api('resource=definitions&id='+id);const row={key,workflowId:id,revision:d.definition.revision,name:d.definition.name,url:baseURL+'/workflows/'+id,environmentRef:'local'};report.references=report.references.filter(x=>x.key!==key);report.references.push(row);save();}
const model=structuredClone(JSON.parse(readFileSync('content-snapshots/workflow-scenarios/parallel-model-reference.json')).definition);
function setModelOutputLimit(graph, limit) {
 for (const node of graph.nodes) {
  if (node.type === 'core.llm') node.config.modelParameters = { ...node.config.modelParameters, maxOutputTokens: limit };
  if (node.type === 'core.subgraph' && node.config.graph) setModelOutputLimit(node.config.graph, limit);
 }
}
setModelOutputLimit(model,512);
Object.assign(model,{workflowId:'',revision:0,name:'人工演示 · 两层子图与真实模型',description:'Local DeepSeek 两次真实调用；每次请求cap512、显式thinking.disabled。成本与风险各一句，Send进入两层子图并汇合。'});
await create('real-model',model,{environmentRef:'local',modelCallsPerRun:2});
const shortModel=structuredClone(model);shortModel.name='人工演示 · 模型截断拒绝（可选计费）';shortModel.description='可选负向用例：各模型节点输出上限为 1，用真实模型验证length明确失败；每次至多两次真实调用，不自动重试。';setModelOutputLimit(shortModel,1);await create('model-truncation',shortModel,{environmentRef:'local',modelCallsPerRun:2,optional:true});
const code=base('人工演示 · 函数编辑与版本发布');code.inputSchema=obj({left:{type:'number',title:'左数'},right:{type:'number',title:'右数'}});code.nodes=[n('start','core.start',{},{},{},'开始'),n('calculate','core.function',{implementation:'code',language:'python',code:'def process(input, context):\n    return {"value": input["left"] + input["right"]}',inputSchema:code.inputSchema,outputSchema:obj({value:{type:'number'}})},{left:input('left'),right:input('right')},{total:'/value'},'自定义加法'),n('end','core.end',{},{},{},'结束')];code.transitions=[edge('start','calculate'),edge('calculate','end')];await create('function',code);
const loop=base('人工演示 · 条件分支与有界循环',{total:{type:'number'},limit:{type:'integer',minimum:0,maximum:10}},{total:0,limit:3});loop.inputSchema=obj({limit:{type:'integer',title:'累计到几',minimum:0,maximum:10}});loop.state.inputBindings={limit:input('limit')};loop.nodes=[n('start','core.start',{},{},{},'开始'),n('route','core.router',{cases:[{id:'again',priority:1,predicate:{op:'lt',left:state('total'),right:state('limit')}}],defaultOutlet:'done'},{},{},'是否继续累计'),n('increment','core.transform',{operationRef:'core.add',operationVersion:1},{left:state('total'),right:lit(1)},{total:'/value'},'每次增加一'),n('end','core.end',{},{},{},'结束')];loop.transitions=[edge('start','route'),edge('route','increment','again'),edge('increment','route'),edge('route','end','done')];await create('loop',loop);
const cmd=base('人工演示 · Command与静态分支',{a:{type:'number'},b:{type:'number'},total:{type:'number'}},{a:0,b:0,total:0});cmd.nodes=[n('start','core.start',{},{},{},'开始'),n('dispatch','core.transform',{operationRef:'core.identity',operationVersion:1,authoring:{command:{enabled:true,destinations:['b'],graph:'current',update:{}}}},{value:lit(0)},{},'静态加动态分发'),n('a','core.transform',{operationRef:'core.identity',operationVersion:1},{value:lit(3)},{a:'/value'},'静态分支三'),n('b','core.transform',{operationRef:'core.identity',operationVersion:1},{value:lit(7)},{b:'/value'},'Command分支七'),n('join','control.join',{waitFor:['a','b'],strategy:'all'},{},{},'等待两路'),n('sum','core.transform',{operationRef:'core.add',operationVersion:1},{left:state('a'),right:state('b')},{total:'/value'},'相加'),n('end','core.end',{},{},{},'结束')];cmd.transitions=[edge('start','dispatch'),edge('dispatch','a'),edge('a','join'),edge('b','join'),edge('join','sum'),edge('sum','end')];await create('command',cmd);
const overwrite=base('人工演示 · Reducer与显式覆盖',{results:{type:'array',items:{type:'number'}}},{results:[0]});overwrite.state.reducers.results={name:'append',version:1};overwrite.nodes=[n('start','core.start',{},{},{},'开始'),n('append','core.transform',{operationRef:'core.identity',operationVersion:1},{value:lit([1])},{results:'/value'},'追加一'),n('replace','core.transform',{operationRef:'core.identity',operationVersion:1,authoring:{overwrite:['results']}},{value:lit([9])},{results:'/value'},'显式覆盖为九'),n('end','core.end',{},{},{},'结束')];overwrite.transitions=[edge('start','append'),edge('append','replace'),edge('replace','end')];await create('overwrite',overwrite);
const debug=structuredClone((await api('resource=definitions&id='+references.find(x=>x[0]==='parallel')[1])).definition);Object.assign(debug,{workflowId:'',revision:0,name:'人工演示 · 汇总前调试断点'});debug.policy.authoring={...policy.authoring,interruptBefore:['sum']};await create('debug',debug);
const recovery=base('人工演示 · Worker失联恢复（可选运维）');recovery.nodes=[n('start','core.start',{},{},{},'开始'),n('slow','core.function',{implementation:'code',language:'python',code:'import time\ndef process(input, context):\n    time.sleep(15)\n    return {"value": 7}',authoring:{retry:{maxAttempts:2,retryOn:[],intervalMs:0}}},{},{total:'/value'},'十五秒纯计算'),n('end','core.end',{},{},{},'结束')];recovery.transitions=[edge('start','slow'),edge('slow','end')];await create('worker-recovery',recovery,{optional:true});
await api('resource=tools&op=discover','POST',{environmentRef:'local',connectorRef:'everything'});
const tools=await api('resource=tools&environmentRef=local');
for(const[key,ref,name,args]of [['http','order_lookup','人工演示 · HTTP订单读取',{orderId:'A1001'}],['mcp',null,'人工演示 · MCP回声读取',{message:'manual-demo'}]]){
 const t=key==='mcp'?tools.items.find(x=>x.connectorRef==='everything'&&x.name==='echo'):tools.items.find(x=>x.ref===ref);if(!t)throw Error('Required Local tool missing: '+key);
 const d=base(name,{result:{type:'object'}},{result:{}});d.nodes=[n('start','core.start',{},{},{},'开始'),{...n('call','core.tool',{toolRef:t.ref,contractDigest:t.contractDigest},Object.fromEntries(Object.entries(args).map(([name,value])=>[name,lit(value)])),{result:'/result'},key==='mcp'?'调用MCP echo':'读取订单A1001'),typeVersion:2},n('end','core.end',{},{},{},'结束')];d.transitions=[edge('start','call'),edge('call','end')];await create(key,d,{toolRef:t.ref});
}
for(const row of [...report.references,...report.created]){const v=await api('resource=validate','POST',{workflowId:row.workflowId,revision:row.revision,environmentRef:'local'});row.validation={valid:v.valid,diagnostics:v.diagnostics};save();if(!v.valid)throw Error('Manual case invalid: '+row.name);}
report.finishedAt=new Date().toISOString();report.passed=true;save();console.log(JSON.stringify({existing:report.references.length,prepared:report.created.length,allValid:true,modelCalls:0}));
