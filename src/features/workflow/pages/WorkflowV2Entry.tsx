import { ApiRequestError } from "@/shared/api/apiClient";
import { useEffect, useState, type ReactNode } from "react";
import { workflowErrorMessage } from "../repository/v2/WorkflowApiV2";
import { workflowApiV2 } from "../application/v2/useWorkflowV2Controller";
import type { WorkflowDocumentV2, WorkflowEditorFocus, WorkflowLaunchContext } from "../domain/v2/types";
import { WorkflowCreateDialog } from "./WorkflowCreateDialog";
import { LiveWorkflowEditor } from "../editor/v2/LiveWorkflowEditor";
import type { AssistantProposalPreview } from "../editor/v2/assistantProposalPreview";
import { LoadingCard } from "../editor/v2/LoadingCard";
import "../editor/v2/workflowV2.css";

export function WorkflowV2Route({ workflowId, ownerId, navigation, onBack, onOpen, onAssignmentRun, launchContext, assistantProposal, focus }: { workflowId: string; ownerId: string; navigation: ReactNode; onBack: () => void; onOpen: (id: string) => void; onAssignmentRun?: (runId: string) => void; launchContext?: WorkflowLaunchContext; assistantProposal?: AssistantProposalPreview; focus?: WorkflowEditorFocus }) {
  const [document, setDocument] = useState<WorkflowDocumentV2 | null>(null);
  const [template, setTemplate] = useState<{workflowId:string;name:string;description:string}|null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true; setDocument(null); setError("");
    void workflowApiV2.get(workflowId).then(data => { if (active) setDocument(data); }).catch(async reason => { if (!active) return; if(reason instanceof ApiRequestError && reason.status===404){try{const source=(await workflowApiV2.templates("course")).items.find(item=>item.workflowId===workflowId);if(active&&source){setTemplate(source);return;}}catch{/* Show the original load error. */}}if(active)setError(workflowErrorMessage(reason)); });
    return () => { active = false; };
  }, [workflowId, ownerId, retry]);
  if(template)return <main className="wf-v2-loading">{navigation}<WorkflowCreateDialog initialTemplate={template} courseLaunch onClose={onBack} onCreated={id=>{setTemplate(null);if(id===workflowId)setRetry(value=>value+1);else onOpen(id);}}/></main>;
  if (document) return <LiveWorkflowEditor key={`${ownerId}:${document.definition.workflowId}`} ownerId={ownerId} initial={document} initialFocus={focus} navigation={navigation} launchContext={launchContext} assistantProposal={assistantProposal} onBack={onBack} onOpen={onOpen} onAssignmentRun={onAssignmentRun} />;
  return <main className="wf-v2-loading">{navigation}{error ? <section className="wf-loading-error"><h1>工作流暂时无法打开</h1><p role="alert">{error}</p><button onClick={() => setRetry(value => value + 1)}>重新加载</button><button onClick={onBack}>{launchContext ? "返回动手任务" : "返回工作流库"}</button></section> : <LoadingCard/>}</main>;
}
