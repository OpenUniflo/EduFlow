import { useLayoutEffect, useRef, useState } from "react";
import type { Binding, LlmConfigV2, PromptSegment } from "../../domain/v2/types";
import { defaultParamName } from "../../domain/v2/dataFlow";
import { renderPromptPreview } from "../../domain/v2/promptAuthoring";

type Prompt = LlmConfigV2["prompt"];
type Target = { target: "system" } | { target: "message"; message: number };
type ChipMenu = Target & { index: number };
type PromptField = { label: string; raw?:string; type?:string; description?:string; binding: Binding };
type CaretSegments = { before: PromptSegment[]; after: PromptSegment[]; previous: string };

export type PromptEditorProps = {
  prompt: Omit<Prompt, "system"> & Partial<Pick<Prompt, "system">>;
  /** Declared node parameters; `history` is not a prompt parameter. */
  inputs: Record<string, Binding>;
  onChange: (prompt: Prompt) => void;
  fields?: PromptField[];
  onInsertField?: (prompt: Prompt, inputs: Record<string, Binding>) => void;
  readOnly?: boolean;
};

function replaceSegment(segments: PromptSegment[], index: number, next: PromptSegment): PromptSegment[] {
  return segments.map((segment, position) => position === index ? next : segment);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

/** One inline HTML flow: plain text and atomic parameter chips share the same baseline. */
function flowHtml(segments: PromptSegment[]): string {
  return segments.map((segment, index) => segment.type === "text"
    ? escapeHtml(segment.text)
    : `<span class="wf-prompt-chip" contenteditable="false" role="button" tabindex="0" data-prompt-param="${index}" data-param-name="${escapeAttribute(segment.name)}" data-param-format="${segment.format === "json" ? "json" : "text"}" aria-label="参数 ${escapeAttribute(segment.name)} 设置">${escapeHtml(segment.name)}</span>`).join("");
}

function appendText(segments: PromptSegment[], text: string) {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last?.type === "text") last.text += text;
  else segments.push({ type: "text", text });
}

/** Reads the editable DOM back into the existing PromptSegment structure. */
function parseFlow(root: ParentNode): PromptSegment[] {
  const segments: PromptSegment[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) { appendText(segments, node.textContent ?? ""); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as HTMLElement;
    if (element.dataset.paramName) {
      segments.push({ type: "param", name: element.dataset.paramName, ...(element.dataset.paramFormat === "json" ? { format: "json" as const } : {}) });
      return;
    }
    if (element.tagName === "BR") { appendText(segments, "\n"); return; }
    const block = element.tagName === "DIV" || element.tagName === "P";
    if (block && segments.length) appendText(segments, "\n");
    element.childNodes.forEach(visit);
  };
  root.childNodes.forEach(visit);
  return segments;
}

function PromptFlow({ segments, readOnly, ariaLabel, onChange, onChip, onCaret }: {
  segments: PromptSegment[];
  readOnly: boolean;
  ariaLabel: string;
  onChange: (segments: PromptSegment[]) => void;
  onChip: (index: number) => void;
  onCaret: (caret: CaretSegments) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef(JSON.stringify(segments));
  const mounted = useRef(false);

  // React must not manage this subtree: re-rendering children after every
  // keystroke would reset the caret. The DOM is written once, then only when an
  // external prompt/format change differs from the last emitted segments.
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const signature = JSON.stringify(segments);
    if (mounted.current && signature === last.current) return;
    element.innerHTML = flowHtml(segments);
    mounted.current = true;
    last.current = signature;
  }, [segments]);

  function sync() {
    const element = root.current;
    if (!element) return;
    const next = parseFlow(element);
    last.current = JSON.stringify(next);
    onChange(next);
    captureCaret();
  }

  function captureCaret() {
    const element = root.current;
    const selection = document.getSelection();
    if (!element || !selection?.rangeCount || !selection.isCollapsed) return;
    const current = selection.getRangeAt(0);
    if (!element.contains(current.startContainer)) return;
    const before = current.cloneRange();
    const after = current.cloneRange();
    before.setStart(element, 0);
    after.setEnd(element, element.childNodes.length);
    onCaret({ before: parseFlow(before.cloneContents()), after: parseFlow(after.cloneContents()), previous: JSON.stringify(parseFlow(element)) });
  }

  return <div
    ref={root}
    className={`wf-prompt-flow${readOnly ? " readonly" : ""}`}
    contentEditable={!readOnly}
    suppressContentEditableWarning
    role="textbox"
    aria-label={ariaLabel}
    aria-multiline="true"
    data-empty={segments.length ? "false" : "true"}
    data-placeholder="输入提示词，或插入参数…"
    onInput={sync}
    onBlur={captureCaret}
    onKeyUp={captureCaret}
    onPointerUp={captureCaret}
    onClick={event => {
      if (readOnly) return;
      const chip = (event.target as HTMLElement).closest<HTMLElement>("[data-prompt-param]");
      if (!chip) return;
      event.preventDefault();
      onChip(Number(chip.dataset.promptParam));
    }}
    onKeyDown={event => {
      const chip = (event.target as HTMLElement).closest<HTMLElement>("[data-prompt-param]");
      if (chip && !readOnly && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onChip(Number(chip.dataset.promptParam)); return; }
      if (readOnly || event.key !== "Enter" || event.shiftKey) return;
      event.preventDefault();
      if (!document.execCommand("insertLineBreak")) document.execCommand("insertText", false, "\n");
      sync();
    }}
    onPaste={event => {
      if (readOnly) return;
      event.preventDefault();
      document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
      sync();
    }}
  />;
}

/**
 * Inline prompt editor. Text and parameter chips share one contenteditable flow, so a chip
 * sits on the text baseline and wraps with the sentence instead of becoming its own block.
 * The persisted PromptSegment structure is unchanged.
 */
export function PromptEditor({ prompt: savedPrompt, inputs, onChange, fields = [], onInsertField, readOnly = false }: PromptEditorProps) {
  const prompt: Prompt = { ...savedPrompt, system: savedPrompt.system ?? [] };
  const [menu, setMenu] = useState<Target | null>(null);
  const [chipMenu, setChipMenu] = useState<ChipMenu | null>(null);
  const host = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement|null>(null);
  const [search,setSearch]=useState("");
  const [advanced,setAdvanced]=useState(false);
  const roles=advanced || prompt.messages.length>1 || prompt.messages[0]?.role==="assistant";
  function toggle(target: Target, button: HTMLButtonElement){
    trigger.current=button;
    setChipMenu(null);
    setSearch("");
    setMenu(old=>old && targetKey(old)===targetKey(target)?null:target);
  }
  useLayoutEffect(()=>{
    if(!menu && !chipMenu)return;
    function close(){setMenu(null);setChipMenu(null)}
    function outside(ev:Event){
      if(ev.target instanceof Element && host.current?.contains(ev.target) &&
        ev.target.closest(".wf-prompt-menu,.wf-prompt-chip-menu,[data-insert],[data-prompt-param]"))return;
      close();
    }
    function key(ev:KeyboardEvent){
      if(ev.key!=="Escape" || ev.isComposing)return;
      ev.preventDefault();ev.stopPropagation();close();
      if(menu)trigger.current?.focus();
    }
    window.addEventListener("keydown",key,true);
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("focusin",outside,true);
    return ()=>{
      window.removeEventListener("keydown",key,true);
      document.removeEventListener("pointerdown",outside,true);
      document.removeEventListener("focusin",outside,true);
    };
  },[menu,chipMenu]);
  const carets = useRef(new Map<string, CaretSegments>());
  const parameterNames = Object.keys(inputs).filter(name => name !== "history");
  const canInsert = parameterNames.length > 0 || Boolean(onInsertField && fields.length);
  const preview = renderPromptPreview(prompt, Object.fromEntries(parameterNames.map(name => [name, `{${name}}`])));

  function updateSystem(segments: PromptSegment[]) { onChange({ ...prompt, system: segments }); }
  function updateMessage(index: number, content: PromptSegment[], role = prompt.messages[index].role) {
    onChange({ ...prompt, messages: prompt.messages.map((message, position) => position === index ? { role, content } : message) });
  }
  function targetKey(target: Target) { return target.target === "system" ? "system" : `message-${target.message}`; }
  function insertParameter(target: Target, name: string, binding?: Binding) {
    const segment: PromptSegment = { type: "param", name };
    const current = target.target === "system" ? prompt.system : prompt.messages[target.message]?.content ?? [];
    const caret = carets.current.get(targetKey(target));
    const segments = caret?.previous === JSON.stringify(current) ? [...caret.before, segment, ...caret.after] : [...current, segment];
    const next = target.target === "system" ? { ...prompt, system: segments } : {
      ...prompt, messages: prompt.messages.map((message, index) => index === target.message ? { ...message, content: segments } : message),
    };
    if (binding && onInsertField) onInsertField(next, { ...inputs, [name]: binding });
    else onChange(next);
    const position=segments.indexOf(segment);
    requestAnimationFrame(()=>{
      const flow=host.current?.querySelectorAll<HTMLElement>(".wf-prompt-flow")[target.target==="system"?0:target.message+1];
      const chip=flow?.querySelector('[data-prompt-param="'+position+'"]');
      if(!chip || !flow)return;
      flow.focus();
      const range=document.createRange();
      range.setStartAfter(chip); range.collapse(true);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
    });
    carets.current.delete(targetKey(target));
    setMenu(null);
  }
  function insertField(target: Target, field: PromptField) {
    const existing = parameterNames.find(name => JSON.stringify(inputs[name]) === JSON.stringify(field.binding));
    if (existing) insertParameter(target, existing);
    else insertParameter(target, defaultParamName(field.binding, new Set(parameterNames)), field.binding);
  }
  function addMessage() { onChange({ ...prompt, messages: [...prompt.messages, { role: "user", content: [] }] }); }
  function removeMessage(index: number) { if (prompt.messages.length > 1) onChange({ ...prompt, messages: prompt.messages.filter((_, position) => position !== index) }); }
  function setChipFormat(target: Target, index: number, format: "text" | "json") {
    const segments = target.target === "system" ? prompt.system : prompt.messages[target.message].content;
    const next = replaceSegment(segments, index, { ...segments[index], type: "param", format } as PromptSegment);
    if (target.target === "system") updateSystem(next); else updateMessage(target.message, next);
    setChipMenu(null);
  }
  function removeChip(target: Target, index: number) {
    const segments = target.target === "system" ? prompt.system : prompt.messages[target.message].content;
    const next = segments.filter((_, position) => position !== index);
    if (target.target === "system") updateSystem(next); else updateMessage(target.message, next);
    setChipMenu(null);
  }

  function segmentsView(segments: PromptSegment[], target: Target) {
    const setSegments = target.target === "system" ? updateSystem : (next: PromptSegment[]) => updateMessage(target.message, next);
    const signature = targetKey(target);
    const openChip = chipMenu && `${chipMenu.target === "system" ? "system" : `message-${chipMenu.message}`}:${chipMenu.index}` === `${signature}:${chipMenu.index}` ? chipMenu : null;
    const match=(name:string)=>fields.find(f=>JSON.stringify(inputs[name])===JSON.stringify(f.binding));
    const note=(f?:PromptField)=>[f?.raw,f?.type,f?.description].filter(Boolean).join(" · ");
    const choices=[
      { title:"当前节点输入",rows:parameterNames.map(name=>{
        const f=match(name);
        return {label:name,info:f?[f.label,note(f)].filter(Boolean).join(" · "):inputs[name].source==="literal"?"固定值":"来源见输入设置",action:()=>insertParameter(target,name)};
      }) },
      { title:"启动输入与上游输出", rows:onInsertField ? fields.filter(f=>!parameterNames.some(n=>match(n)===f)).map(f=>({
        label:f.label,info:note(f),action:()=>insertField(target,f)
      })):[] }
    ].map(g=>({...g,rows:g.rows.filter(r=>(r.label+" "+r.info).toLowerCase().includes(search.trim().toLowerCase()))})).filter(g=>g.rows.length);
    const chipSegment = openChip ? segments[openChip.index] : undefined;
    return <>
      <PromptFlow
        segments={segments}
        readOnly={readOnly}
        ariaLabel={target.target === "system" ? "系统提示词" : `消息 ${target.message + 1} 提示词`}
        onChange={next => { setChipMenu(null); setSegments(next); }}
        onChip={index => {setMenu(null);setChipMenu({ ...target, index });}}
        onCaret={caret => carets.current.set(signature, caret)}
      />
      {openChip && chipSegment?.type === "param" ? <span className="wf-prompt-chip-menu" role="menu" aria-label={`参数 ${chipSegment.name} 设置`}>
        {inputs[chipSegment.name]?.source !== "literal" ? <small>{fields.find(field => JSON.stringify(field.binding) === JSON.stringify(inputs[chipSegment.name]))?.label ?? "来源见输入设置"}</small> : null}
        <button type="button" role="menuitemradio" aria-checked={(chipSegment.format ?? "text") === "text"} className={(chipSegment.format ?? "text") === "text" ? "active" : ""} onClick={() => setChipFormat(openChip, openChip.index, "text")}>按文本</button>
        <button type="button" role="menuitemradio" aria-checked={chipSegment.format === "json"} className={chipSegment.format === "json" ? "active" : ""} onClick={() => setChipFormat(openChip, openChip.index, "json")}>按 JSON</button>
        <button type="button" role="menuitem" className="danger" onClick={() => removeChip(openChip, openChip.index)}>移除</button>
      </span> : null}
      {menu && targetKey(menu) === signature && <div className="wf-prompt-menu wf-fields" role="group" aria-label="选择要引用的字段">
        <small>选择后插入到光标处，运行时会替换为该字段的值。</small>
        <input type="search" aria-label="搜索字段" placeholder="搜索名称、来源或说明" value={search} onChange={ev=>setSearch(ev.target.value)}/>
        {choices.map(group=><details key={group.title} open={!!search || group.title==="当前节点输入" || !parameterNames.length}>
          <summary>{group.title} · {group.rows.length}</summary>
          {group.rows.map(({label,info,action},i)=><button type="button" key={i} aria-label={label} onClick={action}>{label}<small>{info}</small></button>)}
        </details>)}
        {!choices.length && <small>没有匹配字段</small>}
      </div>}
    </>;
  }

  return <section ref={host} className="wf-prompt-editor" aria-label="提示词" data-config-field="提示词">
    <div className="wf-prompt-hint">在提示词中点击要引用的位置，再选择「插入字段」。</div>
    <div className="wf-prompt-block">
      <div className="wf-prompt-block-head"><span>系统提示词</span><span className="wf-prompt-block-spacer" /><button type="button" className="wf-text-button" disabled={readOnly || !canInsert} data-insert="" aria-expanded={menu?.target==="system"} onClick={ev=>toggle({target:"system"},ev.currentTarget)}>插入字段</button></div>
      {segmentsView(prompt.system, { target: "system" })}
    </div>
    <div className="wf-prompt-block">
      {roles && <small>一般选「用户」，填写任务要求或输入数据。「助手」用于示范模型的回答，例如给出期望的输出格式。</small>}
      {prompt.messages.map((message, index) => <article className="wf-prompt-message" key={index}>
        <div className="wf-prompt-message-head"><span>{!roles ? "用户消息" : `消息 ${index + 1}`}</span>{roles && <select aria-label={`消息 ${index + 1} 角色`} disabled={readOnly} value={message.role} onChange={event => updateMessage(index, message.content, event.target.value as "user" | "assistant")}><option value="user">用户</option><option value="assistant">助手</option></select>}<button type="button" className="wf-text-button" disabled={readOnly || !canInsert} data-insert="" aria-expanded={menu?.target==="message" && menu.message===index} onClick={ev=>toggle({target:"message",message:index},ev.currentTarget)}>插入字段</button>{prompt.messages.length > 1 ? <button type="button" className="wf-text-button" disabled={readOnly} onClick={() => removeMessage(index)}>删除</button> : null}</div>
        {segmentsView(message.content, { target: "message", message: index })}
      </article>)}
      {prompt.messages.length===1 && prompt.messages[0].role==="user" && <button type="button" className="wf-text-button" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}>{advanced ? "收起消息角色" : "消息角色"}</button>}
      <button type="button" className="wf-text-button" disabled={readOnly} onClick={addMessage}>＋ 添加消息</button>
    </div>
    {preview.system || preview.messages.some(message => message.content) ? <details className="wf-tool-input-preview">
      <summary>预览提示词</summary>
      <p>字段值将在执行时填入。</p>
      {preview.system ? <p>{preview.system}</p> : null}
      {preview.messages.map((message, index) => <p key={index}>{message.content}</p>)}
    </details> : null}
  </section>;
}
