import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState } from "react";
import { richModes, type ResultPresentation } from "@/shared/workflow/resultPresentation";
import type { JsonSchema, WorkflowDefinitionV2 } from "../../domain/v2/types";

type Props = {
  definition: WorkflowDefinitionV2;
  presentation?: ResultPresentation;
  onChange(value?: ResultPresentation): void;
  onCreateAnswer(stateField: string): void;
  onOpenOutputMappings?(): void;
  readOnly: boolean;
};

export function ResultPresentationFields({ definition, presentation, onChange, onCreateAnswer, onOpenOutputMappings, readOnly }: Props) {
  const [source, setSource] = useState("");
  const [addition, setAddition] = useState("");
  const allOutputs = (definition.outputSchema.properties ?? {}) as Record<string, JsonSchema>;
  const mapped = Object.keys(definition.outputBindings).filter(key => Object.prototype.hasOwnProperty.call(allOutputs, key));
  const textOutputs = mapped.filter(key => allOutputs[key].type === "string");
  const stateFields = Object.entries((definition.state.schema.properties ?? {}) as Record<string, JsonSchema>)
    .filter(([, schema]) => schema.type === "string");
  const selected = presentation?.mode === "fields" ? presentation.fields : [];
  const remaining = mapped.filter(key => !selected.includes(key));
  const label = (key: string) => String(allOutputs[key]?.title || key);

  function move(index: number, offset: number) {
    const fields = [...selected];
    [fields[index], fields[index + offset]] = [fields[index + offset], fields[index]];
    onChange({ mode: "fields", fields });
  }

  return <fieldset className="wf-node-form" disabled={readOnly}>
    <p className="wf-field-note">设置完成后用户先看到的内容。多个结束节点共用这项设置。</p>
    <label>展示方式<select aria-label="展示方式" value={presentation?.mode ?? "auto"} onChange={event => {
      const mode=richModes.find(m=>m===event.target.value);
      if(mode){onChange({mode,field:mapped[0]});return}
      switch (event.target.value) {
        case "text": onChange({ mode: "text", field: textOutputs[0] }); break;
        case "fields": onChange({ mode: "fields", fields: [mapped[0]] }); break;
        case "status": onChange({ mode: "status" }); break;
        default: onChange();
      }
    }}>
      <option value="auto">自动（按内容展示）</option>
      <option value="text" disabled={!textOutputs.length}>文本结论</option>
      <option value="fields" disabled={!mapped.length}>重点字段</option>
      {richModes.map((m,i)=><option key={m} value={m} disabled={!mapped.length}>{["Markdown 正文","文档卡片","表格","图片","文件","结构化数据","音频或视频"][i]}</option>)}
      <option value="status">仅显示运行状态</option>
    </select></label>
    {presentation&&"field" in presentation&&presentation.mode!=="text"&&<label>展示字段<select value={presentation.field} onChange={event=>onChange({...presentation,field:event.target.value})}>{mapped.map(k=><option key={k} value={k}>{label(k)}</option>)}</select></label>}
    {presentation?.mode === "text" ? <label>结论字段<select aria-label="结论字段" value={presentation.field} onChange={event => onChange({ mode: "text", field: event.target.value })}>
      {!textOutputs.includes(presentation.field) ? <option value={presentation.field}>映射已失效 · {presentation.field}</option> : null}
      {textOutputs.map(key => <option key={key} value={key}>{label(key)}</option>)}
    </select></label> : null}
    {presentation?.mode === "fields" ? <>
      <ol className="wf-result-field-order">{selected.map((key, index) => <li key={key}>
        <span>{label(key)}{mapped.includes(key) ? "" : "（映射已失效）"}</span>
        <button type="button" disabled={!index} aria-label={`上移 ${label(key)}`} onClick={() => move(index, -1)}><ArrowUp size={14}/></button>
        <button type="button" disabled={index === selected.length - 1} aria-label={`下移 ${label(key)}`} onClick={() => move(index, 1)}><ArrowDown size={14}/></button>
        <button type="button" aria-label={`移除 ${label(key)}`} onClick={() => {
          const fields = selected.filter(field => field !== key);
          onChange(fields.length ? { mode: "fields", fields } : undefined);
        }}><X size={14}/></button>
      </li>)}</ol>
      {remaining.length ? <div className="wf-inline-add">
        <select aria-label="添加重点字段" value={addition} onChange={event => setAddition(event.target.value)}>
          <option value="">选择图输出字段</option>
          {remaining.map(key => <option key={key} value={key}>{label(key)}</option>)}
        </select>
        <button type="button" disabled={!remaining.includes(addition)} onClick={() => {
          onChange({ mode: "fields", fields: [...selected, addition] });
          setAddition("");
        }}>添加</button>
      </div> : null}
    </> : null}
    {!readOnly ? <>
      {!textOutputs.length && !stateFields.length ? <p className="wf-field-note">需要文本结论时，先添加文本流程数据，再把它绑定为图输出。可以用 answer 作为字段名。</p> : null}
      {onOpenOutputMappings ? <button type="button" onClick={onOpenOutputMappings}>配置图输出</button> : null}
      {!Object.prototype.hasOwnProperty.call(allOutputs, "answer") && stateFields.length ? <div className="wf-inline-add">
        <select aria-label="answer 的文本来源" value={source} onChange={event => setSource(event.target.value)}>
          <option value="">选择文本流程数据</option>
          {stateFields.map(([key, schema]) => <option key={key} value={key}>{String(schema.title || key)}</option>)}
        </select>
        <button type="button" disabled={!source} onClick={() => onCreateAnswer(source)}>添加 answer</button>
      </div> : null}
    </> : null}
  </fieldset>;
}
