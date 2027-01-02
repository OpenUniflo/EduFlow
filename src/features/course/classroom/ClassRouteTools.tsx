import { pointLabel } from "./labels";
import { ModalDialog } from "@/shared/ui/ModalDialog";
import { createPortal } from "react-dom";
import type { ClassCourseMap } from "./courseMap";
import { useState } from "react";
import { ArrowUp, ArrowDown, GripVertical, Plus } from "lucide-react";
import type { TrailPoint } from "../path/PointTrail";
import { Button } from "@/shared/ui/Button";

export type PositionActions = {
  openChapterIds?:readonly string[];
  insert(chapter: string, before?: string): void;
  move(id: string, chapter: string, before?: string): void;
};
export function RouteTools({
  chapters,
  step,
  actions,
}: {
  step: TrailPoint;
  chapters: ClassCourseMap["chapters"];
  actions: PositionActions & {saving:boolean};
}) {
  const nodes = chapters.find(c=>c.id===step.chapterId)!.nodes;
  const index = nodes.findIndex(n=>n.id===step.nodeId);
  const [over, setOver] = useState<"before"|"after">();
  const targetSide = (el:HTMLElement,y:number)=>y<el.getBoundingClientRect().top + el.clientHeight/2 ? "before" : "after";
  const [dragging, drag] = useState(false);
  const [choosing, choose] = useState(false);
  const targets=choosing ? chapters.flatMap(c=>[
    ...c.nodes.filter(n=>n.id!==step.nodeId).map(n=>({chapter:c.id,before:n.id,label:c.title+" · 在「"+n.title+"」前"})),
    {chapter:c.id,before:undefined,label:c.title+" · 章末"},
  ]) : [];
  return (
    <div
      className="ct-order" data-over={over} data-dragging={dragging}
      onDragOver={event=>{
        if (actions.saving || !event.dataTransfer.types.includes("application/x-course-step"))return;
        event.preventDefault();
        if(!dragging)setOver(targetSide(event.currentTarget,event.clientY));
      }}
      onDragLeave={event=>{
        if(!event.currentTarget.contains(event.relatedTarget as Node))setOver(undefined);
      }}
      onDrop={event=>{
        event.preventDefault();
        const id=event.dataTransfer.getData("application/x-course-step");
        const after=targetSide(event.currentTarget,event.clientY)==="after";
        setOver(undefined);
        if(id && id!==step.nodeId && !actions.saving)
          actions.move(id,step.chapterId,after ? nodes[index+1]?.id : step.nodeId);
      }}
    >
      <button className="ef-trail-open" draggable type="button" disabled={actions.saving}
        data-point={step.id} aria-label={"移动学习点："+step.title}
        title="拖动排序，或点击选择位置" onClick={()=>choose(true)}
        onDragEnd={()=>{drag(false);setOver(undefined);}}
        onDragStart={event=>{
          drag(true);
          event.dataTransfer.effectAllowed="move";
          event.dataTransfer.setData("application/x-course-step",step.nodeId);
        }}>
        <span className="ef-trail-disk"><GripVertical size={18}/></span>
        <span className="ef-trail-text"><strong>{step.title}</strong></span>
      </button>
      <div className="ct-order-actions">
        <Button variant="icon" aria-label={"上移"+step.title} disabled={actions.saving || index<=0}
          onClick={()=>actions.move(step.nodeId,step.chapterId,nodes[index-1].id)} icon={<ArrowUp size={16}/>}/>
        <Button variant="icon" aria-label={"下移"+step.title} disabled={actions.saving || index>=nodes.length-1}
          onClick={()=>actions.move(step.nodeId,step.chapterId,nodes[index+2]?.id)} icon={<ArrowDown size={16}/>}/>
        <Button variant="icon" aria-label={"在"+step.title+"之前添加学习点"} title="在此之前添加学习点"
          disabled={actions.saving} onClick={()=>actions.insert(step.chapterId,step.nodeId)} icon={<Plus size={16}/>}/>
      </div>
      {choosing && createPortal(
        <ModalDialog aria-label="移动学习点" className="cw-dialog cw-card" onDismiss={()=>choose(false)}>
          <form onSubmit={e=>{
            e.preventDefault();
            const target=targets[Number(new FormData(e.currentTarget).get("position"))];
            if(target)actions.move(step.nodeId,target.chapter,target.before);
            choose(false);
          }}>
            <h2>移动「{step.title}」</h2>
            <label>插入位置<select autoFocus name="position" required defaultValue="">
              <option value="" disabled>选择位置</option>
              {targets.map((option,index)=><option key={index} value={index}>{option.label}</option>)}
            </select></label>
            <footer className="cw-row"><button type="button" onClick={()=>choose(false)}>取消</button><button className="cw-primary">确认移动</button></footer>
          </form>
        </ModalDialog>,document.body)}
    </div>
  );
}
export function ChapterAdd({
  label,
  chapter,
  actions,
}: {
  chapter: string;
  label?: string;
  actions: PositionActions & {saving:boolean};
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      className="ct-chapter-add" data-over={over} disabled={actions.saving}
      type="button"
      onDragOver={(e) => {
        if (!actions.saving && e.dataTransfer.types.includes("application/x-course-step")) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const id=e.dataTransfer.getData("application/x-course-step");
        if(id && !actions.saving)actions.move(id,chapter);
      }}
      onClick={() => actions.insert(chapter)}
      aria-label={"在" + (label??chapter) + `末尾添加${pointLabel}`}
    >
      {over ? "移到本章末尾" : `＋ ${pointLabel}`}
    </button>
  );
}
