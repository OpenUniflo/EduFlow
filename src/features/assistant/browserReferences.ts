import { classRequest } from "@/features/course/classroom/client";
import { replayLimit,type ReplayObject,type ResolveReplayObjects } from "./replayObjects";

export async function checkAccount(account:string) {
  const {supabaseClient}=await import("@/shared/api/supabaseClient");
  if((await supabaseClient.auth.getSession()).data.session?.user.id!==account) throw Error("账号已切换，请刷新页面。");
}

export function accountReferences(account:string):ResolveReplayObjects {
  return async targets=>{
    await checkAccount(account);
    const result=await classRequest<{versions:(string|null)[]}>("assistant-references",{},targets);
    await checkAccount(account);
    return result.versions;
  };
}

// Cards restored by one render share a bounded request, never a cached grant.
type Pending={keys:string[];finish:(visible:boolean)=>void};
const queues=new Map<string,Pending[]>();
export function visibleCardSources(account:string,targets:ReplayObject[]){
  return new Promise<boolean>(finish=>{
    const entry={keys:targets.map(target=>JSON.stringify(target)),finish};
    const pending=queues.get(account);
    if(pending){pending.push(entry);return;}
    const batch=[entry];
    queues.set(account,batch);
    queueMicrotask(async()=>{
      queues.delete(account);
      const ids=[...new Set(batch.flatMap(item=>item.keys))];
      const active=new Set<string>();
      const resolve=accountReferences(account);
      for(let i=0;i<ids.length;i+=replayLimit){
        const group=ids.slice(i,i+replayLimit);
        try {
          const versions=await resolve(group.map(key=>JSON.parse(key)));
          if(versions.length===group.length)group.forEach((key,index)=>{if(versions[index])active.add(key);});
        }catch{ /* A failed lookup never keeps a stale card visible. */ }
      }
      for(const {keys,finish} of batch)finish(keys.length>0 && keys.every(key=>active.has(key)));
    });
  });
}
