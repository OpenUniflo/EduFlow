import {expect,it} from "vitest";
import {classSelection,inputAvailability} from "./assistantClassroom";

it("never puts private output content, identifiers or source task names in the model payload",()=>{
  const links=[{input:"summary",taskId:"source",outputId:"field",required:true}];
  const rows=[{id:"snapshot",task_id:"source",output_id:"field",delivery_id:"delivery",
    version:1,created_at:"today",digest:"digest",body:{type:"text" as const,value:"private",generatedAt:"today"}}];
  expect(inputAvailability(links,rows)).toStrictEqual([{input:"summary",required:true,available:true}]);
  expect(inputAvailability(links,[])[0].available).toBe(false);
  expect(inputAvailability(links,undefined)[0].available).toBeNull();
});

it("discards roles, authors and fake completion flags",()=>{
  const classEntryId=crypto.randomUUID();
  expect(classSelection.parse({classEntryId,role:"teacher",owner:"other",learned:true})).toEqual({classEntryId});
  expect(classSelection.safeParse({classEntryId:"access-invalid"}).success).toBe(false);
});
