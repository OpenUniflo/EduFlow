import { z } from "zod";
import { replayLimit as LIMIT,replayObject,ReplayObjects,sourceTarget,type ReplayObject,type ResolveReplayObjects } from "./replayObjects.js";
import { directoryReference, mentionReference, selectedDirectoryItem, type DirectoryItem } from "../course/classroom/courseDirectory.js";

const reference = z.string().min(1).max(512).refine(id=>directoryReference(id) || !!sourceTarget(id));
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
export async function replayScopeForHistory(rows:readonly {role:unknown;proof:unknown}[],read:Reader,objects?:ReplayObjects):Promise<ReplayScope|undefined>{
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
      const standard=[...ids].filter(directoryReference);
      if(standard.length){
        const active=new Set((await read()).map(item=>item.id));
        if(standard.some(id=>!active.has(id)))return;
      }
      const specific=[...ids].filter(id=>!directoryReference(id));
      if(specific.length){
        const checked=await objects?.lookup(specific.map(id=>sourceTarget(id)!));
        if(!checked || checked.length!==specific.length || checked.some(id=>!ids.has(id)))return;
      }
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
  private readonly requested=new Map<string,ReplayObject>();
  private readonly objects?:ReplayObjects;
  private action?:Extract<ReplayObject,{kind:"action"}>;
  constructor(private readonly read:Reader,resolve?:ResolveReplayObjects){
    if(resolve)this.objects=new ReplayObjects(resolve);
  }

  private remember(value:unknown){
    const result=replayObject.safeParse(value);
    if(!result.success){this.invalid=true;return;}
    const target=result.data;
    if(target.kind==="action" && !this.action)this.action=target;
    this.requested.set(JSON.stringify(target),target);
    if(this.requested.size>LIMIT)this.invalid=true;
  }

  private point(value:unknown){this.remember({kind:"point",id:value});}
  private micro(input:unknown,scope?:string){
    const value=row(input);
    const id=value.pathId ?? value.microPathId ?? value.id;
    if(id && this.action?.path===id)return;
    this.remember({kind:"micro",id,course:scope??text(value.courseId),point:text(value.knowledgeId)});
  }

  private add(target:Partial<DirectoryItem>){
    if(this.invalid)return;
    this.targets.set(JSON.stringify(target),target);
    if(this.targets.size>LIMIT*6)this.invalid=true;
  }

  mentions(ids:readonly string[]){
    for(const id of ids){
      if(id.startsWith("knowledge:")){this.point(id.slice("knowledge:".length));continue;}
      if(mentionReference(id)){this.add({id});continue;}
      if(!reference.safeParse(id).success){this.invalid=true;break;}
      const target=sourceTarget(id);
      if(target)this.requested.set(JSON.stringify(target),target);
      else this.add({id});
    }
  }

  /** A later answer may paraphrase a previously authorized one. Carry
   * its dependencies forward even when the follow-up has no new tag. */
  async includeHistory(rows:readonly {role:unknown;proof:unknown}[]){
    const current=await this.proof();
    if(!current)return false;
    const previous=await replayScopeForHistory(rows,this.read,this.objects);
    if(!previous || new Set([...current.ids,...previous.ids]).size>LIMIT)return false;
    this.mentions(previous.ids);
    return true;
  }

  select(input:unknown){
    const value=row(input);
    const classEntryId=text(value.classEntryId);
    const courseId=text(value.courseId);
    if(value.actionRunId){
      if(classEntryId){this.invalid=true;return;}
      this.remember({kind:"action",id:value.actionRunId,course:courseId,
        point:text(value.knowledgeId),task:text(value.assignmentId),path:text(value.microPathId)});
    }else if(value.microPathId || value.pathId){
      if(classEntryId){this.invalid=true;return;}
      this.micro(value);
    }else if(classEntryId){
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
      if(assignmentId && value.attemptId)this.remember({kind:"receipt",id:value.attemptId,course:courseId,
        task:assignmentId,result:value.resultId,expected:revision});
      else if(assignmentId)this.add({courseId,revision,assignmentId});
      else if(value.materialId)this.add({courseId,revision,materialId:text(value.materialId),kind:"material"});
      else if(pointId)this.add({courseId,revision,pointId,chapterId:text(value.chapterId),lessonId:text(value.lessonId),positionId:text(value.positionId)});
      else this.add({courseId,kind:"course",revision:text(value.revision)});
    }else if(value.knowledgeId || value.nodeId)this.point(value.knowledgeId ?? value.nodeId);
    else if(value.assignmentId || value.classDeliveryId || value.classReceiptId || value.classPointId)this.invalid=true;
  }

  facts(result:unknown){
    const data=row(result);
    if(data.unavailable===true || data.error){this.invalid=true;return;}
    const study=row(data.nextStudy);
    if(study.path)this.add({path:text(study.path)});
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
    if(attemptId){
      if(this.action)this.remember({...this.action,attempt:attemptId});
      // A selected receipt already has its exact proof. Personal submissions
      // deliberately have no entry in the searchable directory.
      else if(![...this.requested.values()].some(t=>t.kind==="receipt" && t.id===attemptId))this.add({attemptId});
    }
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
    if((data.cardType==="material" || data.cardType==="practice" || data.cardType==="submission") && !text(data.revision)){this.invalid=true;return;}
    if(Array.isArray(data.targetKnowledgeIds))data.targetKnowledgeIds.forEach(id=>this.point(id));
    if(Array.isArray(data.courseIds)){
      if(!data.courseIds.length)this.invalid=true;
      for(const id of data.courseIds){
        const courseId=text(id);
        if(!courseId)this.invalid=true;
        else this.add({courseId,kind:"course"});
      }
    }else if(text(data.courseId) || text(data.nodeId) || text(data.pathId))this.select(data);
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
      case "getKnowledge":
        this.point(row(input).nodeId);return;
      case "searchKnowledge":
        if(!Array.isArray(output)){this.invalid=true;return;}
        output.forEach(item=>this.point(row(item).id));return;
      case "getKnowledgeNeighbors":
        if(!Array.isArray(output)){this.invalid=true;return;}
        this.point(row(input).nodeId);
        for(const item of output){
          const edge=row(item);
          this.remember({kind:"edge",id:edge.id,source:edge.sourceId,target:edge.targetId,relation:edge.relation});
          this.point(edge.sourceId);this.point(edge.targetId);
        }
        return;
      case "getMicroContext":
        if(!value.path){this.invalid=true;return;}
        this.micro(value.path,text(value.contextCourseId));return;
      case "searchMicro":
        if(!Array.isArray(value.micros)){this.invalid=true;return;}
        for(const item of value.micros)this.micro(item,row(item).inCurrentCourse?text(value.currentCourseId):undefined);
        return;
      case "getCurrentContext":
        if(value.classroom)this.facts(value.classroom);
        if(value.assignment)this.assignment(value.assignment);
        if(value.practiceReview)this.facts(value.practiceReview);
        if(value.learner)this.learner(value.learner);
        if(value.knowledge)this.point(row(value.knowledge).id);
        return;
      case "getLearnerState":
        this.learner(value);return;
      case "getClasswork":
      case "getCourseContext":
      case "getAssignmentContext":
      case "getMaterialContext":
      case "searchMaterials":
      case "searchMaterialContent":
        if(name==="getAssignmentContext" && value.practiceReview){this.facts(value.practiceReview);return;}
        this.select(value.revision?{...row(input),revision:value.revision}:input);
        if(name==="getClasswork")this.facts(value);
        if(name==="getAssignmentContext")this.assignment(value);
        return;
      case "getNavigationDecision":
      case "openWorkspacePanel":
        if(text(row(input).courseId))this.select(input);
        else if(text(value.courseId))this.select(value);
        else this.invalid=true;
        return;
      default:this.invalid=true;
    }
  }

  private learner(input:unknown){
    const {knowledgeStates,courseStates}=row(input);
    if(Array.isArray(knowledgeStates))for(const item of knowledgeStates)this.point(row(item).nodeId);
    if(Array.isArray(courseStates))for(const item of courseStates)this.select(item);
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
    try{
      const extra=this.requested.size?await this.objects?.lookup([...this.requested.values()]):[];
      if(!extra)return;
      const directory=this.targets.size?await this.read():[];
      const ids=new Set<string>(extra);
      for(const target of this.targets.values()){
        if(target.id){
          const item=selectedDirectoryItem(directory,target.id);
          if(!item)return;
          ids.add(item.id);
          if(ids.size>LIMIT)return;
          continue;
        }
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
