import {z} from "zod";
import {settingsSchema} from "../../src/features/course/classroom/practiceSettings.js";
import {sameInput} from "../../src/features/course/classroom/model.js";
import {definitionSchemaV2} from "../../src/features/workflow/domain/v2/schema.js";
import {caseSchema} from "../../src/features/workflow/domain/v2/files.js";
import {schemaDiagnostics,validateSchemaValue} from "../../src/features/workflow/domain/v2/validation.js";
import type {FrozenRelease} from "./classPracticeTerms.js";

// This publisher serialized an entire preset workflow task and its placement
// in the same release. Any modern fields, even JSON null, require other proof.
const text=z.string().refine(value=>!!value.trim());
const identity={id:text,title:text};
const material={title:text,content:z.string(),version:z.number().int().positive()};
const originalMap=z.strictObject({
  title:text,goal:z.string(),
  relations:z.array(z.strictObject({id:text,source:text,target:text,
    strength:z.enum(["hard","soft"]).nullish(),reason:z.string().nullish()})),
  chapters:z.array(z.strictObject({...identity,nodes:z.array(z.strictObject({
    ...identity,content:z.string(),tasks:z.array(z.strictObject({...identity,required:z.boolean()})),
    materials:z.array(z.strictObject({...material,id:text})),
  }))})),
});
const document=z.object({
  definition:definitionSchemaV2,
  editor:z.object({nodes:z.record(z.string(),z.object({x:z.number(),y:z.number()}))}),
}).refine(({definition:d,editor})=>d.nodes.some(node=>node.id===d.entryNodeId) &&
  d.nodes.every(node=>Object.prototype.hasOwnProperty.call(editor.nodes,node.id)) && d.nodes.some(node=>node.type==="core.end"));
const settings=settingsSchema.shape;
const originalTask=z.strictObject({
  ...identity,courseId:text,courseTitle:text,description:text,expectedOutput:text,
  requirements:z.array(z.string()),acceptanceCriteria:z.array(text).min(1),
  knowledge:z.array(z.strictObject(identity)).min(1),prerequisites:z.array(text),
  materials:z.array(z.strictObject(material)),workflowTemplateId:text,
  starter:z.strictObject({root:document,children:z.array(document)}),
  inputSchema:settings.inputSchema.unwrap(),outputSchema:settings.outputSchema.unwrap(),
  minimumRuns:settings.minimumRuns,cases:settings.cases,guidance:settings.guidance.unwrap(),resource:settings.resource,
});

/** Only a previously authorized, version-matched release may reach this
 * check. The prompt remains on the server and is never used as a new draft. */
export function originalWorkflowMatches(map:unknown,r:FrozenRelease,requirements:unknown){
  const edition=originalMap.safeParse(map),task=originalTask.safeParse(requirements);
  if(!edition.success || !task.success)return false;
  const t=task.data;
  if(t.id!==r.task_id || t.courseId!==r.course_id || t.title!==r.title || t.courseTitle!==r.courseTitle ||
    t.courseTitle!==edition.data.title || !sameInput(t.knowledge,r.knowledge) || !sameInput(t.prerequisites,r.prerequisites) ||
    t.guidance.source!=="preset" || !t.cases.length || t.minimumRuns!==t.cases.length)return false;
  const root=t.starter.root.definition;
  if(!sameInput(root.inputSchema,t.inputSchema) || !sameInput(root.outputSchema,t.outputSchema) ||
    schemaDiagnostics(root.inputSchema).length || schemaDiagnostics(root.outputSchema).length ||
    t.cases.some(sample=>!validateSchemaValue(caseSchema(root.inputSchema,sample.input),sample.input).valid))return false;
  const points=new Map(t.knowledge.map(point=>[point.id,point.title]));
  const seen=new Set<string>();
  let required:boolean|undefined;
  for(const node of edition.data.chapters.flatMap(chapter=>chapter.nodes)){
    const matches=node.tasks.filter(item=>item.id===t.id);
    if(!points.has(node.id)){
      if(matches.length)return false;
      continue;
    }
    if(node.title!==points.get(node.id) || matches.length!==1 || matches[0].title!==t.title)return false;
    required??=matches[0].required;
    if(required!==matches[0].required)return false;
    seen.add(node.id);
  }
  return seen.size===points.size && points.size===t.knowledge.length;
}
