import {useRef} from "react";
import {ArrowLeft, Eye, FileText, Flag} from "lucide-react";
import {chapterNumberLabel} from "@/shared/learning/chapterNumbering";
import {Button} from "@/shared/ui/Button";
import {SegmentedControl} from "@/shared/ui/SegmentedControl";
import type {ClassCourseMap} from "./courseMap";
import {coursePlacements} from "./coursePlacements";
import {practiceLabel} from "./labels";
import "./courseMilestones.css";

type Controls = {
  marks: ReadonlyMap<string,string>;
  toggle(id:string):void;
};

export function MilestoneButton({id,title,marks,toggle,disabled,filtered}:Controls & {
  id:string;title:string;disabled?:boolean;filtered?:boolean;
}){
  const marked=marks.has(id);
  return <Button variant="ghost" className="cw-mark" aria-pressed={marked} disabled={disabled}
    aria-label={title+" · 设为里程碑"} title={marked?"取消里程碑标记":"设为里程碑"}
    icon={<Flag size={16} aria-hidden/>} onClick={event=>{if(!filtered || event.detail<2)toggle(id);}}>
    {marked?"已设为里程碑":"设为里程碑"}
  </Button>;
}

export function CourseMilestones({map,marks,toggle,names,titles,only,filter,preview,back,sample}:Controls & {
  map:ClassCourseMap;names:ReadonlyMap<string,string>;titles:ReadonlyMap<string,string>;
  only:boolean;filter(only:boolean):void;preview():void;back():void;sample:boolean;
}){
  const list=useRef<HTMLElement>(null);
  // Multiple placements share one task, one flag and one count.
  const seen=new Set<string>();
  let count=0;
  const groups=coursePlacements(map).flatMap(place=>{
    const tasks=place.node.tasks.filter(({id})=>{
      if(seen.has(id))return false;
      seen.add(id);
      if(marks.has(id))count++;
      return !only || marks.has(id);
    });
    return tasks.length ? [{place,tasks}] : [];
  });
  function change(id:string){
    // The toggled row leaves the filtered list. Give keyboard focus a stable home.
    if(only)list.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus({preventScroll:true});
    toggle(id);
  }
  return <main className="cw-page cw-milestones">
    <nav><Button size="32" variant="ghost" icon={<ArrowLeft size={15} aria-hidden/>} onClick={back}>课程编排</Button>
      <span>{map.title}</span></nav>
    <header><h1>{practiceLabel}</h1>
      <Button icon={<Eye size={16} aria-hidden/>} onClick={preview}>学生预览</Button>
    </header>
    <section className="cw-card" ref={list}>
      <SegmentedControl sliding className="cw-desk-tabs" label="筛选实践任务" value={only?"marked":"all"}
        onChange={value=>filter(value==="marked")}
        options={[{value:"all",label:"全部任务 "+seen.size},{value:"marked",label:"里程碑 "+count}]}/>
      {groups.map(({place,tasks})=><section key={place.viewId}>
        <h2><span>{chapterNumberLabel(place.chapterNumber)}</span>{place.node.title}</h2>
        {tasks.map(({id,title})=><div key={id} className="cw-mark-task">
          <strong>{titles.get(id) ?? title}</strong>
          <span>{names.get(id) && names.get(id)!==title && <><FileText size={15} aria-hidden/>{names.get(id)}</>}</span>
          <MilestoneButton id={id} title={titles.get(id) ?? title} marks={marks} filtered={only} toggle={change}/>
        </div>)}
      </section>)}
      {!groups.length && <p role="status">{only?"还没有标记里程碑":"还没有关联实践任务"}
        {only && <Button variant="ghost" onClick={()=>filter(false)}>查看全部任务</Button>}</p>}
    </section>
    <small>{sample?"示例标记仅保留在当前标签页。":"标记仅供本次预览，不随课程发布。"}</small>
  </main>;
}
