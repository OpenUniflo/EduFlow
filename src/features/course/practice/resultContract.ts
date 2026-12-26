import {z} from "zod";
import {validateSchemaValue} from "../../workflow/domain/v2/validation.js";
import type {JsonSchema,JsonValue} from "../../workflow/domain/v2/types.js";
import type {PracticeCase,PracticeSettings} from "../classroom/model.js";

const scalar=z.enum(["string","boolean","integer","number"]);
/** v3 receipts disclose only explicitly selected outputs and provenance. */
export function projectedDelivery(mode:unknown):mode is "proofs"|"results"{
  return mode==="proofs" || mode==="results";
}
export const resultField=z.strictObject({
  caseId:z.string().min(1).max(100),field:z.string().min(1).max(240),
  type:z.union([scalar,z.literal("array")]),required:z.boolean(),
});
export type ResultField=z.infer<typeof resultField>;
export type FieldSelection=ReadonlySet<string>;
export const selectionKey=(field:Pick<ResultField,"caseId"|"field">)=>JSON.stringify([field.caseId,field.field]);

type Option={field:string;type:ResultField["type"];schema:JsonSchema;path:string[]};
const obj=(value:unknown):JsonSchema=>value && typeof value==="object" && !Array.isArray(value)?value as JsonSchema:{};

/** Grant access to leaves, never to their containing object. Nested fields
 * are addressed by JSON pointer, so siblings and arbitrary keys stay local. */
export function resultOptions(schema?:JsonSchema):Option[]{
  const options:Option[]=[];
  function visit(current:JsonSchema,path:string[]){
    if(path.length>12 || current.type!=="object")return;
    for(const [key,spec] of Object.entries(obj(current.properties))){
      if(!key || key in Object.prototype || key==="prototype")continue;
      const next=[...path,key],child=obj(spec);
      const field=!path.length && !key.startsWith("/")?key:"/"+next.map(k=>k.split("~").join("~0").split("/").join("~1")).join("/");
      if(field.length>240)continue;
      if(child.type==="object"){visit(child,next);continue;}
      const primitive=scalar.safeParse(child.type);
      const type=primitive.success ? primitive.data : child.type==="array" && scalar.safeParse(obj(child.items).type).success ? "array" : undefined;
      if(type)options.push({field,type,schema:child,path:next});
    }
  }
  visit(schema??{},[]);
  return options;
}

export type ResultSettings=Pick<PracticeSettings,"submissionMode"|"cases"|"minimumRuns"|"resultFields"|"includeDefinition"|"outputSchema">;
export function validResultSettings(task:ResultSettings){
  if(task.submissionMode!=="results")return task.resultFields===undefined && task.includeDefinition===undefined;
  const options=resultOptions(task.outputSchema);
  const fields=task.resultFields??[];
  const ids=new Set(task.cases.map(c=>c.id));
  return !!fields.length && fields.length<=128 && new Set(fields.map(selectionKey)).size===fields.length &&
    fields.every(item=>ids.has(item.caseId) && options.some(o=>o.field===item.field && o.type===item.type));
}
export function requiredCases<T extends Pick<PracticeCase,"id">>(task:{submissionMode?:PracticeSettings["submissionMode"];minimumRuns:number;resultFields?:ResultField[];cases:T[]}) {
  if(task.submissionMode!=="results" || task.minimumRuns>0)return task.cases;
  const ids=new Set(task.resultFields?.map(field=>field.caseId));
  return task.cases.filter(c=>ids.has(c.id));
}

export function resultValue(task:ResultSettings,field:ResultField,output:unknown){
  const option=resultOptions(task.outputSchema).find(item=>item.field===field.field && item.type===field.type);
  if(!option)return;
  let value=output;
  for(const key of option.path){
    if(!Object.prototype.hasOwnProperty.call(obj(value),key))return;
    value=obj(value)[key];
  }
  return matchesValue(option,value) ? value as JsonValue : undefined;
}
function matchesValue(option:Option,value:unknown){
  const same=(type:unknown,v:unknown)=>type==="integer" ? Number.isSafeInteger(v) :
    type==="number" ? Number.isFinite(v) : typeof v===type;
  if(option.type==="array" ? !Array.isArray(value) || !value.every(v=>same(obj(option.schema.items).type,v)) :
    !same(option.type,value))return false;
  return validateSchemaValue(option.schema,value as JsonValue).valid;
}
export function projectFields(task:ResultSettings,caseId:string,output:unknown,selected:FieldSelection){
  const fields=task.resultFields?.filter(field=>field.caseId===caseId)??[];
  if(!fields.length)return null;
  const values:JsonSchema={};
  for(const field of fields){
    if(!field.required && !selected.has(selectionKey(field)))continue;
    const value=resultValue(task,field,output);
    if(value===undefined)throw Error("请检查案例结果中的字段和类型 · "+field.field);
    values[field.field]=value;
  }
  return values;
}

/** One projection per result-bearing case. Extra runs are proofs only. */
export function validResultFields(task:ResultSettings,rows:readonly {caseId:string;output:unknown}[]){
  if(!validResultSettings(task) || rows.length!==Math.max(task.minimumRuns,requiredCases(task).length))return false;
  const options=resultOptions(task.outputSchema);
  const pending=new Set(task.resultFields?.map(f=>f.caseId));
  for(const row of rows){
    if(row.output===null)continue;
    if(!pending.delete(row.caseId) || typeof row.output!=="object" || Array.isArray(row.output))return false;
    const fields=task.resultFields!.filter(field=>field.caseId===row.caseId);
    const values=obj(row.output);
    if(fields.some(f=>f.required && !Object.prototype.hasOwnProperty.call(values,f.field)))return false;
    for(const [key,value] of Object.entries(values)){
      const option=options.find(o=>o.field===key);
      if(!option || !fields.some(f=>f.field===key) || !matchesValue(option,value))return false;
    }
  }
  return !pending.size;
}
