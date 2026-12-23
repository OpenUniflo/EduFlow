import {stableJson} from "../classroom/assessment";

type Pending={signature:string;requestId:string};
type Scope={owner:string;course:string;task:string;revision?:number|string;delivery?:string;action?:string;previous?:string};
const volatile=new Map<string,Pending>();
const flights=new Map<string,{body:string;result:Promise<unknown>}>();

/** Session storage contains no work or answer text. The same tab can recover
 * a lost reply after reload. Without secure storage retries stay in memory. */
async function pending(key:string,body:string) {
  let signature=body;
  if(globalThis.crypto?.subtle) {
    const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(body));
    signature=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  }
  const local=volatile.get(key);
  if(local?.signature===signature)return local;
  const next={signature,requestId:crypto.randomUUID()};
  if(signature!==body)try {
    const saved=JSON.parse(sessionStorage.getItem(key)??"null");
    if(saved?.signature===signature && typeof saved.requestId==="string")next.requestId=saved.requestId;
    else sessionStorage.setItem(key,JSON.stringify(next));
  } catch { /* No persistent private storage. */ }
  volatile.set(key,next);
  return next;
}

export function submitPractice<T>(scope:Scope,payload:unknown,send:(key:string)=>Promise<T>):Promise<T> {
  const key="practice-command:"+stableJson(scope);
  const body=stableJson(payload);
  const flight=flights.get(key);
  if(flight)return flight.body===body ? flight.result as Promise<T> : Promise.reject(Error("正在提交，请等待当前结果。"));
  const result=pending(key,body).then(async request=>{
    const receipt=await send(request.requestId);
    volatile.delete(key);
    try {sessionStorage.removeItem(key);} catch { /* Storage unavailable. */ }
    return receipt;
  }).finally(()=>flights.delete(key));
  flights.set(key,{body,result});
  return result;
}

/** Both work formats are compared to the exact preview, including dependencies. */
export function assertPreviewUnchanged(preview:unknown,current:unknown){
  if(!preview || stableJson(preview)!==stableJson(current))
    throw Error("作品或引用已改变，请关闭窗口并重新确认。");
}
