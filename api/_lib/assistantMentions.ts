import type { SupabaseClient } from "@supabase/supabase-js";
import { directoryMention,selectedDirectoryItem } from "../../src/features/course/classroom/courseDirectory.js";
import { ApiError } from "./http.js";
import { courseDirectory } from "./courseDirectory.js";
import { fetchAllNavigationRows,fetchNavigationRowsByChunks } from "./rowChunks.js";

function requestedIds(input:unknown):string[]|undefined{
  if(input===undefined)return;
  if(typeof input==="string" && input.length<=4096){
    try {
      const values:unknown=JSON.parse(input);
      if(Array.isArray(values) && values.length>0 && values.length<=6 &&
        values.every(id=>typeof id==="string" && id.length>0 && id.length<=512))return [...new Set<string>(values)];
    }catch{ /* Reject invalid input instead of returning unrelated suggestions. */ }
  }
  throw new ApiError(400,"invalid_assistant_mentions","提及对象无效。");
}

/** Search and chip revalidation use the same learner-authorized reader.
 * Only identifiers and display labels leave this endpoint. */
export async function assistantMentions(client:SupabaseClient,db:SupabaseClient,actor:string,input?:unknown){
  const selected=requestedIds(input);
  const source=()=>client.from("knowledge_nodes").select("id,title,description").eq("status","active");
  const standalone="knowledge:";
  const [directory,points]=await Promise.all([
    selected?.every(id=>id.startsWith(standalone))?[]:courseDirectory(client,db,actor,true),
    selected ? fetchNavigationRowsByChunks(
      selected.filter(id=>id.startsWith(standalone)).map(id=>id.slice(standalone.length)),
      ids=>source().in("id",ids).order("id"),"Selected learning points")
      : fetchAllNavigationRows(source().order("id"),"Mention learning points"),
  ]);
  const items:(Omit<ReturnType<typeof directoryMention>,"path"> & {path?:string;search?:string})[]=[];
  if(selected){
    for(const value of selected) {
      const item=selectedDirectoryItem(directory,value);
      if(item)items.push({...directoryMention(item),id:value,value});
    }
  }else for(const item of directory)items.push(directoryMention(item));
  for(const row of points){
    const id=standalone+row.id;
    items.push({id,value:id,label:String(row.title),kind:"knowledge",meta:"学习点",search:String(row.description??"")+" 学习点"});
  }
  return items;
}
