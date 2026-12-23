import {expect,it} from "vitest";
import {readClassMapPage} from "./classMapPoints";
import {readMapPages} from "../../src/features/course/learningPoints/mapPages";
import type {SupabaseClient} from "@supabase/supabase-js";

function database(size:number,description="Sample") {
  const pages:number[]=[];
  const db={rpc:(name:string,{p_actor,p_offset:start,p_size}:{p_actor:string;p_offset:number;p_size:number})=>{
    expect([name,p_actor]).toEqual(["authorized_point_window","viewer"]);
    pages.push(start);
    const rows=[false,true].flatMap(draft=>Array.from({length:Math.max(0,Math.min(draft?1:size,start+p_size)-start)},(_,index)=>({
      draft,node_id:"p"+(index+start),revision_id:draft?"draft":"issued",course_id:"course",class_id:null,
      authored:true,revision:1,node_type:"conceptual",description,title:"Sample"})));
    return {data:{version:"one",rows},error:null};
  }} as unknown as SupabaseClient;
  return {pages,load:async(offset:number)=>({learningPoints:true,...await readClassMapPage(db,"viewer",offset)})};
}
it("loads beyond the REST cap, overriding only the author's own previous revision",async()=>{
  const {pages,load}=database(1201);
  const {points}=await readMapPages("viewer",load,()=>true);
  expect(pages).toEqual(Array.from({length:13},(_,i)=>i*100));
  expect(points).toHaveLength(1201);
  expect(points[0]).toMatchObject({id:"p0",draft:true,revisionId:"draft"});
  expect(points[points.length-1]?.id).toBe("p1200");
});
it("bounds each response by encoded size and resumes without dropping a point",async()=>{
  const {pages,load}=database(5,"学".repeat(300000));
  expect((await readMapPages("viewer",load,()=>true)).points).toHaveLength(5);
  expect(pages).toEqual([0,2]);
});
it("discards incomplete maps when the session changes, a cursor repeats or loading stops",async()=>{
  const {load}=database(102);
  await expect(readMapPages("viewer",async offset=>offset ? {...await load(offset),viewer:"other"} : load(0),()=>true)).rejects.toThrow();
  await expect(readMapPages("viewer",()=>load(0),()=>true)).rejects.toThrow();
  let live=true;
  await expect(readMapPages("viewer",async offset=>{live=false;return load(offset);},()=>live)).rejects.toThrow();
});

it("A74 discards already downloaded private rows on same-account grant changes",async()=>{
  const {load}=database(111);
  await expect(readMapPages("viewer",async offset=>offset ? {...await load(offset),version:"changed",points:[]} : load(0),()=>true)).rejects.toThrow(/权限/);
});
