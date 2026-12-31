import { expect, it } from "vitest";
import { missingQuotedText, outputName, outputText } from "./outputPresentation";
import type { SelectedOutputs } from "./usePracticeInputs";

it("uses only the output name from the matching authorized source and falls back without exposing identifiers",()=>{
  const row={task_id:"from",output_id:"raw",delivery_id:"release"};
  const source={id:"from",title:"收集资料",deliveryId:"release"};
  const contract={outputs:[{id:"raw",field:"answer",type:"text" as const,name:"原始观察"}],references:[]};
  expect(outputName(row,[{...source,outputContract:contract}])).toBe("收集资料 · 原始观察");
  expect(outputName(row,[source])).toBe("收集资料 · 引用成果");
  expect(outputName(row,[{...source,deliveryId:"another",outputContract:contract}])).toBe("引用成果");
  expect(outputName({output_id:"@input/self"})).toBe("自行提供");
});

it("treats an edited answer as missing the full quote and formats multiline text without JSON escaping",()=>{
  const quote="a\nb";
  const selected={input:{body:{type:"text",value:quote}}} as unknown as SelectedOutputs;
  expect(missingQuotedText(selected,"a")).toHaveLength(1);
  expect(missingQuotedText(selected,"草稿\n"+quote)).toEqual([]);
  expect(outputText(quote)).toBe(quote);
  expect(outputText({a:1})).toBe('{\n  "a": 1\n}');
});
