import {expect,it} from "vitest";
import {classSelection} from "./assistantClassroom";
import {inputAvailability} from "./practiceInputAvailability";

it("never puts private output content, identifiers or source task names in the model payload",()=>{
  const links=[{input:"summary",taskId:"source",outputId:"field",required:true}];
  const task={courseId:"course",id:"consumer", mode:"workflow" as const,
    inputSchema:{type:"object",properties:{summary:{type:"string"}}}};
  const rows=[{input:"summary",required:true,version_id:"snapshot",kind:"text" as const,field_value:"private",
    source_schema:{type:"string"},supplied:false,partial:false,task_id:"source",output_id:"field",
    delivery_id:"delivery",version:1,created_at:"today",digest:"digest"}];
  expect(inputAvailability(task,links,rows)).toStrictEqual([{input:"summary",required:true,available:true}]);
  expect(inputAvailability(task,links,[])[0].available).toBe(false);
  expect(inputAvailability(task,links,undefined)[0].available).toBeNull();
  const available=(change:Partial<(typeof rows)[number]>)=>inputAvailability(task,links,[{...rows[0],...change}])[0].available;
  expect(available({partial:true})).toBeNull();
  expect(available({source_schema:{type:"number"}})).toBe(false);
  const spec={type:"object",properties:{n:{type:"integer"}},required:["n"],additionalProperties:false};
  const nested=(n:string|number)=>inputAvailability({...task,inputSchema:{properties:{summary:spec}}},links,
    [{...rows[0],kind:"json",field_value:{n},source_schema:spec}])[0].available;
  expect(nested(1)).toBe(true);
  expect(nested("1")).toBe(false);
});

it("discards roles, authors and fake completion flags",()=>{
  const classEntryId=crypto.randomUUID();
  expect(classSelection.parse({classEntryId,role:"teacher",owner:"other",learned:true})).toEqual({classEntryId});
  expect(classSelection.safeParse({classEntryId:"access-invalid"}).success).toBe(false);
});
