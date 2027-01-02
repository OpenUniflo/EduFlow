import { useComposerDraft } from "../conversation/composerDrafts";
import { useEffect, useState } from "react";
import { Target } from "lucide-react";
import { useLocation } from "react-router-dom";
import { Button } from "@/shared/ui/Button";
import { useAssistantRuntime } from "../AssistantRuntimeContext";
import { snapshotAssistantContext, type AssistantContext } from "../assistantContext";
import type { AssistantSurfaceCapability } from "../assistantContract";
import type { AssistantCardActions } from "../cards/AssistantCardView";
import type { AssistantObjectTarget } from "../objectTarget";
import { AssistantTimelineMessage, replyNotice, unansweredUserMessages } from "./AssistantTimeline";
import { ConversationWorkspace } from "../conversation/ConversationWorkspace";

/**
 * Floating Assistant surface. It shares the Home timeline renderer and the
 * same Global Assistant runtime; it never owns a second message format.
 */
export function AssistantConversation({ practice, context, open = true, composerDisabled, ownedCapabilities = [] }: { practice?: {hint:string;example?:string}; context: AssistantContext; open?: boolean; composerDisabled?: boolean; ownedCapabilities?: readonly AssistantSurfaceCapability[] }) {
  const runtime = useAssistantRuntime();
  const { draft, setText } = useComposerDraft(runtime.scope, runtime.activeSessionId);
  const location = useLocation();
  const [goalMode, setGoalMode] = useState(false);
  const [suggestionInsertion, setSuggestionInsertion] = useState<{ id: string; text: string } | null>(null);
  const ownsGoalPlanning = ownedCapabilities.includes("goal-planning");
  const visible = runtime.chatMessages;
  const unanswered = unansweredUserMessages(visible);
  const contextSnapshot = snapshotAssistantContext(context);
  const last = visible[visible.length - 1];
  const issue = replyNotice(visible, runtime.sending || runtime.loading, runtime.error);
  const retry = issue.retryable && !composerDisabled ? () => void runtime.retry() : undefined;

  // Goal mode belongs to one opening and one page, never to the next surface.
  useEffect(() => { setGoalMode(false); }, [location.pathname, open, ownsGoalPlanning]);

  const actions: AssistantCardActions = {
    // The page-owned Object Shell host is the only panel owner. A card never
    // navigates; it announces the object it describes and stays on this page.
    openObject: (target: AssistantObjectTarget, origin, trigger) => {
      // The object panel owns the screen while it is open; collapse the
      // floating surface instead of stacking a second right-hand column.
      window.dispatchEvent(new Event("eduflow:assistant-close"));
      window.dispatchEvent(new CustomEvent("eduflow:open-object", { detail: { target, origin, trigger } }));
    },
    useCourse: (planningMessageId, courseId, context) => runtime.useExistingCourse(planningMessageId, courseId, context),
    refineGoal: (planningMessageId, refinement, context) => runtime.refineGoal(planningMessageId, refinement, context),
    prepareBrief: (planningMessageId, input, context) => runtime.prepareCourseBrief({ planningMessageId, ...input }, context)
  };
  return <div className="assistant-conversation compact">
    <ConversationWorkspace
      mode="assistant"
      editor={{ value: draft.text, setValue: setText }}
      loading={runtime.loading}
      composerDisabled={composerDisabled}
      sending={runtime.sending}
      replying={runtime.replying}
      onStop={runtime.stop}
      insertText={suggestionInsertion?.text}
      insertKey={suggestionInsertion?.id}
      error={issue.banner}
      onRetry={issue.inline ? undefined : retry}
      messages={visible.map((message) => ({
        id: message.id,
        role: message.role === "user" ? "user" : "assistant",
        content: <AssistantTimelineMessage message={message} session={runtime.session} actions={actions} streaming={runtime.sending && message === last}
          unanswered={unanswered.has(message.id)}
          isLast={message === last} onRetry={retry} onSuggestion={(text) => setSuggestionInsertion({ id: crypto.randomUUID(), text })} />
      }))}
      composerNotice={practice?.example && !visible.length && !draft.text && !runtime.loading ?
        <Button variant="ghost" size="32" disabled={runtime.sending||composerDisabled}
          onClick={()=>void runtime.send("换个例子", contextSnapshot)}>换个例子</Button> : goalMode && <div className="assistant-goal">
        <span role="status">正在规划学习目标</span>
        <Button size="32" variant="ghost" onClick={() => setGoalMode(false)}>退出规划</Button>
      </div>}
      placeholder={practice ? "问问这道题…" : goalMode ? "用自己的话描述你想做到什么…" : "询问 EduFlow…"}
      onSend={async (value) => {
        if (goalMode) return (await runtime.planGoal(value, contextSnapshot)).ok;
        return runtime.send(value, contextSnapshot);
      }}
      composerActions={practice || ownsGoalPlanning ? undefined : (
        <Button variant="icon" size="32" className="assistant-plan" icon={<Target size={17} aria-hidden/>}
          aria-label="规划学习目标" title={goalMode ? "退出规划" : "规划学习目标"}
          aria-pressed={goalMode} onClick={() => setGoalMode(value => !value)}/>
      )}
    >
      {practice && !visible.length && !runtime.loading && <p>{practice.hint}</p>}
    </ConversationWorkspace>
  </div>;
}
