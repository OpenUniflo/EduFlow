import {useState} from "react";
import {keepNewCourseText,readNewCourseText,type NewCourseText} from "../authoring/courseEditorInputs";

export function useNewCourseText(owner:string){
  const [draft,setDraft]=useState(()=>({owner,...readNewCourseText(owner)}));
  const text=draft.owner===owner ? draft : readNewCourseText(owner);
  function change(fields:Partial<NewCourseText>){
    const next={...text,...fields,owner};
    setDraft(next);
    keepNewCourseText(owner,next);
  }
  return {text,change,clear:()=>change({title:"",goal:"",description:""})};
}
