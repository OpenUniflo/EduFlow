import { z } from "zod";

export const replayLimit = 32;
const identity = z.string().min(1).max(240).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
export const replayObject = z.discriminatedUnion("kind", [
  z.object({kind:z.literal("receipt"), id:z.uuid(), course:identity, task:identity,
    result:z.uuid().optional(),expected:identity.optional()}).strict(),
  z.object({kind:z.literal("practice"), id:identity, course:identity, expected:identity}).strict(),
  z.object({kind:z.literal("point"), id:identity,expected:identity.optional()}).strict(),
  z.object({kind:z.literal("edge"), id:identity,source:identity,target:identity,relation:identity.optional()}).strict(),
  z.object({kind:z.literal("micro"), id:identity, course:identity.optional(), point:identity.optional(),expected:z.number().int().positive().optional()}).strict(),
  z.object({kind:z.literal("action"), id:z.uuid(), course:identity, task:identity.optional(),
    path:identity.optional(),point:identity.optional(),attempt:z.uuid().optional()}).strict(),
]);
export type ReplayObject=z.infer<typeof replayObject>;
export type ResolveReplayObjects=(targets:ReplayObject[])=>Promise<(string|null)[]>;

const prefix="source:";
const identityPair=z.tuple([replayObject,z.string().regex(/^[A-Za-z0-9_-]{43}$/)]);
export function sourceRef(target:ReplayObject,version:string){
  return prefix+JSON.stringify([target,version]);
}
export function sourceTarget(id:string):ReplayObject|undefined{
  if(!id.startsWith(prefix))return;
  try{
    const [target,version]=identityPair.parse(JSON.parse(id.slice(prefix.length)));
    if(sourceRef(target,version)===id)return target;
  } catch { /* Malformed or legacy selectors cannot enable replay. */ }
}

/** Cache only within one request. A referenced source that changes version
 * or disappears cannot be substituted by another version or grant. */
export class ReplayObjects {
  private readonly known=new Map<string,string|null>();
  constructor(private readonly resolve:ResolveReplayObjects){}
  async lookup(targets:readonly ReplayObject[]){
    const distinct=new Map(targets.map(target=>[JSON.stringify(target),target]));
    const missing=[...distinct.entries()].filter(([key])=>!this.known.has(key));
    if(missing.length){
      if(missing.length>replayLimit)return;
      const versions=await this.resolve(missing.map(([,target])=>target));
      if(versions.length!==missing.length)return;
      missing.forEach(([key,target],index)=>{
        const version=versions[index];
        this.known.set(key,version?sourceRef(target,version):null);
      });
    }
    const refs:string[]=[];
    for(const key of distinct.keys()){
      const ref=this.known.get(key);
      if(!ref)return;
      refs.push(ref);
    }
    return refs;
  }
}
