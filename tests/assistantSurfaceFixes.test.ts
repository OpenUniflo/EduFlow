import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("Assistant surface isolation and layout", () => {
  it("lets a page declare the Assistant capability it owns", () => {
    expect(read("src/features/archive/pages/ArchivePage.tsx")).toContain('ownedCapabilities={ARCHIVE_OWNED_CAPABILITIES}');
    expect(read("src/features/assistant/components/EduFlowAssistant.tsx")).toContain("ownedCapabilities");
    expect(read("src/features/assistant/components/AssistantConversation.tsx")).toContain('ownedCapabilities.includes("goal-planning")');
    expect(read("src/features/assistant/components/AssistantConversation.tsx")).toContain("aria-pressed={goalMode}");
  });

  it("uses a separate conversation source per contextual surface", () => {
    const runtime = read("src/features/assistant/AssistantRuntimeContext.tsx");
    expect(runtime).toContain("sourceRef");
    expect(runtime).toContain("source: sourceRef.current");
    expect(read("src/features/assistant/AssistantSurfaceContext.tsx")).toContain("assistantSessionScopeForPath");
    expect(read("src/features/archive/pages/ArchivePage.tsx")).toContain("ASSISTANT_ARCHIVE_PANEL_SOURCE");
    expect(read("src/features/home/ConversationHistory.tsx")).toContain("assistantSessionSourceLabel");
  });

  it("binds the Archive panel to its request and hides map hits when collapsed", () => {
    const page = read("src/features/archive/pages/ArchivePage.tsx");
    expect(page).toContain("const visibleAssistant = assistantOpen ? assistant : EMPTY_PRESENTATION");
    expect(page).toContain("planningMessageId");
    expect(page).not.toContain("A new assistant result reopens the assistant");
    expect(read("src/features/archive/components/ArchiveAssistantPanel.tsx")).toContain("onReplan();");
  });

  it("bounds the floating panel by the available viewport and highlights the active planning control", () => {
    const css = read("src/features/assistant/assistantSurface.css");
    expect(css).toContain("overflow-x: clip");
    const composer = read("src/features/assistant/conversation/conversationWorkspace.css");
    expect(read("src/features/assistant/components/AssistantConversation.tsx")).toContain('className="assistant-plan"');
    expect(composer).toContain('.assistant-plan[aria-pressed="true"]');
    expect(css).toContain("width: min(380px, 100vw - var(--sp-24))");
    expect(css).toContain("max-width: 100%");
  });
});
