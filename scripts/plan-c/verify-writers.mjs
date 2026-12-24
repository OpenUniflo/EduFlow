// Check typed direct writes only. RPCs, SQL functions and dynamic calls require
// independent catalog, syntax and runtime review before a stage can close.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { programFor, relations } from "./relations.mjs";

const transactional = new Set([
  "user_knowledge_states", "knowledge_evidence", "micro_step_attempts", "user_micro_path_progress",
  "class_task_releases", "class_task_deliveries", "class_task_submissions",
  "learning_attempts", "performance_results", "assignment_ai_evaluations",
]);
const membership = "api/_lib/courseMembership.ts";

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
      if(table==="user_course_states" &&
        (file!==membership || !["upsert","update"].includes(operation)))
        violations.push(location+" outside membership command");
    }
  }
  if (violations.length) throw Error(violations.join("\n"));
  return checked;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const files=execFileSync("git",["ls-files","-z","api","src"],{encoding:"utf8"})
    .split("\0").filter(f=>/\.tsx?$/.test(f) && !/\.(?:test|spec)\.|\/__tests__\//.test(f));
  const rows=relations(programFor(files),files);
  if (!rows.some(r=>r.file===membership && r.operation==="upsert" && r.tables.includes("user_course_states")))
    throw Error("Expected membership command was not resolved");
  console.log("Verified direct SDK writes:",verifyWriters(rows));
}
