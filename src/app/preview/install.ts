import { prepareSampleDraft } from "@/demo/preview/classroom/edition";
import { installPreviewTransport } from "@/shared/api/previewTransport";
import { bindSampleSession, getBrowserNavigation } from "@/app/services/applicationServices";
import { Classroom, SampleError } from "./classroom";
import { respond } from "./respond";

import { classroomKey } from "./PreviewControl";

export function installClassroomPreview(){
  const stored=sessionStorage.getItem(classroomKey);
  const remember=(data:Classroom["data"])=>sessionStorage.setItem(classroomKey,JSON.stringify(data));
  const room=new Classroom(stored?JSON.parse(stored):undefined,remember);
  if(stored)room.data.books.forEach(prepareSampleDraft);
  remember(room.data);
  bindSampleSession(actor=>room.changeAccount(actor));
  // Hashing a frozen result is async. Serialize writes and never apply a queued
  // command to a replacement session, even if the user immediately logs back in.
  let writes=Promise.resolve();
  installPreviewTransport((url,method,body)=>{
    const actor=room.actor;
    async function handle(){
      if(actor!==room.actor)return Response.json({error:{message:"账号已切换，请重新打开。"}},{status:403});
      const writing=method!=="GET";
      const before=writing?structuredClone(room.data):undefined;
      try {
        const result=await respond(room,url,method,body?JSON.parse(body):{},getBrowserNavigation);
        if(result===undefined)throw new SampleError("演示版暂未提供此操作。没有更改真实数据。",422);
        const response=Response.json(result);
        if(writing)remember(room.data);
        return response;
      }catch(error){
        if(before)room.data=before;
        const failure=error instanceof SampleError?error:new SampleError("示例数据未能处理，请重试。",500);
        return Response.json({error:{message:failure.message,code:"preview_unavailable"}},{status:failure.status});
      }
    }
    const result=writes.then(handle);
    if(method!=="GET")writes=result.then(()=>undefined,()=>undefined);
    return result;
  });
  return room.practice;
}
