import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import type { PracticeSettings } from "./model";

export function RunThreshold({settings,change}:{
  settings:PracticeSettings;
  change(settings:PracticeSettings):void;
}) {
  return <>
    {coursePreviewEnabled && <label><input type="checkbox" checked={settings.submissionMode==="runs"}
      onChange={event=>change({...settings,submissionMode:event.target.checked?"runs":undefined})}/>
      要求提交运行证明，不提交运行结果</label>}
    <label>最低有效运行次数
    <select aria-label="最低有效运行次数" value={settings.minimumRuns}
      onChange={event=>change({...settings,minimumRuns:Number(event.target.value)})}>
      {Array.from({length:12},(_,index)=><option key={index} value={index+1}>{index+1} 次</option>)}
    </select>
    <small>核验运行时，每个指定案例至少运行一次。次数不足时可重复运行。仅提交作品时不核验运行次数。</small>
  </label></>;
}
