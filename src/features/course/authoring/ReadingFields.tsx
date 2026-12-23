import { validReading } from "./readingRequirement";

type Props = {
  body: string;
  disabled: boolean;
  seconds: number | null;
  change: (value: number | null) => void;
};

export function ReadingFields({body, disabled, seconds, change}: Props) {
  return <>
    <label><input type="checkbox" checked={seconds !== null} disabled={disabled}
      onChange={event => change(event.target.checked ? 0 : null)}/>
      要求学生确认读完本点正文</label>
    {seconds !== null && <label className="course-authoring-field">
      <span>最低阅读秒数（0 表示不限）</span>
      <input type="number" min={0} max={86400} step={1} required disabled={disabled}
        value={Number.isFinite(seconds) ? seconds : ""}
        onChange={event => change(event.target.valueAsNumber)}/>
    </label>}
    {!validReading(body, seconds) && <p role="alert">{body.trim()
      ? "请输入 0 至 86400 之间的整数秒。" : "请填写必读正文，或取消阅读要求。"}</p>}
  </>;
}
