import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Check, ListOrdered, MoreHorizontal, Pencil, Plus } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { ModalDialog } from "@/shared/ui/ModalDialog";
import { StudyRoad } from "../path/StudyRoad";
import type { ClassCourseMap } from "./courseMap";
import { ChapterAdd, RouteTools } from "./ClassRouteTools";
import { ChapterName, RemoveChapter, type ChapterActions } from "./ClassChapterTools";
import "./trail.css";

// Only the authoring controls are specific to the editor. Keep one route,
// including its scrollport, mounted across selection and ordering changes.
export function ClassTrail({chapters, actions, ...road}: ComponentProps<typeof StudyRoad> & {
  chapters:ClassCourseMap["chapters"];
  actions?:ChapterActions & {saving:boolean};
}) {
  const [sorting, setSorting] = useState(false);
  const [managing, manage] = useState("");
  const sortButton = useRef<HTMLButtonElement>(null);
  const chapter = chapters.find(ch=>ch.id===managing);
  const ordering = sorting && !road.detail;
  useEffect(()=>{
    if(road.detail)setSorting(false);
  },[road.detail]);
  useEffect(()=>{
    if(!ordering)return;
    function cancel(event:KeyboardEvent) {
      if(event.key!=="Escape" || event.defaultPrevented ||
        document.querySelector('dialog[open], [aria-modal="true"], .cw-tool-menu[open]'))return;
      event.preventDefault();
      setSorting(false);
      sortButton.current?.focus({preventScroll:true});
    }
    document.addEventListener("keydown",cancel);
    return ()=>document.removeEventListener("keydown",cancel);
  },[ordering]);
  function dismiss(){
    if(actions?.naming)actions.editName(null);
    manage("");
  }
  return <>
    <StudyRoad {...road} editing={actions && {
      chapters: chapters.map((ch,i)=>({id:ch.id,title:ch.title,number:i+1})),
      toolbar:!road.detail && road.plan.points.length>0 && <Button ref={sortButton} className="ct-sort"
        variant={ordering?"primary":"secondary"} icon={ordering?<Check size={16}/>:<ListOrdered size={16}/>}
        aria-pressed={ordering} onClick={()=>setSorting(!ordering)}>{ordering?"完成排序":"调整顺序"}</Button>,
      manage:(ch,closeMenu)=>!ordering && <button type="button" aria-label={"管理章节："+ch.title}
        title="管理章节" onClick={()=>{closeMenu();manage(ch.id);}}><MoreHorizontal size={17}/></button>,
      orderPoint: ordering ? point=><RouteTools step={point} actions={actions} chapters={chapters}/> : undefined,
      chapterEnd:(ch,empty)=>empty && <ChapterAdd chapter={ch.id} label={ch.title} actions={actions}/>,
    }}/>
    {actions && chapter && <ModalDialog aria-label="管理章节" className="cw-dialog cw-card ct-manage" onDismiss={dismiss}>
      <h2>{chapter.title}</h2>
      {actions.openChapterIds && <p>{actions.openChapterIds.includes(chapter.id)?"草稿开放":"草稿未开放"}</p>}
      {actions.naming===chapter.id ?
        <ChapterName dialog name={chapter.title} value={actions.nameValue} change={actions.changeName}
          taken={chapters.map(ch=>ch.title)} save={name=>actions.rename(chapter.id,name)} close={dismiss}/>
        : <div>
          <Button icon={<Plus size={16}/>} disabled={actions.saving} onClick={()=>{dismiss();actions.insert(chapter.id);}}>添加学习点</Button>
          <Button icon={<Pencil size={16}/>} disabled={actions.saving} onClick={()=>actions.editName(chapter.id)}>编辑章名</Button>
          <Button icon={<Plus size={16}/>} disabled={actions.saving} onClick={()=>{dismiss();actions.create(chapter.id);}}>在本章后添加章节</Button>
          <RemoveChapter dismiss={dismiss} actions={actions} id={chapter.id} name={chapter.title} label="移除章节"/>
        </div>}
      <footer><Button variant="ghost" onClick={dismiss}>关闭</Button></footer>
    </ModalDialog>}
  </>;
}
