import {useEffect, useRef, useState, type PointerEvent} from "react";
import {createPortal} from "react-dom";
import {Trash2, Undo2, X} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import type {CardPoint} from "./ClassChapterTools";
import type {routeClassEdges} from "./classPlane";

export type LinkTools = {
  labels: ReadonlyMap<string,string>;
  connect(from:string,to:string):string|undefined;
  remove(from:string,to:string):void;
};

type Routes=ReturnType<typeof routeClassEdges>;
type Drag={id:number; x:number; y:number; moving:boolean};
type Notice={message:string;undo?:Routes[number]};

// Anchor the control on the longest straight segment, away from the cards.
function midpoint({points}:Routes[number]){
  const first=points[0],last=points[points.length-1];
  // A second click on a straight line must not land on the new delete button.
  if(points.every(p=>p.x===first.x))return {left:first.x+26,top:(first.y+last.y)/2};
  if(points.every(p=>p.y===first.y))return {left:(first.x+last.x)/2,top:first.y-24};
  let length=-1, left=0, top=0;
  for(let i=1;i<points.length;i++){
    const a=points[i-1], b=points[i];
    const size=Math.hypot(b.x-a.x,b.y-a.y);
    if(size<=length)continue;
    length=size;
    left=(b.x+a.x)/2;
    top=(b.y+a.y)/2;
  }
  return {left,top};
}

export function MilestonePorts({points,edges,tools}:{points:CardPoint[];edges:Routes;tools:LinkTools}){
  const [from,start]=useState("");
  const [selection,select]=useState("");
  const selected=edges.find(edge=>edge.id===selection);
  const [notice,notify]=useState<Notice>();
  const [line,draw]=useState<{x:number;y:number;toX:number;toY:number;target?:string}>();
  const dragged=useRef(false);
  const pointer=useRef<Drag|null>(null);
  const zone=useRef<HTMLDivElement>(null);
  const host=zone.current?.closest(".st-tree");
  const cancel=()=>{
    dragged.current=!!pointer.current || dragged.current;
    pointer.current=null;
    start("");
    select("");
    draw(undefined);
  };
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>notify(undefined),notice.undo?7000:2600);
    return ()=>clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    if(!from && !selection)return;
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
  },[from,selection]);
  function connect(source:string,target:string){
    if(!tools.labels.has(source) || !tools.labels.has(target))return;
    const error=tools.connect(source,target);
    notify(error?{message:error}:undefined);
  }
  function finish(source:string,to?:string){
    zone.current?.querySelector<HTMLButtonElement>(".st-link-port[aria-pressed=true]")?.focus({preventScroll:true});
    cancel();
    if(to && to!==source)connect(source,to);
  }
  function remove(edge:Routes[number]){
    cancel();
    tools.remove(edge.source,edge.target);
    notify({message:"已删除连线",undo:edge});
  }
  function target(e:PointerEvent){
    const el=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>("[data-milestone-target]");
    return el && zone.current?.contains(el) ? el.dataset.milestoneTarget : undefined;
  }
  if(tools.labels.size<2)return null;
  return <div className="st-link-tools" ref={zone}>
    {!from && <svg className="st-link-paths" width="1" height="1">
      {edges.map(edge=><polyline key={edge.id} fill="none" tabIndex={0} role="button"
        aria-label={"选择连线："+tools.labels.get(edge.source)+" → "+tools.labels.get(edge.target)}
        aria-pressed={edge===selected} points={edge.points.map(p=>p.x+","+p.y).join(" ")}
        onClick={e=>{e.currentTarget.focus({preventScroll:true});select(edge.id);}}
        onKeyDown={e=>{
          if(e.key==="Enter" || e.key===" "){e.preventDefault();select(edge.id);}
          if(e.key==="Delete" || e.key==="Backspace"){
            e.preventDefault();
            e.stopPropagation();
            if(!e.repeat)remove(edge);
          }
        }}/>)}
    </svg>}
    {selected && <button type="button" className="st-link-delete" style={midpoint(selected)}
      aria-label="删除连线" onClick={()=>remove(selected)}><Trash2 size={16} aria-hidden/></button>}
    {points.map(({id,x,y})=>{
      const name=tools.labels.get(id);
      if(!name)return null;
      if(from && id!==from)return <button key={id} type="button" className="st-link-target"
        style={{left:x,top:y}} data-milestone-target={id} data-over={line?.target===id}
        aria-label={"连接到"+name} onClick={()=>finish(from,id)}/>;
      return <button key={id} type="button" className="st-link-port" style={{left:x+92,top:y}}
        aria-label={from?"取消连线":"从"+name+"连线"} aria-pressed={!!from}
        onPointerDown={e=>{
          dragged.current=false;
          if(from || !e.isPrimary || e.button!==0)return;
          e.stopPropagation();
          select("");
          const rect=e.currentTarget.getBoundingClientRect();
          pointer.current={id:e.pointerId,x:rect.left+rect.width/2,y:rect.top+rect.height/2,moving:false};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e=>{
          const drag=pointer.current;
          if(!drag || drag.id!==e.pointerId || !drag.moving && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<7)return;
          drag.moving=true;
          dragged.current=true;
          start(id);
          draw({x:drag.x,y:drag.y,toX:e.clientX,toY:e.clientY,target:target(e)});
        }}
        onPointerUp={e=>{
          const drag=pointer.current;
          if(!drag || drag.id!==e.pointerId)return;
          pointer.current=null;
          if(drag.moving)finish(id,target(e));
        }}
        onLostPointerCapture={()=>{if(pointer.current)cancel();}}
        onClick={e=>{
          // A captured drag also dispatches a click on its source.
          if(e.detail && dragged.current)return;
          select("");
          if(from)cancel();else start(id);
        }}>
        {from?<X size={14} aria-hidden/>:<span/>}
      </button>;
    })}
    {line && createPortal(<svg aria-hidden className="st-link-line">
      <line x1={line.x} y1={line.y} x2={line.toX} y2={line.toY}/>
    </svg>,document.body)}
    {notice && host && createPortal(<div role="status" className="st-link-notice">
      {notice.message}
      {notice.undo && <Button size="32" variant="ghost" icon={<Undo2 size={14} aria-hidden/>}
        onClick={()=>{if(notice.undo)connect(notice.undo.source,notice.undo.target);}}>撤销</Button>}
    </div>,host)}
  </div>;
}
