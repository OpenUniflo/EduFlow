import { releaseHeaders } from "../../../api/_lib/http.js";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,basename} from "node:path";
import {buildCatalog} from "../../../scripts/aws/publish-catalog.mjs";
import courses from "../../../api/_handlers/courses";
import micro from "../../../api/_handlers/micro";
import knowledge from "../../../api/knowledge";

/** Exercise the actual static publisher against anonymous handlers backed
 * by the disposable database, without any network access outside localhost. */
export async function refreshCatalog(course:string,expected:string,privateId:string) {
  const saved=globalThis.fetch;
  const temporary=await mkdtemp(join(tmpdir(),"eduflow-preview-catalog-"));
  const origin="https://catalog.invalid";
  const handlers={"/api/courses":courses,"/api/knowledge":knowledge,"/api/micro":micro};
  try {
    globalThis.fetch=async (input,init)=>{
      const url=new URL(String(input));
      if(url.origin!==origin)return saved(input,init);
      const handler=handlers[url.pathname];
      assert.ok(handler);
      let response:Response|undefined;
      let status=200;
      await handler({headers: releaseHeaders(),method:init?.method??"GET",body:init?.body?JSON.parse(String(init.body)):undefined,query:{}} as any,{
        setHeader(){},status(n){status=n;return this;},json(data){response=Response.json(data,{status});}
      } as any);
      assert.ok(response);
      return response;
    };
    await buildCatalog(temporary,origin);
    const load=async name=>JSON.parse(await readFile(join(temporary,basename(name)),"utf8"));
    const {files}=await load("manifest.json");
    const published=await load(files.courses);
    const version=published.courses.find(entry=>entry.course.id===course);
    assert.equal(version.editionMap.chapters[0].nodes[0].content,expected);
    for(const path of Object.values(files)){
      const serialized=JSON.stringify(await load(path));
      assert.ok(!serialized.includes(privateId));
      assert.ok(!serialized.includes('"review_tasks"'));
    }
    console.log("PASS A58 anonymous static refresh and reload without private copies or evaluation terms");
  } finally {
    globalThis.fetch=saved;
    await rm(temporary,{recursive:true,force:true});
  }
}
