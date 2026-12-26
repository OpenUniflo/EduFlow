import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {classroomSubmissionLabel} from "./labels";
import type { PracticeSettings } from "./model";

export function RunThreshold({settings,change}:{
  settings:PracticeSettings;
  change(settings:PracticeSettings):void;
}) {
  const definition=settings.submissionMode==="definition";
  return <>
    {coursePreviewEnabled && <>
      <label>提交内容
        <select aria-label="提交内容" value={settings.submissionMode??"legacy"} onChange={event=>{
          const mode=event.target.value==="definition"?"definition":"runs";
          change({...settings,submissionMode:mode,minimumRuns:mode==="definition"?0:Math.max(1,settings.minimumRuns)});
        }}>
          {!settings.submissionMode && <option value="legacy">沿用原要求（班级交作品，平台交案例结果）</option>}
          <option value="definition">仅提交工作流定义</option>
          <option value="runs">要求提交运行证明，不提交运行结果</option>
        </select>
      </label>
      {settings.submissionMode && <small>{classroomSubmissionLabel(settings)}</small>}
    </>}
    {!definition && <label>最低有效运行次数
      <select aria-label="最低有效运行次数" value={settings.minimumRuns}
        onChange={event=>change({...settings,minimumRuns:Number(event.target.value)})}>
        {Array.from({length:12},(_,index)=><option key={index} value={index+1}>{index+1} 次</option>)}
      </select>
      <small>每个指定案例至少运行一次。次数不足时可重复运行。</small>
    </label>}
  </>;
}
