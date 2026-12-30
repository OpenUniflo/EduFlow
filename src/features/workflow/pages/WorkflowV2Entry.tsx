import { CloudVersionChoice } from "../browser/BrowserWorkflowSync";
import type { SyncConflict } from "../browser/browserDraftSync";
import { BrowserWorkflowApi } from "../browser/BrowserWorkflowApi";
import { peekWorkflowSessionRecovery } from "../editor/v2/workflowSessionRecovery";
import { ApiRequestError } from "@/shared/api/apiClient";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { workflowErrorMessage } from "../repository/v2/WorkflowApiV2";
import { workflowApiV2 } from "../application/v2/useWorkflowV2Controller";
import type { JsonValue, WorkflowDocumentV2, WorkflowEditorFocus, WorkflowLaunchContext } from "../domain/v2/types";
import { WorkflowCreateDialog } from "./WorkflowCreateDialog";
import { LiveWorkflowEditor } from "../editor/v2/LiveWorkflowEditor";
import type { AssistantProposalPreview } from "../editor/v2/assistantProposalPreview";
import { WorkflowWorkspace } from "../editor/v2/WorkflowWorkspace";
import { LoadingCard } from "../editor/v2/LoadingCard";
import "../editor/v2/workflowV2.css";

export function WorkflowV2Route({ verifyInputs, practice, workflowId, ownerId, navigation, backLabel, onBack, onOpen, onAssignmentRun, assignmentRunLabel, assignmentResources, trialInput, launchContext, assistantProposal, focus }: { verifyInputs?:()=>Promise<void>; practice?:import("../editor/v2/LiveWorkflowEditor").PracticeControls; workflowId: string; ownerId: string; navigation: ReactNode; backLabel?: string; onBack: () => void; onOpen: (id: string) => void; onAssignmentRun?: (runId: string) => void; assignmentRunLabel?:string; assignmentResources?:(runId:string)=>ReactNode; trialInput?:JsonValue; launchContext?: WorkflowLaunchContext; assistantProposal?: AssistantProposalPreview; focus?: WorkflowEditorFocus }) {
  const workspace = useContext(WorkflowWorkspace);
  const [document, setDocument] = useState<WorkflowDocumentV2 | null>(null);
  const [template, setTemplate] = useState<{workflowId:string;name:string;description:string}|null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [syncWarning, setSyncWarning] = useState(false);
  const [conflict, setConflict] = useState<SyncConflict>();
  useEffect(() => {
    let active = true; setDocument(null); setError("");
    setConflict(undefined);
    setSyncWarning(false);
    async function openDocument() {
      if (workflowApiV2 instanceof BrowserWorkflowApi && !peekWorkflowSessionRecovery(ownerId, workflowId)) {
        // Refresh before mounting the editor. Never reload an in-progress edit or a pinned run.
        const result = await workflowApiV2.checkCloudDocuments("auto", workflowId).catch(() => undefined);
        if (active) {
          setConflict(result?.conflicts[0]);
          setSyncWarning(!result);
        }
      }
      return workflowApiV2.get(workflowId);
    }
    void openDocument().then(data => { if (active) setDocument(data); }).catch(async reason => { if (!active) return; if(reason instanceof ApiRequestError && reason.status===404){try{const source=(await workflowApiV2.templates("course")).items.find(item=>item.workflowId===workflowId);if(active&&source){setTemplate(source);return;}}catch{/* Show the original load error. */}}if(active)setError(workflowErrorMessage(reason)); });
    return () => { active = false; };
  }, [workflowId, ownerId, retry]);
  if (conflict && conflict.account === ownerId && conflict.remote.workflow_id === workflowId && workflowApiV2 instanceof BrowserWorkflowApi) {
    return <main className="wf-v2-loading">{navigation}<CloudVersionChoice api={workflowApiV2} conflict={conflict}
      onClose={() => setConflict(undefined)} onDone={useCloud => {
        if (useCloud) { setDocument(null); setRetry(value => value + 1); }
        setConflict(undefined);
      }}/></main>;
  }
  if(template)return <main className="wf-v2-loading">{navigation}<WorkflowCreateDialog initialTemplate={template} courseLaunch onClose={onBack} onCreated={id=>{setTemplate(null);if(id===workflowId)setRetry(value=>value+1);else onOpen(id);}}/></main>;
  if (document) return <WorkflowWorkspace.Provider value={backLabel ? {...workspace, back:backLabel} : workspace}>
    <LiveWorkflowEditor syncWarning={syncWarning} verifyInputs={verifyInputs} practice={practice} key={`${ownerId}:${document.definition.workflowId}`} ownerId={ownerId} initial={document} trialInput={trialInput} initialFocus={focus} navigation={navigation} launchContext={launchContext} assistantProposal={assistantProposal} onBack={onBack} onOpen={onOpen} onAssignmentRun={onAssignmentRun} assignmentRunLabel={assignmentRunLabel} assignmentResources={assignmentResources} />
  </WorkflowWorkspace.Provider>;
  return <main className="wf-v2-loading">{navigation}{error ? <section className="wf-loading-error"><h1>工作流暂时无法打开</h1><p role="alert">{error}</p><button onClick={() => setRetry(value => value + 1)}>重新加载</button><button onClick={onBack}>{backLabel ?? (launchContext ? "返回实践任务" : "返回工作流库")}</button></section> : <LoadingCard/>}</main>;
}
