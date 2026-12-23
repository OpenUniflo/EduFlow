import assert from "node:assert/strict";
import type {CourseMapNode} from "../../../src/features/course/classroom/courseMap";

/** Material content and stable segment IDs survive a copy. The placement
 * belongs to the new point, with a distinct link identity. */
export function assertSameMaterials(before:CourseMapNode,after:CourseMapNode){
  const normalize=(point:CourseMapNode)=>point.materials.map(m=>({
    ...m,links:m.links?.map(link=>{
      assert.equal(link.nodeId,point.id);
      assert.ok(link.id && m.segments?.some(s=>s.id===link.segmentId));
      return {materialId:link.materialId,segmentId:link.segmentId,role:link.role};
    }),
  }));
  assert.deepEqual(normalize(before),normalize(after));
  assert.ok(before.materials[0].links?.length);
  if(before.id===after.id)assert.deepEqual(before.materials,after.materials);
  else assert.notEqual(before.materials[0].links![0].id,after.materials[0].links![0].id);
}
