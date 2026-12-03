import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({ readiness:vi.fn(), generate:vi.fn() }));
vi.mock("./courseReadiness.js", () => ({courseReadiness:mocks.readiness}));
vi.mock("./llm.js", () => ({createJsonGenerationClient:()=>({generateJson:mocks.generate})}));
import { proposeNodeResources } from "./courseResourceDraft.js";

it("generates every standard across model request batches before saving one proposal", async () => {
  const gaps = Array.from({length:7}, (_, i) => ({
    node_id:"node",id:"criterion-" + i,version:1,title:"Standard " + i,teaching:false,independent_check:false,work:[]
  }));
  mocks.readiness.mockResolvedValue({gaps});
  mocks.generate.mockImplementation(async ({user}) => {
    const {standards} = JSON.parse(user) as {standards:Array<{id:string}>};
    return {value:{items:standards.map(({id}) => ({id,lesson:"A worked demonstration with enough information to follow.",
      practice:{prompt:"Select an example.",options:["One","Two"],correct:0,reason:"It meets the stated conditions."},check:null}))}};
  });
  const course={select:()=>({eq:()=>({single:async()=>({data:{title:"Course"},error:null})})})};
  const insert=vi.fn(()=>({select:()=>({single:async()=>({data:{id:"proposal"},error:null})})}));
  const db = {from:(name:string)=>name==="courses"?course:{insert}} as unknown as SupabaseClient;
  const proposal = await proposeNodeResources(db,"owner","course","node",false);
  expect(proposal.items.map(item=>item.id)).toEqual(gaps.map(gap=>gap.id));
  expect(mocks.generate).toHaveBeenCalledTimes(2);
  expect(insert).toHaveBeenCalledTimes(1);
});
