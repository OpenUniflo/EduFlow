import {expect,it,vi} from "vitest";
import {ApiKnowledgeRepository} from "@/features/knowledge/repository/ApiKnowledgeRepository";
import {ApiCourseRepository} from "./ApiCourseRepository";

const load=vi.hoisted(()=>vi.fn());
vi.mock("@/shared/api/apiClient",()=>({apiRequest:load}));

it("drops a private course response that arrives after sign out",async()=>{
  const repository=new ApiCourseRepository(new ApiKnowledgeRepository());
  let resolve!:(response:unknown)=>void;
  load.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  const earlier=repository.hydrate("a");
  repository.resetAuthenticatedState();
  resolve({courses:[{course:{id:"private"}}]});
  await earlier;
  expect(repository.listCourseRuntimes()).toEqual([]);
  expect(repository.catalogSource).toBeUndefined();
});
