import { showSocialPreview } from "@/shared/browser/socialPreview";
import { Plus, Search, Users } from "lucide-react";
import type { FollowedPerson } from "@/features/profile/people/PeopleRepository";
import { useActivationGuard } from "@/shared/ui/useActivationGuard";
import { Avatar } from "@/shared/ui/Avatar";
import { PreviewBadge } from "@/shared/ui/PreviewBadge";

function shortName(person: FollowedPerson) {
  return person.displayName.replace(/^示例\s*·\s*/, "");
}

export function ArchivePeopleBar({ sessionName, people, selectedIds, searchExpanded, personExpanded, shareExpanded, onToggleMe, onTogglePerson, onOpenPeople, onOpenSearch }: {
  sessionName: string;
  people: readonly FollowedPerson[];
  selectedIds: readonly string[];
  searchExpanded?: boolean;
  personExpanded?: boolean;
  shareExpanded?: boolean;
  onToggleMe: (shift: boolean) => void;
  onTogglePerson: (person: FollowedPerson, shift: boolean) => void;
  onOpenPeople: () => void;
  onOpenSearch: () => void;
}) {
  const acceptSwitch = useActivationGuard();
  const meActive = selectedIds.includes("me");
  return (
    <nav className="ef-atlas-people ef-ui-glass ef-ui-glass--regular" role="toolbar" aria-label="地图人物"
      onClickCapture={event => {
        if (!acceptSwitch(event) || event.detail > 1) event.stopPropagation();
      }}>
        <button type="button" className="ef-atlas-people-courses atlas-discover-trigger" aria-expanded={searchExpanded} aria-controls="atlas-discover" onClick={onOpenSearch}>
          <Search size={15} aria-hidden />课程与搜索
        </button>
      {showSocialPreview() && <button type="button" className="ef-atlas-people-social" onClick={onOpenPeople} aria-expanded={!!shareExpanded} aria-label="人与分享" title="人与分享">
        <Users size={18} aria-hidden />
      </button>}
      <span className="ef-atlas-people-sep" aria-hidden />
      <button type="button" className="ef-atlas-person-pill" aria-label="我的地图" aria-expanded={!!personExpanded && meActive} aria-pressed={meActive} onClick={(event) => onToggleMe(event.shiftKey)} title={showSocialPreview()?"我的地图（按住 Shift 可多选对比）":"我的地图"}>
        <Avatar name={sessionName} size={24} personColor="me" decorative />
        <span>我</span>
      </button>
      {showSocialPreview() && <>
      {people.filter((person) => person.sample).slice(0, 4).map((person) => {
        const active = selectedIds.includes(person.id);
        return (
          <button type="button" key={person.id} aria-label={shortName(person)} className="ef-atlas-person-pill" aria-expanded={!!personExpanded && active} aria-pressed={active} onClick={(event) => onTogglePerson(person, event.shiftKey)} title={`${shortName(person)} 的地图（按住 Shift 可多选对比）`} data-preview="sample">
            <Avatar name={shortName(person)} size={24} personColor={person.accent as "me" | "orange" | "cyan" | "rose"} decorative />
            <span>{shortName(person)}</span>
          </button>
        );
      })}
      <button type="button" className="ef-atlas-people-add" onClick={onOpenPeople} aria-label="添加关注的人" title="添加关注的人"><Plus size={15} aria-hidden /></button>
      <PreviewBadge className="ef-atlas-people-preview" />
      </>}
    </nav>
  );
}
