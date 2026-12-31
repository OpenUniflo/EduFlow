import { samplePracticeTask } from "@/demo/preview/course/samplePracticeTask";
import type { PracticeTask } from "@/features/course/classroom/model";
import type { PeopleRepository } from "@/features/profile/people/PeopleRepository";
import type { CourseSocialRepository } from "@/features/course/immersive/courseSocial";
import { PreviewPeopleRepository } from "@/demo/preview/people/PreviewPeopleRepository";
import { PreviewCourseSocialRepository } from "@/demo/preview/course/PreviewCourseSocialRepository";
import { sampleWorkflowVersions } from "@/demo/preview/workflow/sampleWorkflowVersions";
import { sampleWorkflowAssistantProposal } from "@/demo/preview/workflow/sampleWorkflowAssistantProposal";
import type { AssistantProposalPreview } from "@/features/workflow/editor/v2/assistantProposalPreview";
import type { WorkflowVersionPreview } from "@/features/workflow/pages/worksPreview";
import type { SettingsPreview } from "@/features/settings/model/settingsPreview";
import { sampleSettingsPreview } from "@/demo/preview/settings/sampleSettingsPreview";
import type { AdminPreviewUser } from "@/features/admin/users/adminUsersPreview";
import { sampleAdminUsers } from "@/demo/preview/admin/sampleAdminUsers";

/**
 * Application-level injection of Feature Preview sources. The repository is
 * bound to the same contract a real backend adapter will implement, so swapping
 * preview for real data only changes this composition root.
 */
export type ApplicationPreviewServices = {
  peopleRepository: PeopleRepository;
  courseSocialRepository: CourseSocialRepository;
  practiceTask: PracticeTask;
  /** Synthetic, read-only version history for the Works card menu preview. */
  workflowVersions: readonly WorkflowVersionPreview[];
  /** Synthetic N12 assistant proposal; the editor renders it read-only. */
  assistantProposal: AssistantProposalPreview;
  /** Synthetic N26a settings preview: devices, notification toggles, privacy. */
  settings: SettingsPreview;
  /** Synthetic N17 admin directory; all identities are visibly sample. */
  adminUsers: readonly AdminPreviewUser[];
  /** Binds preview-only public subsets to the hydrated active Knowledge catalog. */
  bindKnowledgeCatalog(nodeIds: readonly string[]): void;
};

export function createPreviewApplicationServices(): ApplicationPreviewServices {
  const people = new PreviewPeopleRepository();
  const courseSocial = new PreviewCourseSocialRepository();
  return {
    peopleRepository: people,
    courseSocialRepository: courseSocial,
    practiceTask: samplePracticeTask,
    workflowVersions: sampleWorkflowVersions,
    assistantProposal: sampleWorkflowAssistantProposal,
    settings: sampleSettingsPreview,
    adminUsers: sampleAdminUsers,
    bindKnowledgeCatalog: (nodeIds) => people.bindKnowledgeNodeIds(nodeIds)
  };
}

export const previewApplicationServices = createPreviewApplicationServices();
