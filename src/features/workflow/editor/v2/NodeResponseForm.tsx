import { useRef, useState, type ReactNode } from 'react';
import type { JsonSchema, JsonValue } from '../../domain/v2/types';
import { interactionResponseIssue } from '../../domain/v2/authoring';
import { validateSchemaValue } from '../../domain/v2/validation';
import { SchemaForm } from './SchemaForm';
import { ResponsePresentation, type ResponsePresentationModel } from './ResponsePresentation';

export type ResponseDraft={value:Record<string,JsonValue>;invalid?:string};
export function NodeResponseForm({title,submitLabel,schema,value,onChange,onInvalid,onSubmit,busy=false,batchOnly=false,breakpoint=false,contextMissing=false,onCancel,beforeFields,additionalActions,presentation}:{title:string;submitLabel?:string;schema:JsonSchema;value:Record<string,JsonValue>;onChange:(value:Record<string,JsonValue>)=>void;onInvalid:(message:string)=>void;onSubmit:(response:Record<string,JsonValue>)=>Promise<boolean>|boolean;busy?:boolean;batchOnly?:boolean;breakpoint?:boolean;contextMissing?:boolean;onCancel?:()=>void;beforeFields?:ReactNode;additionalActions?:ReactNode;presentation?:ResponsePresentationModel}){
  const body = useRef<HTMLDivElement>(null);
  const [touched,setTouched]=useState(false);
  const [sending,setSending]=useState(false);const [error,setError]=useState('');const [invalid,setInvalid]=useState('');
  const choices=presentation?.choices;
  const quickResponse=presentation?.quickResponse;
  const choiceRequired=Boolean(choices && choices.required !== false);
  const selectedOption=choices&&presentation.options.find(item=>item.value===value[choices.field]);
  const [choiceAttempted,setChoiceAttempted]=useState(false);
  const choiceInvalid=choiceAttempted&&choiceRequired&&Boolean(presentation?.options.length)&&!selectedOption;
  async function submit(response=value){
    if(busy||sending||batchOnly)return;
    setTouched(true);
    if(contextMissing){setError('缺少可核对的审核依据，当前不能提交批准。');return;}
    if(choiceRequired&&!selectedOption){
      setChoiceAttempted(true);
      body.current?.querySelector<HTMLInputElement>('.wf-response-choices input[type="radio"]')?.focus();
      return;
    }
    const issue=invalid||interactionResponseIssue(schema,response)||validateSchemaValue(schema,response).errors[0];
    if (issue) {
      setError(issue);
      requestAnimationFrame(() => {
        const field = body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?? body.current?.querySelector<HTMLElement>('textarea');
        field?.focus();
      });
      return;
    }
    setError('');setSending(true);
    try{if(!await onSubmit(response))setError('回应尚未确认，请查看执行状态或重试。重试会沿用同一份回应，不会重复创建执行。');}
    finally{setSending(false);}
  }
  return <form className="wf-node-response" aria-label={title} onChangeCapture={()=>setTouched(true)} onSubmit={event=>{event.preventDefault();void submit();}}>
    <div ref={body} className="wf-response-bubble-body nowheel" tabIndex={0} aria-label="回应表单内容">
      {beforeFields}
      <strong className="wf-response-title">{title}</strong>
      <p className="wf-field-note">{breakpoint ? '当前执行停在调试断点；继续将沿用检查点。' : '此节点正在等待你补充信息。提交后会从这里继续。'}</p>
      {contextMissing ? <p role="alert" className="wf-review-blocked">缺少可核对的执行依据，当前不能提交批准。可取消本次执行，补齐依据后重新运行；已完成的步骤会保留。</p> : null}
      <fieldset disabled={busy || sending || contextMissing}>
        {presentation ? <ResponsePresentation model={presentation} value={value} choiceInvalid={choiceInvalid} onChange={next=>{onChange(next);setError('');}}/> : null}
        <SchemaForm hiddenFields={presentation?.hiddenFields} showValidation={touched} schema={schema} value={value} label="需要补充的信息" prefix="node-response"
          onChange={next => { onChange(next as Record<string, JsonValue>); setError(''); }}
          onInvalid={message => { setInvalid(message); onInvalid(message); }}
        />
      </fieldset>
      {batchOnly ? <p>调试断点按整图继续。请填写其他等待项，再点击「提交全部已填写回应并继续」。</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </div>
    <div className="wf-response-actions">
      {choices && (selectedOption || choiceRequired) ? <p className="wf-response-selection" role="status">
        {selectedOption ? `已选择 ${selectedOption.value}` : presentation.options.length ? '请先在上方选择一项，再提交。' : '本次没有可选择的项目。'}
      </p> : null}
      {quickResponse && !batchOnly ? <button type="button" disabled={busy || sending || contextMissing}
        onClick={()=>void submit({...value,[quickResponse.field]:true})}>{quickResponse.label}</button> : null}
      <button type="submit" className="primary" disabled={busy || sending || batchOnly || contextMissing || (choiceRequired && !presentation?.options.length)}>
        {busy || sending ? '正在提交…' : breakpoint ? '继续调试断点' : submitLabel || '提交回应并继续'}
      </button>
      {additionalActions}
      {contextMissing && onCancel ? <button type="button" className="wf-text-button" disabled={busy || sending} onClick={onCancel}>取消本次执行</button> : null}
    </div>
  </form>;
}
