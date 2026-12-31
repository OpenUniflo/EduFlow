import { pointLabel } from "./labels";
import { ModalDialog } from "@/shared/ui/ModalDialog";
import { createPortal } from "react-dom";
import type { ClassCourseMap } from "./courseMap";
import { useState } from "react";
import { GripVertical, Plus } from "lucide-react";
import type { WindingStep } from "@/features/course/immersive/courseTreeLayout";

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
  step: WindingStep;
  chapters: ClassCourseMap["chapters"];
  actions: PositionActions;
}) {
  const [over, setOver] = useState(false);
  const [dragging, drag] = useState(false);
  const [choosing, choose] = useState(false);
  const targets=choosing ? chapters.flatMap(c=>[
    ...c.nodes.filter(n=>n.id!==step.id).map(n=>({chapter:c.id,before:n.id,label:c.title+" · 在「"+n.title+"」前"})),
    {chapter:c.id,before:undefined,label:c.title+" · 章末"},
  ]) : [];
  return (
    <div
      className={"st-step-tools" + (over ? " is-over" : "") + (dragging ? " is-dragging" : "")}
      data-route-interactive
      style={{ left: step.x, top: step.y + 20 }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-course-step")) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        actions.move(
          e.dataTransfer.getData("application/x-course-step"),
          step.chapterId,
          step.id,
        );
      }}
    >
      <button
        type="button"
        draggable
        aria-label={"拖动排序：" + step.title}
        title="拖到另一站前，或点击选择位置"
        onClick={()=>choose(true)}
        onDragEnd={()=>{drag(false);setOver(false)}}
        onDragStart={(e) => {
          drag(true);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("application/x-course-step", step.id);
        }}
      >
        <GripVertical size={15} />
      </button>
      <button
        type="button"
        aria-label={"在" + step.title + `之前添加${pointLabel}`}
        title={`在此插入${pointLabel}`}
        onClick={() => actions.insert(step.chapterId, step.id)}
      >
        <Plus size={15} />
      </button>
      {choosing && createPortal(
        <ModalDialog aria-label="移动学习点" className="cw-dialog cw-card" onDismiss={()=>choose(false)}>
          <form onSubmit={e=>{
            e.preventDefault();
            const target=targets[Number(new FormData(e.currentTarget).get("position"))];
            if(target)actions.move(step.id,target.chapter,target.before);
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
      {over && <small>放在「{step.title}」之前</small>}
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
  actions: PositionActions;
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      className={"st-chapter-add" + (over ? " is-over" : "")}
      data-route-interactive
      type="button"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-course-step")) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        actions.move(
          e.dataTransfer.getData("application/x-course-step"),
          chapter,
        );
      }}
      onClick={() => actions.insert(chapter)}
      aria-label={"在" + (label??chapter) + `末尾添加${pointLabel}`}
    >
      {over ? "移到本章末尾" : `＋ ${pointLabel}`}
    </button>
  );
}
