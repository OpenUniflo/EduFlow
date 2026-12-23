import {expect,it} from "vitest";
import {editionDraft,editionRelations} from "./editionDraft";
import {referenceBody} from "../learningPoints/reference";

const node={id:"a",title:"A",revisionId:"r1",supplement:"Extra",content:"Body\n\nExtra",materials:[{id:"m",version:4,title:"M",content:""}],tasks:[]};
const edge={id:"old",source:"a",target:"b",strength:"hard" as const};
const map={title:"Test",chapters:[{id:"chapter",title:"Title",nodes:[node,
  {...node,id:"b",content:"Extra",readingRequired:true,minimumReadingSeconds:30}]}],relations:[edge]};
it("A58 reopens published content with its additions, required reading and local relations",()=>{
  const state=editionDraft("c",map,"edition1");
  expect(state).toMatchObject({baseRevision:"edition1",pointReferences:{a:{revisionId:"r1",description:"Body",supplement:"Extra"}},
    materialVersions:{m:4},requiredReadings:["b"],readingSeconds:{b:30}});
  expect(referenceBody(state.pointReferences!.b)).toBe("Extra");
  const current={...edge,id:"live",strength:"soft" as const};
  expect(editionRelations(map,state,[current])).toEqual([edge]);
  state.pointReferences!.a.revisionId="r2";
  expect(editionRelations(map,state,[current])).toEqual([current]);
});
it("A58 refuses inconsistent source proofs",()=>{
  const invalid={...node,content:"Unrelated"};
  expect(()=>editionDraft("c",{...map,chapters:[{...map.chapters[0],nodes:[invalid]}]})).toThrow();
});
