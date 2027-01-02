import { ArrowLeft, ArrowRight } from "lucide-react";
import type { WindingStepInput } from "@/features/course/immersive/courseTreeLayout";

export function NextPoint({steps,selected,open}:{
  steps:WindingStepInput[];selected:WindingStepInput;open(id:string):void;
}) {
  const index = steps.indexOf(selected);
  const prev = steps[index-1], next = steps[index+1];
  return <nav className="ef-study-neighbors" aria-label="相邻学习点">
    {prev && <button onClick={event=>{if(event.detail<2)open(prev.id);}}><small><ArrowLeft size={13}/> 上一个学习点</small>{prev.title}</button>}
    {next && <button className="ef-study-forward" onClick={event=>{if(event.detail<2)open(next.id);}}><small>下一个学习点 <ArrowRight size={13}/></small>{next.title}</button>}
  </nav>;
}
