import {useEffect, useRef, useState, type PointerEvent} from "react";
import {createPortal} from "react-dom";
import {ArrowRight, X} from "lucide-react";
import type {CardPoint} from "./ClassChapterTools";

export type LinkTools = {
  labels: ReadonlyMap<string,string>;
  connect(from:string,to:string):void;
};

type Drag={id:number; x:number; y:number; moving:boolean};
export function MilestonePorts({points,tools}:{points:CardPoint[];tools:LinkTools}){
  const [from,start]=useState("");
  const [line,draw]=useState<{x:number;y:number;toX:number;toY:number;target?:string}>();
  const dragged=useRef(false);
  const pointer=useRef<Drag|null>(null);
  const zone=useRef<HTMLDivElement>(null);
  const cancel=()=>{
    pointer.current=null;
    start("");
    draw(undefined);
  };
  useEffect(()=>{
    if(!from)return;
    function dismiss(e:globalThis.PointerEvent|KeyboardEvent){
      if(e instanceof KeyboardEvent){
        if(e.key!=="Escape")return;
        e.stopPropagation();
        e.preventDefault();
      }else if(zone.current?.contains(e.target as Node))return;
      cancel();
    }
    window.addEventListener("keydown",dismiss,true);
    window.addEventListener("pointerdown",dismiss,true);
    window.addEventListener("blur",cancel);
    return ()=>{
      window.removeEventListener("keydown",dismiss,true);
      window.removeEventListener("pointerdown",dismiss,true);
      window.removeEventListener("blur",cancel);
    };
  },[from]);
  function finish(to?:string){
    zone.current?.querySelector<HTMLButtonElement>(".st-link-port[aria-pressed=true]")?.focus({preventScroll:true});
    cancel();
    if(from && to && to!==from && tools.labels.has(from) && tools.labels.has(to))tools.connect(from,to);
  }
  function target(e:PointerEvent){
    const el=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>("[data-milestone-target]");
    return el && zone.current?.contains(el) ? el.dataset.milestoneTarget : undefined;
  }
  if(tools.labels.size<2)return null;
  return <div className="st-link-tools" ref={zone}>
    {points.map(({id,x,y})=>{
      const name=tools.labels.get(id);
      if(!name)return null;
      if(from && id!==from)return <button key={id} type="button" className="st-link-target"
        style={{left:x,top:y}} data-milestone-target={id} data-over={line?.target===id}
        aria-label={"连接到"+name} onClick={()=>finish(id)}/>;
      const label=from ? "取消连线" : "从"+name+"连线";
      return <button key={id} type="button" className="st-link-port" style={{left:x+92,top:y}}
        aria-label={label} aria-pressed={!!from} title={from?label:"拖动连线，或点击后选择下一项"}
        onPointerDown={e=>{
          dragged.current=false;
          if(from || !e.isPrimary || e.button!==0)return;
          e.stopPropagation();
          const rect=e.currentTarget.getBoundingClientRect();
          pointer.current={id:e.pointerId,x:rect.left+rect.width/2,y:rect.top+rect.height/2,moving:false};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e=>{
          const drag=pointer.current;
          if(!drag || drag.id!==e.pointerId || !drag.moving && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<14)return;
          drag.moving=true;
          dragged.current=true;
          start(id);
          draw({x:drag.x,y:drag.y,toX:e.clientX,toY:e.clientY,target:target(e)});
        }}
        onPointerUp={e=>{
          const drag=pointer.current;
          if(!drag || drag.id!==e.pointerId)return;
          pointer.current=null;
          if(drag.moving)finish(target(e));
        }}
        onLostPointerCapture={()=>{if(pointer.current)cancel();}}
        onClick={e=>{
          // A captured drag also dispatches a click on its source.
          if(e.detail && dragged.current)return;
          if(from)cancel();else start(id);
        }}>
        {from?<X size={15} aria-hidden/>:<ArrowRight size={15} aria-hidden/>}
      </button>;
    })}
    {line && createPortal(<svg aria-hidden className="st-link-line">
      <line x1={line.x} y1={line.y} x2={line.toX} y2={line.toY}/>
    </svg>,document.body)}
  </div>;
}
