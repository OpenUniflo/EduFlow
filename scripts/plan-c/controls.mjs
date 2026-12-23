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
  `,"access");
  assert.deepEqual(access.map(x=>[x.kind,x.value,x.alternatives,x.unresolved]),[
    ["rpc",null,[],true],["rpc","save",["save"],false],
    ["rpc",null,["deny","publish","retain"],false],["rpc",null,["read"],true],
    ["from",null,[],true]
  ]);
  assert.equal(access[4].receiver,"Array");
});
