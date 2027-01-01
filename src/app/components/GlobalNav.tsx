import { frontendDemo } from "@/shared/api/previewTransport";
import { PreviewControl } from "../preview/PreviewControl";
import { showSocialPreview } from "@/shared/browser/socialPreview";
import { useClassData } from "@/features/course/classroom/client";
import { Bell, Blocks, Eye, GraduationCap, History, Home, LayoutGrid, LogIn, Network, Settings2, ShieldCheck, Users } from "lucide-react";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import type { MockSession } from "@/features/auth/types";
import { canManageCourses, canManageKnowledgeDomains } from "@/features/auth/capabilities";
import { authGateState } from "@/features/auth/authRedirect";
import { roleLabel } from "@/features/auth/roles";
import { AccountMenu } from "@/shared/ui/AccountMenu";
import { Avatar } from "@/shared/ui/Avatar";
import { BrandMark } from "@/shared/ui/BrandMark";
import { shortDisplayName } from "@/shared/ui/displayName";
import { deriveHomeNavigation, type HomeNavId } from "@/features/home/homeMainline";

export type GlobalNavActive = "home" | "archive" | "works" | "records" | "teaching" | "admin";

export type GlobalNavItem = {
  id: GlobalNavActive;
  to: string;
  label: string;
  icon: ComponentType<{ size?: number | string; "aria-hidden"?: boolean }>;
};

const learnerNavigationItems: Record<HomeNavId, GlobalNavItem> = {
  home: { id: "home", to: "/", label: "首页", icon: Home },
  archive: { id: "archive", to: "/archive", label: "地图", icon: Network },
  works: { id: "works", to: "/works", label: "作品", icon: LayoutGrid },
  records: { id: "records", to: "/records", label: "记录", icon: History },
  teaching: { id: "teaching", to: "/teaching", label: "教学", icon: GraduationCap },
  admin: { id: "admin", to: "/admin", label: "管理", icon: ShieldCheck }
};

/**
 * Logged-in learners always receive the same enabled workspaces in the same
 * order; learning state never hides one. Role workspaces append without
 * changing learner IA. Guests only receive Home, while every route stays
 * reachable by URL, ⌘K and the Assistant.
 */
export function getPrimaryNavigationItems(session?: MockSession | null): GlobalNavItem[] {
  if (!session) return [learnerNavigationItems.home];
  return deriveHomeNavigation({
    isTeacher: canManageCourses(session),
    isAdmin: canManageKnowledgeDomains(session)
  }).map((id) => learnerNavigationItems[id]);
}

function NavItem({ item, pending=0 }: { item: GlobalNavItem;pending?:number }) {
  const Icon = item.icon;
  return (
    <NavLink className="ef-nav-item" data-nav-id={item.id} end={item.to === "/"} to={item.to}
      state={item.id === "records" ? { resumeRecords: true } : undefined} aria-label={item.label}>
      <Icon size={20} aria-hidden />
      <span>{item.label}{pending>0&&<sup title={pending+" 份待评作业"}>{pending}</sup>}</span>
    </NavLink>
  );
}

export function GlobalNav({ session, onLogout, onOpenResources }: { session?: MockSession | null; onLogout?: () => void; onOpenResources?: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [accountOpen, setAccountOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [lastPath, setLastPath] = useState(location.pathname);

  useEffect(() => {
    if (lastPath !== location.pathname) {
      setAccountOpen(false);
      setLastPath(location.pathname);
    }
  }, [lastPath, location.pathname]);

  const assigned = useClassData<{assigned:number;todo:number;pending:number}>("counts",{},0,!!session && canManageCourses(session),session?.userId);
  const accountLabel = session ? shortDisplayName(session.name) : "";
  const accountMenu: ReactNode = accountOpen && session && typeof document !== "undefined"
    ? createPortal(
      <AccountMenu
        open
        className="ef-nav-account"
        name={session.name}
        email={session.email}
        role={roleLabel(session.role)}
        returnFocusRef={triggerRef}
        onClose={() => setAccountOpen(false)}
        onOpenPanel={() => navigate("/?panel=1")}
        items={[
          ...(onOpenResources ? [{ id: "resources", label: "资源中心", icon: <Blocks size={18} aria-hidden />, kbd: "MCP", onSelect: onOpenResources }] : []),
          ...(showSocialPreview() ? [
          { id: "visibility", label: "地图可见性与分享", icon: <Eye size={18} aria-hidden />, kbd: "预览", onSelect: () => navigate("/archive?panel=share") },
          { id: "people", label: "关注的人", icon: <Users size={18} aria-hidden />, kbd: "预览", onSelect: () => navigate("/archive?panel=people") },
          ] : []),
          { id: "settings", label: "设置", icon: <Settings2 size={18} aria-hidden />, onSelect: () => navigate("/settings") },
          ...(showSocialPreview() ? [{ id: "notifications", label: "通知", icon: <Bell size={18} aria-hidden />, kbd: "预览", onSelect: () => navigate("/archive?panel=notifications") }] : [])
        ]}
        onLogout={onLogout ? () => onLogout() : undefined}
      />,
      document.body
    )
    : null;

  return (
    <>
      <nav className="ef-nav ef-ui-glass ef-ui-glass--clear ef-ui-glass--r-24" aria-label="主导航" data-nav-role={session?.role ?? "guest"}>
        <NavLink className="ef-nav-logo" to="/" aria-label="EduFlow 首页">
          <BrandMark variant="rail" size={22} />
        </NavLink>
        <div className="ef-nav-grp">
          {getPrimaryNavigationItems(session).map((item) => <NavItem key={item.id} item={item} pending={item.id==="teaching"?assigned.data?.pending:0} />)}
        </div>
        <div className="ef-nav-spacer" />
        {frontendDemo && session && <PreviewControl />}
        {session ? (
          <div className="ef-nav-me-wrap">
            <button
              ref={triggerRef}
              id="ef-account-trigger"
              type="button"
              className={`ef-nav-me${accountOpen ? " is-open" : ""}`}
              aria-label={`账户：${session.name}，${accountOpen ? "收起" : "打开"}账户菜单`}
              aria-haspopup="menu"
              aria-expanded={accountOpen}
              aria-controls="ef-account-menu"
              onClick={() => setAccountOpen((value) => !value)}
            >
              <Avatar name={session.name} size={32} personColor="me" decorative />
              <span className="ef-nav-me-name">{accountLabel}</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="ef-nav-guest"
            aria-label="登录"
            onClick={() => navigate("/login", { state: authGateState(location) })}
          >
            <span className="ef-nav-guest-icon"><LogIn size={16} aria-hidden /></span>
            <span className="ef-nav-me-name">登录</span>
          </button>
        )}
      </nav>
      {accountMenu}
    </>
  );
}
