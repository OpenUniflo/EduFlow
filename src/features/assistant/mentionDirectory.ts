import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import type { HomeComposerProps } from "@/shared/ui/HomeComposer";
import { classRequest, observeClasswork } from "@/features/course/classroom/client";
import { directoryMention, directoryReference, type DirectoryItem } from "@/features/course/classroom/courseDirectory";

/** Use the same reader and opaque selections as search and assistant tools.
 * This only refreshes the chips. Sending still resolves every reference anew. */
export const mentionDirectory: HomeComposerProps["mentionDirectory"] = coursePreviewEnabled ? {
  includes: directoryReference,
  subscribe: observeClasswork,
  read: async () => (await classRequest<{items:DirectoryItem[]}>("course-directory")).items.map(directoryMention),
} : undefined;
