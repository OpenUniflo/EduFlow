import { installPreviewTransport } from "@/shared/api/previewTransport";
import { bindSampleSession, getBrowserNavigation } from "@/app/services/applicationServices";
import { Classroom, SampleError } from "./classroom";
import { respond } from "./respond";

import { classroomKey } from "./PreviewControl";

export function installClassroomPreview(){
  const stored=sessionStorage.getItem(classroomKey);
  const remember=(data:Classroom["data"])=>sessionStorage.setItem(classroomKey,JSON.stringify(data));
  const room=new Classroom(stored?JSON.parse(stored):undefined,remember);
  remember(room.data);
  bindSampleSession(actor=>room.changeAccount(actor));
  installPreviewTransport((url,method,body)=>{
    const writing=method!=="GET";
    const before=writing?structuredClone(room.data):undefined;
    try {
      const result=respond(room,url,method,body?JSON.parse(body):{},getBrowserNavigation);
      if(result===undefined)throw new SampleError("演示版暂未提供此操作。没有更改真实数据。",422);
      const response=Response.json(result);
      if(writing)remember(room.data);
      return response;
    }catch(error){
      if(before)room.data=before;
      const failure=error instanceof SampleError?error:new SampleError("示例数据未能处理，请重试。",500);
      return Response.json({error:{message:failure.message,code:"preview_unavailable"}},{status:failure.status});
    }
  });
  return room.practice;
}
