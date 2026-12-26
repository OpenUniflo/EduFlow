import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { fetchMentions,type HomeComposerProps } from "@/shared/ui/HomeComposer";
import { observeClasswork } from "@/features/course/classroom/client";
import { mentionReference } from "@/features/course/classroom/courseDirectory";

/** Only refresh the selected chips. Sending resolves every reference anew. */
export const mentionDirectory: HomeComposerProps["mentionDirectory"] = coursePreviewEnabled ? {
  includes: mentionReference,
  subscribe: observeClasswork,
  read: async selected => (await fetchMentions("",null,selected)).items,
} : undefined;
