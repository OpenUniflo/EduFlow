import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "./sources.mjs";

function scan(text, group) {
  return inspect("src/control.ts", text, new Set(["src/lazy.ts", "src/barrel.ts"]))
    .filter(row => row.group === group);
}

test("lazy routes and indirect exports include unresolved dispatch",()=>{
  const links=scan('export * from "@/barrel"; import("./lazy.js"); import(value);',"links");
  assert.deepEqual(links.map(x=>x.target),["src/barrel.ts","src/lazy.ts",null]);
});

test("renamed access follows local bindings without shadowing unrelated calls",()=>{
  const rows=scan(`
    import {rpc as record} from './client';
    function scoped(record) { record('notRpc'); }
    const invokeSaved=record;
    const {upsert:save}=client;
    invokeSaved('keep');
    save(payload);
    function isolated() { const write=client.insert; write(payload); }
    other.write(payload);
    const update = other.helper;
    client.from("fact").update(payload);
  `,"access");
  assert.deepEqual(rows.map(x=>[x.kind,x.value]),[
    ["rpc","keep"],["upsert",null],["insert",null],["update",null],["from","fact"]
  ]);
});

test("renamed inline decisions, destructuring and truthy checks are visible",()=>{
  const verdicts = scan(`
    export function allowed(row) {
      const {accepted: ok}=row;
      return row.members.every(m => ok && m["role"] === "teacher");
    }
    function elsewhere(ok) { if (ok) return true; }
    const {progress: p}=saved;
    const eligible=p>0;
  `,"decisions");
  assert.ok(verdicts.some(v=>v.value.includes("accepted") && v.value.includes("role")));
  assert.ok(verdicts.some(v=>v.value.includes("progress")));
  assert.ok(!verdicts.some(v=>v.owner==="elsewhere"));
});

test("a read of historical records does not become a write",()=>{
  const rows=scan('store.from("old").select("status").order("version");',"access");
  assert.deepEqual(rows.map(x=>x.kind),["from"]);
});

test("catalog checks include both arms of nested dispatch and forwarded RPC names",()=>{
  const access=scan(`
    function rpc(db, target, args) { return db.rpc(target, args); }
    rpc(db, "save", data);
    db.rpc(visible ? (fresh ? "publish" : "retain") : "deny", data);
    db.rpc(ok ? "read" : name, data);
    Array.from(rows);
    const submissionCommand=actionRun ? 'record_conversation_action_assignment_attempt' : 'record_conversation_assignment_attempt';
    db.rpc(submissionCommand, data);
    { const submissionCommand="shadow"; db.rpc(submissionCommand, data); }
    const previous=submissionCommand;
    const pending=ok ? previous : dynamic;
    db.rpc(pending, data);
    const cycle=outer, outer=ok ? cycle : "fallback";
    db.rpc(cycle, data);
    let changing="initial";
    db.rpc(changing, data);
  `,"access");
  assert.deepEqual(access.map(x=>[x.kind,x.value,x.alternatives,x.unresolved]),[
    ["rpc",null,[],true],["rpc","save",["save"],false],
    ["rpc",null,["deny","publish","retain"],false],["rpc",null,["read"],true],
    ["from",null,[],true],
    ["rpc",null,["record_conversation_action_assignment_attempt","record_conversation_assignment_attempt"],false],
    ["rpc","shadow",["shadow"],false],
    ["rpc",null,["record_conversation_action_assignment_attempt","record_conversation_assignment_attempt"],true],
    ["rpc",null,["fallback"],true],["rpc",null,[],true]
  ]);
  assert.equal(access[4].receiver,"Array");
});

import { programFor, relations } from "./relations.mjs";
import { resolve } from "node:path";
import ts from "typescript";

test("typed relations distinguish writes, projections, arrays and forwarding across imports",()=>{
  const sources=new Map([
    [resolve("api/relation-test-provider.ts"),`
      import type {SupabaseClient} from '@supabase/supabase-js';
      export declare const db:SupabaseClient;
      export const activity="record_course_activity";
      export function table(active:boolean){ return active ? "fresh" : "prior"; }
      export function lookup(name:string){ return db.from(name).select("*"); }
    `],
    [resolve("api/relation-test-caller.ts"),`
      import {db,table as choose,lookup as find,activity as imported} from './relation-test-provider.js';
      function forward(command:string){ return db.rpc(command, {}); }
      function writeCourseMembership(){ return db.rpc(imported, {}); }
      forward(imported);
      export function unknown(command:string){ return db.rpc(command, {}); }
      declare const visible:boolean;
      const name="sample";
      const builder=db.from(name);
      builder.insert({}).select("id");
      db.from(choose(visible)).select("*");
      find("archive");
      const privateQuery = (table:string)=>db.from(table).select("*");
      privateQuery("first");
      privateQuery("second");
      function escaped(table:string){ return db.from(table).select("*"); }
      escaped("known");
      export const dynamic={escaped};
      Array.from([1,2]);
      const {update:change} = db.from("other");
      change({});
      declare const uncertain:ReturnType<typeof db.from>;
      (visible?db.from("optional"):uncertain).delete();
    `],
  ]);
  const files=[...sources.keys()];
  const program=programFor(files,options=>{
    const host=ts.createCompilerHost(options);
    const {fileExists,readFile}=host;
    host.fileExists=path=>sources.has(resolve(path))||fileExists(path);
    host.readFile=path=>sources.get(resolve(path))??readFile(path);
    return host;
  });
  for (const file of files) {
    const diagnostics=program.getSemanticDiagnostics(program.getSourceFile(file));
    assert.deepEqual(diagnostics.map(d=>d.messageText),[]);
  }
  const procedures=[];
  const rows=relations(program,files,call=>procedures.push(call));
  assert.deepEqual(procedures.map(row=>[row.owner,row.value,row.unresolved]),[
    ["forward","record_course_activity",false],["writeCourseMembership","record_course_activity",false],
    ["unknown",null,true],
  ]);
  const main={...procedures[1],file:"api/_lib/courseMembership.ts"};
  verifyActivityCommand([main]);
  assert.throws(()=>verifyActivityCommand([main,procedures[0]]),/one resolved course activity/);
  assert.throws(()=>verifyActivityCommand([main,procedures[2]]),/Unresolved Supabase RPC target.*relation-test-caller/);
  assert.equal(rows.filter(r=>r.operation==="from").length,7);
  assert.deepEqual(rows.filter(r=>r.operation!=="from").map(row=>
    [row.operation,row.tables,row.unresolved]),[
    ["select",["archive"],true],["insert",["sample"],false],
    ["select",["fresh","prior"],false],
    ["select",["first","second"],false],["select",["known"],true],["update",["other"],false],
    ["delete",["optional"],false],["delete",[],true],
  ]);
});

import { verifyActivityCommand, verifyInventory, verifyWriters } from "./verify-writers.mjs";

test("only the membership command may write course state and transactional facts stay in RPCs",()=>{
  const write={operation:"update",file:"api/_lib/courseMembership.ts",line:4,
    tables:["user_course_states"],unresolved:false};
  assert.equal(verifyWriters([{...write,file:"api/other.ts",operation:"select"}]),0);
  for(const row of [write,{...write,file:"api/other.ts"},{...write,operation:"delete"},
    {...write,file:"api/_handlers/progress.ts",operation:"upsert",tables:["user_material_states"]}])
    assert.throws(()=>verifyWriters([row]),/direct write/);
  const command=inspect(write.file,`
    export function writeCourseMembership() {
      return client.rpc("record_course_activity",p);
    }`,new Set()).filter(row=>row.group==="access");
  verifyActivityCommand(command);
  for(const moved of [[],command.concat(command),[{...command[0],file:"api/other.ts"}],
    [{...command[0],owner:"bypass"}],[{...command[0],value:null,alternatives:["record_course_activity","other"]}]])
    assert.throws(()=>verifyActivityCommand(moved),/one resolved course activity/);
  const draft={...write,file:"api/_lib/courseDraftWrite.ts",tables:["course_authoring_drafts"]};
  assert.equal(verifyWriters([draft,{...draft,operation:"insert"}]),2);
  assert.throws(()=>verifyWriters([{...draft,file:"api/_handlers/courses.ts"}]),/outside course draft command/);
  assert.throws(()=>verifyWriters([{...write,tables:["user_knowledge_states"]}]),/direct write/);
  for (const row of [{...write,unresolved:true},{...write,tables:[]}])
    assert.throws(()=>verifyWriters([row]),/unresolved target/);
});

test("moving, editing, duplicating or losing a known write requires a new review",()=>{
  const file="api/_lib/practiceCommand.ts";
  const row={file,line:42,tables:["user_assignment_states"],operation:"upsert",
    fingerprint:"a".repeat(64),unresolved:false};
  const entry=["P6",file,"user_assignment_states","upsert",row.fingerprint].join(" ");
  assert.equal(verifyInventory([{...row,line:77}],entry),1);
  for(const change of [{}, {file:"api/other.ts"}, {fingerprint:"b".repeat(64)},
                       {operation:"update"}, {tables:["other"]}])
    assert.throws(()=>verifyInventory([row,{...row,...change}],entry),/Unreviewed write/);
  assert.throws(()=>verifyInventory([],entry),/Missing 1/);
  assert.throws(()=>verifyInventory([row],entry+"\n"+entry),/Missing 1/);
  assert.throws(()=>verifyInventory([row],entry+" extra"),/Invalid SDK/);
  const membership={...row,file:"api/_lib/courseMembership.ts",tables:["user_course_states"]};
  const approved=["P5",membership.file,"user_course_states","upsert",row.fingerprint].join(" ");
  assert.throws(()=>verifyInventory([membership],approved),/direct write/);
  assert.throws(()=>verifyInventory([membership,membership],approved),/direct write/);
});
