import { useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { AuthGuard } from "@/components/AuthGuard";
import { AuthProvider } from "@/components/AuthProvider";
import { ScanFrameIcon } from "@/components/Icons";
import { StudentsScreen } from "@/components/StudentsScreen";
import { useAuth } from "@/hooks/useAuth";
import { useDeviceMode } from "@/hooks/useDeviceMode";
import { appReady } from "@/lib/appReady";
import type { DeviceMode } from "@/lib/deviceMode";
import type { NavItemId } from "@/lib/navigation";
import {
  getRoutePathForNav,
  navigateTo,
  parseLocationRoute,
  readCurrentLocation,
  subscribeNavigation,
} from "@/lib/router";
import type { AuthService } from "@/services/authService";
import {
  createStudentsService,
  type StudentsService,
} from "@/services/studentsService";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

export interface AppProps {
  readonly authService?: AuthService;
  readonly client?: TypedSupabaseClient;
  readonly studentsService?: StudentsService;
}

interface WorkspaceSectionContent {
  heading: string;
  badge: string;
  badgeVariant: "pill-olive" | "pill-amber" | "pill-sand" | "pill-slate";
  description: string;
  phaseNote: string;
}

const DEFAULT_SECTION_CONTENT: WorkspaceSectionContent = Object.freeze({
  heading: "Exams Overview",
  badge: "Phase 1 Auth",
  badgeVariant: "pill-olive",
  description:
    "Your exams dashboard shell is ready. Exams, answer keys, and grading metrics will populate once Phases 2–3 persistence screens are wired.",
  phaseNote: "Connects in Phases 2–3",
});

const WORKSPACE_SECTIONS_MAP = new Map<NavItemId, WorkspaceSectionContent>([
  ["exams", DEFAULT_SECTION_CONTENT],
  [
    "students",
    {
      heading: "Student Roster",
      badge: "Global Roster",
      badgeVariant: "pill-sand",
      description:
        "Manage the global student roster and ZipGrade CSV upsert workflow. Read-only browsing stays available on mobile devices.",
      phaseNote: "Connects in Phase 2",
    },
  ],
  [
    "review",
    {
      heading: "Review Queue",
      badge: "Desktop Only",
      badgeVariant: "pill-amber",
      description:
        "Resolve flagged bubbles, unreadable QR codes, and duplicate student sheets side-by-side on desktop.",
      phaseNote: "Connects in Phase 5",
    },
  ],
  [
    "exam",
    {
      heading: "Active Exam Workspace",
      badge: "60-Item ZipGrade",
      badgeVariant: "pill-olive",
      description:
        "Inspect scored results and dynamic translucent sheet overlays. Scanning and key editing stay gated to desktop capability.",
      phaseNote: "Connects in Phases 3–5",
    },
  ],
  [
    "settings",
    {
      heading: "Settings & Storage",
      badge: "30-Day Photo TTL",
      badgeVariant: "pill-slate",
      description:
        "Track warped-sheet storage usage within the 1 GB free-tier quota and manage manual photo cleanup.",
      phaseNote: "Connects in Phase 5",
    },
  ],
]);

function WorkspaceView({
  mode,
  isDesktop,
  client,
  studentsService,
}: {
  readonly mode: DeviceMode;
  readonly isDesktop: boolean;
  readonly client?: TypedSupabaseClient;
  readonly studentsService?: StudentsService;
}) {
  const { signOut, isSessionPaused } = useAuth();
  const [location, setLocation] = useState(() => readCurrentLocation());
  const [statusHint, setStatusHint] = useState<string | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [modalContainer, setModalContainer] = useState<HTMLDivElement | null>(
    null,
  );

  const resolvedStudentsService = useMemo<StudentsService>(
    () =>
      studentsService ??
      createStudentsService(client ? { client } : undefined),
    [studentsService, client],
  );

  useEffect(() => {
    return subscribeNavigation(() => {
      setLocation(readCurrentLocation());
    });
  }, []);

  const parsedRoute = parseLocationRoute(location.pathname, location.search);
  const routeNav: NavItemId =
    parsedRoute.kind === "workspace" ? parsedRoute.navId : "exams";
  const effectiveNav: NavItemId =
    !isDesktop && routeNav === "review" ? "exams" : routeNav;
  const activeSection =
    WORKSPACE_SECTIONS_MAP.get(effectiveNav) ?? DEFAULT_SECTION_CONTENT;

  const handleNavigate = (item: NavItemId) => {
    const nextItem: NavItemId = !isDesktop && item === "review" ? "exams" : item;
    navigateTo(getRoutePathForNav(nextItem));
    setStatusHint(null);
  };

  return (
    <>
      <div
        data-app-shell-wrapper=""
        inert={isImportModalOpen ? true : undefined}
      >
        <AppShell
          mode={mode}
          activeNav={effectiveNav}
          onNavigate={handleNavigate}
          title="Tsek Grade"
          subtitle={
            isDesktop
              ? "Desktop scanner ready · 60-item ZipGrade layout"
              : "Read-only mobile workspace · 60-item ZipGrade layout"
          }
          pendingReviewCount={0}
          onNewExam={() => {
            if (isSessionPaused) {
              return;
            }
            setStatusHint(
              "Exam creation and Sets A–D answer key editing connect in Phase 3.",
            );
          }}
          onOpenReview={() => {
            if (isSessionPaused) {
              return;
            }
            handleNavigate("review");
          }}
          onSignOut={() => {
            void signOut();
          }}
          ready={appReady}
        >
          {statusHint && (
            <div className="alert-banner alert-olive" role="status">
              <span>{statusHint}</span>
              <button
                type="button"
                className="btn btn-white btn-sm"
                onClick={() => setStatusHint(null)}
              >
                Dismiss
              </button>
            </div>
          )}

          {isDesktop && effectiveNav === "exams" && (
            <section
              className="glass-card workspace-quickstart"
              aria-label="Quick-Start Batch Scan"
            >
              <div className="workspace-quickstart__top">
                <div className="workspace-quickstart__lead">
                  <div
                    className="workspace-quickstart__icon"
                    aria-hidden="true"
                  >
                    <ScanFrameIcon size={21} />
                  </div>
                  <div>
                    <h2 className="workspace-quickstart__title">
                      Quick-Start Batch Scan
                    </h2>
                    <p className="workspace-quickstart__sub">
                      Desktop Web Worker OMR pipeline · Available once Phase 4
                      scan pipeline is wired
                    </p>
                  </div>
                </div>

                <div className="workspace-quickstart__actions">
                  <button
                    type="button"
                    className="btn btn-white btn-sm"
                    disabled={isSessionPaused}
                    onClick={() =>
                      setStatusHint(
                        "Marked PDF export connects in Phase 5 once scanned sheets exist.",
                      )
                    }
                  >
                    Export PDF
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={isSessionPaused}
                    onClick={() =>
                      setStatusHint(
                        "Batch sheet upload connects in Phase 4 Web Worker OMR.",
                      )
                    }
                  >
                    Upload Batch
                  </button>
                </div>
              </div>

              <div className="workspace-drop-strip">
                <span>
                  Drop up to <strong>50 sheet photos</strong> here to scan
                  locally in your desktop browser (connects in Phase 4)
                </span>
                <span className="workspace-drop-strip__formats">
                  JPEG · PNG · WebP · HEIC
                </span>
              </div>
            </section>
          )}

          {effectiveNav === "students" ? (
            <StudentsScreen
              mode={mode}
              studentsService={resolvedStudentsService}
              modalContainer={modalContainer}
              onImportModalOpenChange={setIsImportModalOpen}
            />
          ) : (
            <section className="glass-card workspace-card">
              <div className="workspace-card__header">
                <h2 className="workspace-card__title">
                  {activeSection.heading}
                </h2>
                <span className={`pill ${activeSection.badgeVariant}`}>
                  {activeSection.badge}
                </span>
              </div>
              <p className="workspace-card__copy">
                {activeSection.description}
              </p>
              <div className="workspace-card__meta">
                <span className="pill pill-slate">
                  {activeSection.phaseNote}
                </span>
                <span className="pill pill-sand">
                  Mode:{" "}
                  {isDesktop ? "Desktop Full Workspace" : "Mobile Read-Only"}
                </span>
              </div>
            </section>
          )}
        </AppShell>
      </div>

      <div ref={setModalContainer} data-modal-portal-root="" />
    </>
  );
}

export function App({ authService, client, studentsService }: AppProps = {}) {
  const { mode, isDesktop } = useDeviceMode();

  return (
    <AuthProvider authService={authService} client={client}>
      <AuthGuard mode={mode}>
        <WorkspaceView
          mode={mode}
          isDesktop={isDesktop}
          client={client}
          studentsService={studentsService}
        />
      </AuthGuard>
    </AuthProvider>
  );
}
