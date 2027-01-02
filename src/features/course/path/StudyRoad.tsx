import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ChevronDown, ListTree, X, NotebookPen, ChevronRight } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { PointTrail, type TrailChapter, type TrailEditing, type TrailPlan } from "./PointTrail";
import { NextPoint } from "./NextPoint";
import { usePointActivation } from "./usePointActivation";
import "./studyRoad.css";

export function IssuedTasks({items, open, checking}:{
  items: readonly {deliveryId:string; title:string; stateLabel?:string}[];
  open(id:string):void; checking?:boolean;
}) {
  return <section className="ef-issued ef-study-content" aria-label="已发任务">
    <h2>已发任务</h2>
    {items.map(item=><button type="button" key={item.deliveryId} disabled={checking} className="cr-link" onClick={()=>open(item.deliveryId)}>
      <NotebookPen size={16}/><span>{item.title}<small>{item.stateLabel}</small></span><ChevronRight size={16}/>
    </button>)}
    {!items.length && <p role="status">暂无已发任务</p>}
  </section>;
}

// A stable scrollport for the full course. Opening the inspector does not
// change the trail's column width or move the other learning points.
export function StudyRoad({plan,selected,focus,memory,detail,open,close,editing,heading,contentKey}:{
  editing?:TrailEditing & {
    toolbar:ReactNode;
    manage(chapter:TrailChapter, dismiss:()=>void):ReactNode;
  };
  heading?:ReactNode; contentKey?:string;
  plan:TrailPlan; selected?:string; focus?:string; memory:{scroll?:number}; detail?:ReactNode;
  open(id:string):void; close():void;
}) {
  const lane = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const previousPanel=useRef<{element:HTMLElement; key?:string} | null>(null);
  const inspecting = !!detail;
  const guardPoint = usePointActivation(inspecting ? selected : undefined);
  const {points} = plan;
  const point = points.find(p=>p.id===selected);
  const chapters = editing?.chapters ?? [...new Map(points.map(p=>[p.chapterId,
    {id:p.chapterId,title:p.chapterTitle,number:p.chapterNumber}])).values()];
  function dismiss() {
    if(!menu.current)return;
    menu.current.open=false;
    menu.current.querySelector("summary")?.focus({preventScroll:true});
  }
  const initial = useRef(focus || plan.current);
  useLayoutEffect(()=>{
    const el = lane.current!;
    const target = [...el.querySelectorAll<HTMLElement>("[data-point]")].find(b=>b.dataset.point===initial.current);
    if(memory.scroll!==undefined) el.scrollTop=memory.scroll;
    else if(target) el.scrollTop += target.getBoundingClientRect().top-el.getBoundingClientRect().top-el.clientHeight*.32;
    const store=()=>{memory.scroll=el.scrollTop;};
    el.addEventListener("scroll",store);
    function outside(event:PointerEvent) {
      if(menu.current && !menu.current.contains(event.target as Node))menu.current.open=false;
    }
    document.addEventListener("pointerdown",outside);
    return ()=>{
      store();
      el.removeEventListener("scroll",store);
      document.removeEventListener("pointerdown",outside);
    };
  },[memory]);
  useLayoutEffect(()=>{
    const panel=inspector.current;
    if(!panel || !inspecting)return;
    // The global assistant already measures registered floating surfaces.
    const wide=window.matchMedia("(min-width:981px)");
    const align=()=>panel.toggleAttribute("data-floating-panel",wide.matches);
    align();
    wide.addEventListener("change",align);
    // A fresh panel starts at zero. Do not overwrite a restored editor scroll
    // when React replays mount effects on the same element.
    const key=contentKey ?? selected;
    if(previousPanel.current?.element===panel && previousPanel.current.key!==key)panel.scrollTop=0;
    previousPanel.current={element:panel,key};
    panel.focus({preventScroll:true});
    return ()=>wide.removeEventListener("change",align);
  },[selected,contentKey,inspecting]);
  useLayoutEffect(()=>{
    if(!inspecting)return;
    const el=lane.current!;
    const active=el.querySelector<HTMLElement>('[aria-expanded="true"]');

    if(active && el.clientHeight && window.matchMedia("(min-width:981px)").matches) {
      const bounds=el.getBoundingClientRect(), rect=active.getBoundingClientRect();
      if(rect.top<bounds.top || rect.bottom>bounds.bottom) el.scrollTop+=rect.top-bounds.top-el.clientHeight*.35;
    }
    return ()=>{
      if(active?.isConnected) active.focus({preventScroll:true});
    };
  },[selected,inspecting]);
  return <div className="ef-road ef-study" data-inspecting={inspecting} data-editing={!!editing} onClickCapture={guardPoint}>
    <div className="ef-road-body">
      {editing?.toolbar}
      <details ref={menu} className="ef-road-index" onKeyDown={event=>{
        if(event.key==="Escape" && event.currentTarget.open) {
          event.preventDefault();event.stopPropagation();
          dismiss();
        }
      }}>
        <summary><ListTree size={16}/>章节<ChevronDown size={14}/></summary>
        <nav aria-label="章节导航">{chapters.map(chapter=><div key={chapter.id}>
          <button type="button" onClick={()=>{
            menu.current!.open=false;
            const sections=lane.current!.querySelectorAll<HTMLElement>("[data-route-chapter-id]");
            const target=[...sections].find(el=>el.dataset.routeChapterId===chapter.id);
            target?.scrollIntoView({block:"start",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
            target?.querySelector("h3")?.focus({preventScroll:true});
          }}>第 {chapter.number} 章 · {chapter.title}</button>
          {editing?.manage(chapter,dismiss)}
        </div>)}</nav>
      </details>
      <div className="ef-road-lane" role="region" tabIndex={0} ref={lane} aria-label="学习路线" onClick={event=>{
        if(inspecting && !(event.target as Element).closest("button"))close();
      }}>
        <PointTrail {...plan} editing={editing} selected={inspecting ? selected : undefined} inspecting={inspecting} open={open}/>
      </div>
    </div>
    {inspecting && <aside className="ef-road-panel" ref={inspector} tabIndex={-1} aria-label={editing ? "课程编辑详情" : "学习点详情"}>
      <header>{heading ?? <strong>学习点</strong>}<Button variant="icon" aria-label={editing ? "关闭面板" : "关闭学习点详情"} icon={<X size={17}/>} onClick={close}/></header>
      <div key={contentKey ?? selected} className={editing ? "cw-panel-content" : "ef-study-content"}>{detail}
        {!editing && point && <NextPoint steps={points} selected={point} open={open}/>}
      </div>
    </aside>}
  </div>;
}
