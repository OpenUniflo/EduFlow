import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ListTree, X, NotebookPen, ChevronRight } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { PointTrail, type TrailPlan } from "./PointTrail";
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
export function StudyRoad({plan,selected,focus,memory,detail,open,close}:{
  plan:TrailPlan; selected?:string; focus?:string; memory:{scroll?:number}; detail?:ReactNode;
  open(id:string):void; close():void;
}) {
  const lane = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const inspecting = !!detail;
  const guardPoint = usePointActivation(inspecting ? selected : undefined);
  const {points} = plan;
  const point = points.find(p=>p.id===selected);
  const chapters = new Map(points.map(p=>[p.chapterId,p]));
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
    const wide=window.matchMedia("(min-width:901px)");
    const align=()=>panel.toggleAttribute("data-floating-panel",wide.matches);
    align();
    wide.addEventListener("change",align);
    panel.scrollTop=0;
    panel.focus({preventScroll:true});
    const el=lane.current!;
    const active=el.querySelector<HTMLElement>('[aria-expanded="true"]');
    const saved=el.scrollTop;
    if(active && el.clientHeight) {
      const bounds=el.getBoundingClientRect(), rect=active.getBoundingClientRect();
      if(rect.top<bounds.top || rect.bottom>bounds.bottom) el.scrollTop+=rect.top-bounds.top-el.clientHeight*.35;
    }
    return ()=>{
      wide.removeEventListener("change",align);
      el.scrollTop=saved;
      if(active?.isConnected) active.focus({preventScroll:true});
    };
  },[selected,inspecting]);
  return <div className="ef-road ef-study" data-inspecting={inspecting} onClickCapture={guardPoint}>
    <div className="ef-road-body">
      <details ref={menu} className="ef-road-index" onKeyDown={event=>{
        if(event.key==="Escape" && event.currentTarget.open) {
          event.preventDefault();event.stopPropagation();
          event.currentTarget.open=false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}>
        <summary><ListTree size={16}/>章节</summary>
        <nav aria-label="章节导航">{[...chapters.values()].map(p=><button type="button" key={p.chapterId} onClick={()=>{
          menu.current!.open=false;
          const section=[...lane.current!.querySelectorAll<HTMLElement>("[data-route-chapter-id]")].find(el=>el.dataset.routeChapterId===p.chapterId);
          section?.scrollIntoView({block:"start",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
          section?.querySelector("button")?.focus({preventScroll:true});
        }}>第 {p.chapterNumber} 章 · {p.chapterTitle}</button>)}</nav>
      </details>
      <div className="ef-road-lane" ref={lane} aria-label="学习路线" onClick={event=>{
        if(inspecting && !(event.target as Element).closest("button"))close();
      }}>
        <PointTrail {...plan} selected={inspecting ? selected : undefined} inspecting={inspecting} open={open}/>
      </div>
    </div>
    {inspecting && <aside className="ef-road-panel" ref={inspector} tabIndex={-1} aria-label="学习点详情">
      <header><strong>学习点</strong><Button variant="icon" aria-label="关闭学习点详情" icon={<X size={17}/>} onClick={close}/></header>
      <div key={selected} className="ef-study-content">{detail}
        {point && <NextPoint steps={points} selected={point} open={open}/>}
      </div>
    </aside>}
  </div>;
}
