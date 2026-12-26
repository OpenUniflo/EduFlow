import { z } from "zod";
import { directoryReference, type DirectoryItem } from "../course/classroom/courseDirectory.js";

const LIMIT = 32;
const reference = z.string().min(1).max(512).refine(directoryReference);
const replay = z.object({version:z.literal(1),ids:z.array(reference).max(LIMIT)}).strict();
export type ReplayScope=z.infer<typeof replay>;
type Reader=()=>Promise<readonly DirectoryItem[]>;
type Row=Record<string,unknown>;
const row=(value:unknown):Row=>value && typeof value==="object" && !Array.isArray(value)?value as Row:{};
const text=(value:unknown)=>typeof value==="string" && value?value:undefined;

/** One authenticated directory read per turn, whether a previous turn
 * contains one reference or several. A promise never crosses sessions. */
export function replayDirectory(load:Reader):Reader{
  let active:ReturnType<Reader>|undefined;
  return ()=>active??=load();
}

/** Both halves of every turn selected for replay need their own proof.
 * An empty, checked set is distinct from a legacy or unchecked row. */
export async function replayScopeForHistory(rows:readonly {role:unknown;proof:unknown}[],read:Reader):Promise<ReplayScope|undefined>{
  if(rows.length>30 || rows.length%2!==0)return;
  const ids=new Set<string>();
  for(const [index,{proof,role}] of rows.entries()){
    const checked=replay.safeParse(proof);
    if(!checked.success || role!==(index%2?"assistant":"user"))return;
    for(const id of checked.data.ids)ids.add(id);
    if(ids.size>LIMIT)return;
  }
  if(ids.size){
    try{
      const active=new Set((await read()).map(item=>item.id));
      if([...ids].some(id=>!active.has(id)))return;
    }catch{return;}
  }
  return {version:1,ids:[...ids]};
}

/** Keep only lookups against this reader's authorized directory. Neither
 * model content, tool payloads nor display labels are part of the proof. */
export class ReplaySources {
  private readonly targets=new Map<string,Partial<DirectoryItem>>();
  private invalid=false;
  private readonly tools=new Set<string>();
  constructor(private readonly read:Reader){}

  private add(target:Partial<DirectoryItem>){
    if(this.invalid)return;
    this.targets.set(JSON.stringify(target),target);
    if(this.targets.size>LIMIT*6)this.invalid=true;
  }

  mentions(ids:readonly string[]){
    for(const id of ids){
      if(!reference.safeParse(id).success){this.invalid=true;break;}
      this.add({id});
    }
  }

  /** A later answer may paraphrase a previously authorized one. Carry
   * its dependencies forward even when the follow-up has no new tag. */
  async includeHistory(rows:readonly {role:unknown;proof:unknown}[]){
    const current=await this.proof();
    if(!current)return false;
    const previous=await replayScopeForHistory(rows,this.read);
    if(!previous || new Set([...current.ids,...previous.ids]).size>LIMIT)return false;
    this.mentions(previous.ids);
    return true;
  }

  select(input:unknown){
    const value=row(input);
    if(value.actionRunId || value.microPathId || value.pathId){this.invalid=true;return;}
    const classEntryId=text(value.classEntryId);
    const courseId=text(value.courseId);
    if(classEntryId){
      const classDeliveryId=text(value.classDeliveryId);
      const classPointId=text(value.classPointId);
      if(classDeliveryId){
        this.add({classDeliveryId,classReceiptId:text(value.classReceiptId)});
        if(classEntryId!==classDeliveryId)this.add({classEntryId,kind:"course"});
      }
      else if(classPointId)this.add({classEntryId,classPointId,chapterId:text(value.classChapterId),
        lessonId:text(value.classLessonId),positionId:text(value.classPositionId)});
      else this.add({classEntryId,kind:"course"});
    }else if(courseId){
      const assignmentId=text(value.assignmentId);
      const pointId=text(value.knowledgeId);
      const revision=text(value.revision);
      if(assignmentId)this.add({courseId,revision,assignmentId,attemptId:text(value.attemptId)});
      else if(pointId)this.add({courseId,revision,pointId,chapterId:text(value.chapterId),lessonId:text(value.lessonId),positionId:text(value.positionId)});
      else this.add({courseId,kind:"course",revision:text(value.revision)});
    }else if(value.knowledgeId || value.assignmentId || value.classDeliveryId || value.classReceiptId || value.classPointId)this.invalid=true;
  }

  facts(result:unknown){
    const data=row(result);
    if(data.unavailable===true || data.error){this.invalid=true;return;}
    const next=row(data.nextTask);
    if(data.nextTask){
      const links=Array.isArray(next.chooseChapter)?next.chooseChapter:[next];
      for(const link of links){
        const address=text(row(link).path);
        const tasks=address && new URLSearchParams(address.split("?")[1]).getAll("task");
        if(!tasks || tasks.length!==1 || !tasks[0])this.invalid=true;
        else this.add({classDeliveryId:tasks[0]});
      }
    }
    const attemptId=text(row(data.attempt).id);
    if(attemptId)this.add({attemptId});
    const path=text(row(data.receipt).path);
    if(path)this.add({path});
    if(data.receipt && !path)this.invalid=true;
    if(Array.isArray(data.catalog))for(const item of data.catalog){
      const courseId=text(row(item).id);
      if(!courseId)this.invalid=true;
      else this.add({courseId,kind:"course"});
    }
  }

  private card(input:unknown){
    const data=row(input);
    if(Array.isArray(data.courseIds)){
      if(!data.courseIds.length)this.invalid=true;
      for(const id of data.courseIds){
        const courseId=text(id);
        if(!courseId)this.invalid=true;
        else this.add({courseId,kind:"course"});
      }
    }else if(text(data.courseId))this.select(data);
    else this.invalid=true;
  }

  tool(name:string,input:unknown,output:unknown){
    this.tools.add(name);
    const value=row(output);
    if(value.error || value.unavailable){this.invalid=true;return;}
    switch(name){
      case "suggestFollowUps":return;
      case "displayCard":if(value.card)this.card(value.card);return;
      case "findClasswork":
      case "searchCourses":{
        const entries=name==="findClasswork"?value.matches:output;
        if(!Array.isArray(entries) || entries.length>LIMIT){this.invalid=true;return;}
        this.mentions(entries.map(item=>text(row(item).id)??""));return;
      }
      case "getCurrentContext":
        if(value.classroom)this.facts(value.classroom);
        if(value.assignment)this.assignment(value.assignment);
        return;
      case "getClasswork":
      case "getCourseContext":
      case "getAssignmentContext":
      case "getMaterialContext":
      case "searchMaterials":
      case "searchMaterialContent":
        this.select(input);
        if(name==="getClasswork")this.facts(value);
        if(name==="getAssignmentContext")this.assignment(value);
        return;
      case "getNavigationDecision":
      case "openWorkspacePanel":
      case "getLearnerState":
        if(text(row(input).courseId))this.select(input);
        else if(text(value.courseId))this.select(value);
        else this.invalid=true;
        return;
      default:this.invalid=true;
    }
  }

  private assignment(input:unknown){
    const attempts=row(input).mySubmissions;
    if(Array.isArray(attempts))for(const attempt of attempts){
      const attemptId=text(row(attempt).attemptId);
      if(!attemptId)this.invalid=true;
      else this.add({attemptId});
    }
  }

  async proof(parts?:readonly unknown[]):Promise<ReplayScope|undefined>{
    for(const part of parts??[]){
      const {type,data,output}=row(part);
      if(type==="tool-displayCard")this.card(row(output).card);
      if(type==="data-write-result")this.invalid=true;
      if(type==="data-tool-progress" && !this.tools.has(String(row(data).toolName)))this.invalid=true;
    }
    if(this.invalid)return;
    if(!this.targets.size)return {version:1,ids:[]};
    try{
      const directory=await this.read();
      const ids=new Set<string>();
      for(const target of this.targets.values()){
        const fields=Object.entries(target);
        const matches=directory.filter(item=>
          // An absent attempt/receipt in a selected task means the task,
          // not every historical submission with the same composite key.
          (!target.courseId || !item.classEntryId) &&
          (!target.assignmentId || target.attemptId===item.attemptId) &&
          (!target.classDeliveryId || target.classReceiptId===item.classReceiptId) &&
          fields.every(([key,value])=>value===undefined || item[key as keyof DirectoryItem]===value));
        if(!matches.length)return;
        for(const match of matches){
          ids.add(match.id);
          if(ids.size>LIMIT)return;
        }
      }
      return replay.parse({version:1,ids:[...ids]});
    }catch{return undefined;}
  }
}
