import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import type { HomeComposerProps } from "@/shared/ui/HomeComposer";
import { classRequest, observeClasswork } from "@/features/course/classroom/client";
import { directoryMention, directoryReference, type DirectoryItem } from "@/features/course/classroom/courseDirectory";

export function readMentionDirectory(){
  return classRequest<{items:DirectoryItem[];points:{id:string;title:string;description?:string|null}[]}>(
    "course-directory",{points:"1"});
}

/** Use the same reader and opaque selections as search and assistant tools.
 * This only refreshes the chips. Sending still resolves every reference anew. */
export const mentionDirectory: HomeComposerProps["mentionDirectory"] = coursePreviewEnabled ? {
  includes: value=>directoryReference(value) || value.startsWith("knowledge:"),
  subscribe: observeClasswork,
  read: async () => {
    const {items,points}=await readMentionDirectory();
    return [...items.map(directoryMention),...points.map(point=>{
      const value="knowledge:"+point.id;
      return {kind:"knowledge" as const,label:point.title,meta:"学习点",id:value,value};
    })];
  },
} : undefined;
