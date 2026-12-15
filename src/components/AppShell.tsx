import type { ComponentType, ReactNode } from "react";
import {
  AlertTriangleIcon,
  BellIcon,
  BrandCheckIcon,
  DashboardGridIcon,
  FileTextIcon,
  LogOutIcon,
  PhoneIcon,
  SettingsGearIcon,
  UsersIcon,
  type IconProps,
} from "@/components/Icons";
import type { DeviceMode } from "@/lib/deviceMode";
import {
  UTILITY_NAV_ITEMS,
  getVisiblePrimaryNavItems,
  type NavItemId,
} from "@/lib/navigation";
import "@/components/AppShell.css";

export interface AppShellProps {
  mode: DeviceMode;
  activeNav: NavItemId;
  onNavigate: (item: NavItemId) => void;
  title: string;
  subtitle?: string;
  pendingReviewCount?: number;
  onNewExam?: () => void;
  onOpenReview?: () => void;
  onSignOut?: () => void;
  desktopActions?: ReactNode;
  ready?: boolean;
  children: ReactNode;
}

const NAV_ICON_MAP = new Map<NavItemId, ComponentType<IconProps>>([
  ["exams", DashboardGridIcon],
  ["students", UsersIcon],
  ["review", AlertTriangleIcon],
  ["exam", FileTextIcon],
  ["settings", SettingsGearIcon],
]);

const MOBILE_READONLY_NOTICE =
  "Read-only mobile view — switch to a desktop browser to scan sheets, edit keys, or export PDFs.";

export function AppShell({
  mode,
  activeNav,
  onNavigate,
  title,
  subtitle,
  pendingReviewCount = 0,
  onNewExam,
  onOpenReview,
  onSignOut,
  desktopActions,
  ready,
  children,
}: AppShellProps) {
  const isDesktop = mode === "desktop";
  const primaryNavItems = getVisiblePrimaryNavItems(mode);
  const handleReviewTrigger = () => {
    if (onOpenReview) {
      onOpenReview();
      return;
    }
    onNavigate("review");
  };

  return (
    <div
      className={`app-shell app-shell--${mode}`}
      data-device-mode={mode}
    >
      <aside className="app-shell__rail" aria-label="Main navigation">
        <div className="app-shell__rail-top">
          <button
            type="button"
            className="app-shell__brand-mark"
            aria-label="Tsek Grade"
            title="Tsek Grade"
            onClick={() => onNavigate("exams")}
          >
            <BrandCheckIcon size={21} />
          </button>

          <nav
            className="app-shell__rail-nav"
            aria-label="Primary workspace navigation"
          >
            {primaryNavItems.map((item) => {
              const Icon = NAV_ICON_MAP.get(item.id) ?? DashboardGridIcon;
              const isActive = activeNav === item.id;
              const showReviewBadge =
                item.id === "review" && pendingReviewCount > 0;
              const tipLabel = showReviewBadge
                ? `${item.label} (${pendingReviewCount})`
                : item.label;

              return (
                <button
                  key={item.id}
                  type="button"
                  className={`rail-btn${isActive ? " rail-btn--active" : ""}`}
                  aria-label={tipLabel}
                  title={tipLabel}
                  data-tip={tipLabel}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onNavigate(item.id)}
                >
                  {showReviewBadge && (
                    <span className="badge-dot" aria-hidden="true" />
                  )}
                  <Icon size={18} />
                </button>
              );
            })}
          </nav>
        </div>

        <div className="app-shell__rail-bottom">
          {UTILITY_NAV_ITEMS.map((item) => {
            const Icon = NAV_ICON_MAP.get(item.id) ?? SettingsGearIcon;
            const isActive = activeNav === item.id;

            return (
              <button
                key={item.id}
                type="button"
                className={`rail-btn${isActive ? " rail-btn--active" : ""}`}
                aria-label={item.label}
                title={item.label}
                data-tip={item.label}
                aria-current={isActive ? "page" : undefined}
                onClick={() => onNavigate(item.id)}
              >
                <Icon size={18} />
              </button>
            );
          })}

          <button
            type="button"
            className="rail-btn rail-btn--danger"
            aria-label="Sign Out"
            title="Sign Out"
            data-tip="Sign Out"
            onClick={onSignOut}
          >
            <LogOutIcon size={18} />
          </button>
        </div>
      </aside>

      <main
        className="app-shell__main"
        data-ready={ready === undefined ? undefined : String(ready)}
      >
        {!isDesktop && (
          <div
            className="mobile-banner"
            role="status"
            aria-label="Mobile read-only mode notice"
          >
            <PhoneIcon size={16} className="mobile-banner__icon" />
            <span>{MOBILE_READONLY_NOTICE}</span>
          </div>
        )}

        <header className="app-shell__topbar">
          <div>
            <h1 className="app-shell__title">{title}</h1>
            {subtitle && (
              <div className="app-shell__topbar-sub">
                <span className="status-dot" aria-hidden="true" />
                <span>{subtitle}</span>
              </div>
            )}
          </div>

          {isDesktop && (
            <div className="app-shell__topbar-actions">
              {desktopActions}
              <button
                type="button"
                className="btn btn-primary"
                onClick={onNewExam}
              >
                + New Exam
              </button>
              <button
                type="button"
                className="btn-icon-circle"
                aria-label={
                  pendingReviewCount > 0
                    ? `Review Queue (${pendingReviewCount})`
                    : "Review Queue"
                }
                title={
                  pendingReviewCount > 0
                    ? `${pendingReviewCount} sheets need review`
                    : "Review Queue"
                }
                onClick={handleReviewTrigger}
              >
                {pendingReviewCount > 0 && (
                  <span className="badge-dot" aria-hidden="true" />
                )}
                <BellIcon size={17} />
              </button>
            </div>
          )}
        </header>

        <div className="app-shell__content">{children}</div>
      </main>
    </div>
  );
}
