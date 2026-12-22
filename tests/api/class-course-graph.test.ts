import { createClient } from "@supabase/supabase-js";
import { describe, it, expect } from "vitest";
import { readClassCourseCounts, readClassCourseGraph, readClassPrerequisites } from "../../api/_lib/classCourseGraph";
import type { ClassCourseMap } from "../../src/features/course/classroom/courseMap";

const map: ClassCourseMap = {
  title: "Course",
  chapters: [{id: "chapter", title: "Chapter", nodes: ["n", "k"].map(id => ({
    id, title: id, content: id, materials: [], tasks: [],
  }))}],
  relations: [{ id: "old", source: "n", target: "k" }],
};

function client(rows: Record<string, unknown[]>, urls: URL[]) {
  return createClient("https://example.invalid", "test", {global: {
    fetch: async input => {
      const url = new URL(String(input));
      urls.push(url);
      return Response.json(rows[url.pathname.split("/").pop()!] ?? []);
    },
  }});
}

describe("authorized class course projections", () => {
  it("keeps the actual node scope and omits unsupported knowledge and legacy relations", async () => {
    const urls: URL[] = [];
    const db = client({
      knowledge_nodes: [
        {id:"n", scope:"user", owner_id:"teacher", status:"active", node_type:"procedural", current_revision_id:"rev", provenance:[{source:"class-course",courseId:"course"}]},
        {id:"k", scope:"global", status:"active", node_type:"conceptual", current_revision_id:"other", provenance:[]},
        {id:"unissued", scope:"global"},
      ],
      knowledge_edges: [{id:"old", source_node_id:"k", target_node_id:"n", prerequisite_strength:"hard"}],
    }, urls);
    const result = await readClassCourseGraph(db, "course", map);
    expect(result.nodes.map(n => [n.id, n.scope, n.type])).toEqual([["n","user","procedural"],["k","global","conceptual"]]);
    expect(result.edges).toEqual([]);
    expect(urls[1].searchParams.get("id")).toBe("in.(old)");
  });

  it("counts knowledge only on the issued edition and only for the learner", async () => {
    const urls: URL[] = [];
    const db = client({
      class_course_editions: [{revision:7,course_map:map}],
      user_knowledge_states: [{node_id:"n",status:"practicing"},{node_id:"k",status:"learning"}],
    }, urls);
    const rows = await readClassCourseCounts(db, "student", [
      {id:"d1", classId:"a", courseId:"c", revision:5, publishedAt:"2026-01-01"},
      {id:"d2", classId:"a", courseId:"c", revision:7, publishedAt:"2026-01-02"},
    ]);
    expect(rows).toEqual([{classId:"a",courseId:"c",revision:7,chapterCount:1,knowledgeCount:2,learnedCount:1}]);
    expect(urls[0].searchParams.get("revision")).toBe("in.(7)");
    expect(urls[1].searchParams.get("user_id")).toBe("eq.student");
    expect(urls[1].searchParams.get("node_id")).toBe("in.(n,k)");
  });
});

it("keeps cross-batch prerequisites after a full page, filtering targets outside the course", async()=>{
  const ids=Array.from({length:1001},(_,i)=>"课程学习点".repeat(3)+i);
  const urls:URL[]=[];
  const db=createClient("https://example.invalid","test",{global:{
    fetch:async input=>{
      const url=new URL(String(input));
      urls.push(url);
      const source=url.searchParams.get("source_node_id")!;
      const edge={id:"cross",source_node_id:ids[0],target_node_id:ids[1000]};
      if(!source.startsWith("in.("+ids[0]+","))return Response.json([]);
      if(url.searchParams.get("offset")==="500")return Response.json([edge]);
      return Response.json(Array.from({length:500},(_,i)=>({...edge,id:String(i),target_node_id:"outside"})));
    },
  }});
  expect(await readClassPrerequisites(db,[...ids,ids[0]])).toEqual([
    {id:"cross",source_node_id:ids[0],target_node_id:ids[1000]},
  ]);
  expect(urls.every(url=>url.href.length<4600)).toBe(true);
  expect(urls.filter(url=>url.searchParams.get("offset")==="0")
    .flatMap(url=>url.searchParams.get("source_node_id")!.slice(4,-1).split(","))).toEqual(ids);
});
