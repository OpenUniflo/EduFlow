// Check typed direct writes only. RPCs, SQL functions and dynamic calls require
// independent catalog, syntax and runtime review before a stage can close.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { programFor, relations } from "./relations.mjs";

const transactional = new Set([
  "user_course_states", "user_material_states",
  "user_knowledge_states", "knowledge_evidence", "micro_step_attempts", "user_micro_path_progress",
  "class_task_releases", "class_task_deliveries", "class_task_submissions",
  "learning_attempts", "performance_results", "assignment_ai_evaluations",
]);
const membership = "api/_lib/courseMembership.ts";
const activity = "record_course_activity";

export function verifyActivityCommand(rows) {
  const unknown = rows.filter(row => row.unresolved);
  if (unknown.length)
    throw Error("Unresolved Supabase RPC target. Review " + unknown.map(row => row.file + ":" + row.line).join(", "));
  const commands = rows.filter(row => row.value === activity || row.alternatives?.includes(activity));
  const [command] = commands;
  if (commands.length !== 1 || command.file !== membership || command.owner !== "writeCourseMembership" ||
      command.value !== activity)
    throw Error("Expected one resolved course activity command in " + membership);
}

export function verifyWriters(rows) {
  const violations=[];
  let checked=0;
  for (const {operation,file,line,tables,unresolved} of rows) {
    if(operation==="from" || operation==="select") continue;
    checked++;
    const location=file+":"+line+" "+operation;
    if(unresolved || !tables.length) violations.push(location+" unresolved target");
    for (const table of tables) {
      if(transactional.has(table)) violations.push(location+" direct write to "+table);
      if(table==="course_authoring_drafts" &&
        (file!=="api/_lib/courseDraftWrite.ts" || !["insert","update"].includes(operation)))
        violations.push(location+" outside course draft command");
    }
  }
  if (violations.length) throw Error(violations.join("\n"));
  return checked;
}

// Compare the multiset, not just file names. A second identical call within
// an approved module needs a review, as does a removed or moved call.
export function verifyInventory(rows, registry=readFileSync(new URL("./sdk-writers.txt",import.meta.url),"utf8")) {
  const checked=verifyWriters(rows);
  const expected=new Map();
  for(const line of registry.split(/\r?\n/)){
    if(!line.trim() || line.startsWith("#")) continue;
    const [purpose,...parts]=line.trim().split(/\s+/);
    if(!purpose || parts.length!==4 || !/^[a-f0-9]{64}$/.test(parts[3]))
      throw Error("Invalid SDK write entry "+line);
    const key=parts.join(" ");
    expected.set(key,(expected.get(key)??0)+1);
  }
  const differences=[];
  for(const row of rows){
    if(row.operation==="from" || row.operation==="select") continue;
    const key=[row.file,row.tables.join(","),row.operation,row.fingerprint].join(" ");
    const remaining=expected.get(key);
    if(!remaining) differences.push("Unreviewed write at line "+row.line+" "+key);
    else if(remaining===1) expected.delete(key);
    else expected.set(key,remaining-1);
  }
  for(const [key,count] of expected) differences.push("Missing "+count+" registered write(s) "+key);
  if(differences.length) throw Error(differences.join("\n"));
  return checked;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const files=execFileSync("git",["ls-files","-z","api","src"],{encoding:"utf8"})
    .split("\0").filter(f=>/\.tsx?$/.test(f) && !/\.(?:test|spec)\.|\/__tests__\//.test(f));
  const procedures = [];
  const rows=relations(programFor(files),files,call=>procedures.push(call));
  verifyActivityCommand(procedures);
  console.log("Verified direct SDK writes:",verifyInventory(rows));
}
