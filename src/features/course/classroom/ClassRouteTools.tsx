import { pointLabel } from "./labels";
import { useState } from "react";
import { GripVertical, Plus } from "lucide-react";
import type { WindingStep } from "@/features/course/immersive/courseTreeLayout";

export type PositionActions = {
  insert(chapter: string, before?: string): void;
  move(id: string, chapter: string, before?: string): void;
};
export function RouteTools({
  step,
  actions,
}: {
  step: WindingStep;
  actions: PositionActions;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={"st-step-tools" + (over ? " is-over" : "")}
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
        title="拖动到另一步骤前面"
        onDragStart={(e) => {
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
