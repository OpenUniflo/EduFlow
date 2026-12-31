import { workflowTab } from "../../workflowTab";
import { useState, type ReactNode } from "react";
import { Bot, Braces, Check, ClipboardCheck, ChevronRight, Code2, Combine, Copy, Crosshair, GitBranch, GitFork, Hammer, Info, Maximize2, MoreHorizontal, Play, Route, Send, Trash2, X, Boxes } from "lucide-react";
import type { WorkflowNodeV2 } from "../../domain/v2/types";
import { workflowReferenceInNode } from "../../domain/v2/workflowReferences";
import "./nodePanel.css";
import "./nodeStudio.css";

export type NodePanelTab = "config" | "runData";

export type NodePanelSection = {
  id: string;
  title: string;
  description?: string;
  count?: number;
  defaultCollapsed?: boolean;
  action?: { label: string; onClick: () => void; disabled?: boolean; expanded?: boolean };
  content: ReactNode;
  preview?:ReactNode;
};

export type NodePanelProps = {
  node: WorkflowNodeV2;
  readOnly: boolean;
  activeTab: NodePanelTab;
  issue?:string;
  reveal?:boolean;
  onTabChange: (tab: NodePanelTab) => void;
  showRunData: boolean;
  runData?: ReactNode;
  sections: NodePanelSection[];
  onRename: (label: string) => void;
  onClose: () => void;
  onLocate?: () => void;
  onExpandDebug?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  /** A subgraph node exposes its own canvas as a full-width panel action. */
  subgraphNav?: { label: string; description: string; onClick: () => void };
};

const typeLabels: Record<string, string> = {
  "core.start": "入口",
  "core.end": "结束",
  "core.llm": "模型",
  "core.tool": "工具",
  "core.tool_dispatch": "工具",
  "core.router": "条件分支",
  "core.transform": "数据处理",
  "core.confirm": "人工确认",
  "core.function": "函数",
  "core.subgraph": "子图",
  "core.memory": "长期记忆",
  "core.progress": "过程进度",
  "control.fork": "并行分支",
  "control.join": "等待汇合",
  "control.send": "动态分发",
};

const typeIcons = {
  "core.start": Play,
  "core.end": Check,
  "core.llm": Bot,
  "core.tool": Hammer,
  "core.tool_dispatch": Route,
  "core.transform": Braces,
  "core.confirm": ClipboardCheck,
  "core.router": GitBranch,
  "core.function": Code2,
  "core.subgraph": Boxes,
  "core.memory": Boxes,
  "core.progress": Route,
  "control.fork": GitFork,
  "control.join": Combine,
  "control.send": Send,
};

export function nodePanelTypeLabel(type: string): string {
  return typeLabels[type] ?? type;
}

function isAdvancedSection(section: NodePanelSection): boolean {
  return section.id === "advanced" || section.title.includes("高级");
}

function defaultCollapsed(section: NodePanelSection): boolean {
  if (typeof section.defaultCollapsed === "boolean") return section.defaultCollapsed;
  return isAdvancedSection(section);
}

function sectionSubtitle(section: NodePanelSection): string {
  const base = section.description?.trim() ?? "";
  if (typeof section.count !== "number") return base;
  const count = `${section.count} 项`;
  return base ? `${base} · ${count}` : count;
}

/** Shared section renderer for the side panel and the large node workbench. */
export function NodePanelSections({ sections, reveal }: { sections: NodePanelSection[]; reveal?: boolean }) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => reveal ? Object.fromEntries(sections.map(s => [s.id, false])) : {});
  return <div className="wf-nodepanel-config">
    {sections.map(section => {
      const advanced = isAdvancedSection(section)||section.defaultCollapsed===true;
      const open = advanced ? !(collapsed[section.id] ?? defaultCollapsed(section)) : true;
      const subtitle = sectionSubtitle(section);
      if (!advanced) {
        return <section key={section.id} className="wf-nodepanel-section" data-section-id={section.id}>
          {section.title&&<div className="wf-nodepanel-section-heading">

            <div className="wf-nodepanel-section-copy">
              <h3 className="wf-nodepanel-section-title">{section.title}</h3>
              {subtitle ? <p className="wf-nodepanel-section-description">{subtitle}</p> : null}
            </div>
            {section.preview?<button type="button" className="wf-nodepanel-section-action" aria-expanded={collapsed[section.id]===false} onClick={()=>setCollapsed(c=>({...c,[section.id]:c[section.id]===false}))}>{collapsed[section.id]===false?"收起":"编辑字段"}</button>:section.action ? <button type="button" className="wf-nodepanel-section-action" aria-expanded={section.action.expanded} disabled={section.action.disabled} onClick={section.action.onClick}>{section.action.label}</button> : null}
          </div>}
          {section.preview}
          <div className="wf-nodepanel-section-content" hidden={!!section.preview&&collapsed[section.id]!==false&&!section.action?.expanded} id={`wf-nodepanel-section-${section.id}`}>{section.preview&&section.action&&<button type="button" className="wf-nodepanel-section-action" onClick={section.action.onClick}>{section.action.label}</button>}{section.content}</div>
        </section>;
      }
      return <section key={section.id} className={`wf-nodepanel-section wf-nodepanel-advanced${open ? "" : " collapsed"}`} data-section-id={section.id}>
        <button type="button" className="wf-nodepanel-advanced-toggle" aria-expanded={open} aria-controls={`wf-nodepanel-section-${section.id}`} onClick={() => setCollapsed(current => ({ ...current, [section.id]: open }))}>
          <span className="wf-nodepanel-advanced-caret" aria-hidden="true">{open ? "▾" : "▸"}</span>
          <strong>{section.title}</strong>
          {subtitle ? <small>{subtitle}</small> : null}
        </button>
        {open ? <div className="wf-nodepanel-section-content" id={`wf-nodepanel-section-${section.id}`}>{section.content}</div> : null}
      </section>;
    })}
    {!sections.length ? <p className="wf-nodepanel-empty">此节点没有可配置项。</p> : null}
  </div>;
}

export function NodePanel(props: NodePanelProps) {
  const { node, readOnly, activeTab, onTabChange, showRunData, runData, sections, onRename, onClose, onLocate, onExpandDebug, onDuplicate, onDelete, subgraphNav } = props;
  const Icon = typeIcons[node.type as keyof typeof typeIcons] ?? Boxes;
  const authoring = node.config.authoring;
  const waitingForInput = authoring && typeof authoring === "object" && !Array.isArray(authoring) && authoring.interrupt;
  const label = node.type === "core.llm" && node.config.agent ? "Agent" : waitingForInput && node.type === "core.transform" ? "人工确认" : workflowReferenceInNode(node) ? "调用工作流" : nodePanelTypeLabel(node.type);
  const [infoOpen, setInfoOpen] = useState(false);
  const [testing,setTesting]=useState(false);
  const test=sections.find(s=>s.id==="test");
  const config=sections.filter(s=>s.id!=="test");
  const dataActive=showRunData&&activeTab==="runData";
  const testActive=testing&&!!test&&!dataActive;
  const tabs=!!test||showRunData;

  return (
    <section className="wf-nodepanel" aria-label={`${node.label} 节点面板`} data-node-type={node.type} data-config-field="节点配置">
      <header className="wf-nodepanel-header">
        <span className="wf-nodepanel-icon" aria-hidden="true"><Icon size={16} /></span>
        <input className="wf-nodepanel-title" aria-label="节点名称" value={node.label} readOnly={readOnly} onChange={event => onRename(event.target.value)} />
        <span className="wf-nodepanel-badge" hidden data-type={node.type}>{label}</span>
        <div className="wf-nodepanel-actions">
          {onLocate ? <button type="button" className="wf-nodepanel-action" aria-label="在画布中定位节点" title="定位" onClick={onLocate}><Crosshair size={16} /></button> : null}
          {onExpandDebug ? <button type="button" className="wf-nodepanel-action" aria-label="展开为大窗口" title="展开为大窗口" onClick={onExpandDebug}><Maximize2 size={15} /></button> : null}
          <details className="wf-nodepanel-more">
            <summary aria-label="更多操作" title="更多操作"><MoreHorizontal size={16} /></summary>
            <div className="wf-nodepanel-more-body" role="menu" aria-label="节点更多操作">
              <button type="button" role="menuitem" className="wf-nodepanel-more-item" onClick={() => setInfoOpen(value => !value)}>
                <span className="wf-nodepanel-more-icon" aria-hidden="true"><Info size={14}/></span>节点信息
              </button>
              {onDuplicate ? <button type="button" role="menuitem" className="wf-nodepanel-more-item" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); onDuplicate(); }}>
                <span className="wf-nodepanel-more-icon" aria-hidden="true"><Copy size={14}/></span>复制节点
              </button> : null}
              {onDelete ? <><div className="wf-nodepanel-more-divider" /><button type="button" role="menuitem" className="wf-nodepanel-more-item danger" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); onDelete(); }}>
                <span className="wf-nodepanel-more-icon" aria-hidden="true"><Trash2 size={14}/></span>删除节点
              </button></> : null}
              {infoOpen ? <div className="wf-nodepanel-info" role="note">
                <p>类型<code>{label} · v{node.typeVersion}</code></p>
                <p>输出<code>{Object.keys(node.writes).length} 项</code></p>
              </div> : null}
            </div>
          </details>
          <button type="button" className="wf-nodepanel-action" aria-label="关闭节点面板" title="关闭" onClick={onClose}><X size={16} /></button>
        </div>
      </header>
      {subgraphNav ? <div className="wf-nodepanel-subgraph">
        <button type="button" className="wf-nodepanel-subgraph-enter" onClick={subgraphNav.onClick}>
          <span className="wf-nodepanel-subgraph-icon" aria-hidden="true"><Boxes size={17} /></span>
          <span className="wf-nodepanel-subgraph-copy"><strong>{subgraphNav.label}</strong><small>{subgraphNav.description}</small></span>
          <ChevronRight className="wf-nodepanel-subgraph-chevron" size={16} aria-hidden="true" />
        </button>
      </div> : null}
      {tabs ? (
        <div className="wf-nodepanel-tabs" role="tablist" aria-label="节点面板视图">
          <button {...workflowTab(!dataActive&&!testActive)} id="wf-nodepanel-tab-config" aria-controls="wf-nodepanel-panel-config" className={!dataActive&&!testActive ? "active" : ""} onClick={() => {setTesting(false);onTabChange("config")}}>配置</button>
          {test&&<button {...workflowTab(testActive)} id="wf-nodepanel-tab-test" aria-controls="wf-test-pane" className={testActive?"active":""} onClick={()=>{setTesting(true);onTabChange("config")}}>{test.title}</button>}
          {showRunData&&<button {...workflowTab(activeTab === "runData")} id="wf-nodepanel-tab-runData" aria-controls="wf-nodepanel-panel-runData" className={activeTab === "runData" ? "active" : ""} onClick={() => onTabChange("runData")}>运行数据</button>}
        </div>
      ) : null}
      <div className="wf-nodepanel-body">
        {dataActive&&<div className="wf-nodepanel-run-data" role="tabpanel" id="wf-nodepanel-panel-runData" aria-labelledby="wf-nodepanel-tab-runData">{runData??<p>本次运行未经过此节点。</p>}</div>}
        {test&&<div role="tabpanel" id="wf-test-pane" aria-labelledby="wf-nodepanel-tab-test" className="wf-studio-test" hidden={!testActive}>{test.content}</div>}
        {!dataActive&&<div className="wf-nodepanel-config-panel" hidden={testActive} role={tabs?"tabpanel":undefined} id="wf-nodepanel-panel-config" aria-label="配置">
          {props.issue&&<p className="wf-studio-warning" role="status">{props.issue}</p>}
          <NodePanelSections sections={config} reveal={props.reveal}/>
        </div>}
      </div>
    </section>
  );
}
