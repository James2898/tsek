import { useEffect, useMemo, useState } from "react";
import { AnswerKeyEditorScreen } from "@/components/AnswerKeyEditorScreen";
import { AppShell } from "@/components/AppShell";
import { AuthGuard } from "@/components/AuthGuard";
import { AuthProvider } from "@/components/AuthProvider";
import { ExamCreateScreen } from "@/components/ExamCreateScreen";
import { ExamDetailScreen } from "@/components/ExamDetailScreen";
import { ExamsDashboardScreen } from "@/components/ExamsDashboardScreen";
import { ReviewOverviewScreen } from "@/components/ReviewOverviewScreen";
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
  createExamsService,
  type ExamsService,
} from "@/services/examsService";
import {
  createStudentsService,
  type StudentsService,
} from "@/services/studentsService";
import type { ScannerClient } from "@/services/scannerClient";
import {
  createSubmissionsService,
  type SubmissionsService,
} from "@/services/submissionsService";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

export interface AppProps {
  readonly authService?: AuthService;
  readonly client?: TypedSupabaseClient;
  readonly studentsService?: StudentsService;
  readonly examsService?: ExamsService;
  readonly submissionsService?: SubmissionsService;
  readonly scannerClient?: ScannerClient;
}

interface WorkspaceSectionContent {
  heading: string;
  badge: string;
  badgeVariant: "pill-olive" | "pill-amber" | "pill-sand" | "pill-slate";
  description: string;
  phaseNote: string;
}

const DEFAULT_SECTION_CONTENT: WorkspaceSectionContent = Object.freeze({
  heading: "Active Exam Workspace",
  badge: "60-Item ZipGrade",
  badgeVariant: "pill-olive",
  description:
    "Select an exam from the Exams Dashboard to inspect results or configure Sets A–D answer keys.",
  phaseNote: "Phase 3 Active",
});

const WORKSPACE_SECTIONS_MAP = new Map<NavItemId, WorkspaceSectionContent>([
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
    DEFAULT_SECTION_CONTENT,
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
  examsService,
  submissionsService,
  scannerClient,
}: {
  readonly mode: DeviceMode;
  readonly isDesktop: boolean;
  readonly client?: TypedSupabaseClient;
  readonly studentsService?: StudentsService;
  readonly examsService?: ExamsService;
  readonly submissionsService?: SubmissionsService;
  readonly scannerClient?: ScannerClient;
}) {
  const { signOut, isSessionPaused } = useAuth();
  const [location, setLocation] = useState(() => readCurrentLocation());
  const [pendingReviewCount, setPendingReviewCount] = useState(0);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isKeyConfirmModalOpen, setIsKeyConfirmModalOpen] = useState(false);
  const [isKeyImportModalOpen, setIsKeyImportModalOpen] = useState(false);
  const [isResultsDrawerOpen, setIsResultsDrawerOpen] = useState(false);
  const [modalContainer, setModalContainer] = useState<HTMLDivElement | null>(
    null,
  );

  const resolvedStudentsService = useMemo<StudentsService>(
    () =>
      studentsService ??
      createStudentsService(client ? { client } : undefined),
    [studentsService, client],
  );

  const resolvedExamsService = useMemo<ExamsService>(
    () =>
      examsService ?? createExamsService(client ? { client } : undefined),
    [examsService, client],
  );

  const resolvedSubmissionsService = useMemo<SubmissionsService>(
    () =>
      submissionsService ??
      createSubmissionsService(client ? { client } : undefined),
    [submissionsService, client],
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
  };

  const renderMainContent = () => {
    if (effectiveNav === "students") {
      return (
        <StudentsScreen
          mode={mode}
          studentsService={resolvedStudentsService}
          modalContainer={modalContainer}
          onImportModalOpenChange={setIsImportModalOpen}
        />
      );
    }

    if (parsedRoute.kind === "workspace") {
      if (parsedRoute.examView === "new") {
        return (
          <ExamCreateScreen
            mode={mode}
            examsService={resolvedExamsService}
          />
        );
      }

      if (parsedRoute.examView === "keys" && parsedRoute.examId) {
        return (
          <AnswerKeyEditorScreen
            key={parsedRoute.examId}
            examId={parsedRoute.examId}
            mode={mode}
            examsService={resolvedExamsService}
            modalContainer={modalContainer}
            onConfirmModalOpenChange={setIsKeyConfirmModalOpen}
            onImportModalOpenChange={setIsKeyImportModalOpen}
          />
        );
      }

      if (parsedRoute.examView === "detail" && parsedRoute.examId) {
        return (
          <ExamDetailScreen
            key={parsedRoute.examId}
            examId={parsedRoute.examId}
            activeTab={parsedRoute.tab}
            mode={mode}
            examsService={resolvedExamsService}
            studentsService={resolvedStudentsService}
            submissionsService={resolvedSubmissionsService}
            scannerClient={scannerClient}
            modalContainer={modalContainer}
            onDrawerOpenChange={setIsResultsDrawerOpen}
          />
        );
      }

      if (effectiveNav === "review") {
        return (
          <ReviewOverviewScreen
            mode={mode}
            examsService={resolvedExamsService}
            submissionsService={resolvedSubmissionsService}
            onPendingReviewCountChange={setPendingReviewCount}
          />
        );
      }

      if (effectiveNav === "exams") {
        return (
          <ExamsDashboardScreen
            mode={mode}
            examsService={resolvedExamsService}
            studentsService={resolvedStudentsService}
            onPendingReviewCountChange={setPendingReviewCount}
          />
        );
      }
    }

    return (
      <section className="glass-card workspace-card">
        <div className="workspace-card__header">
          <h2 className="workspace-card__title">{activeSection.heading}</h2>
          <span className={`pill ${activeSection.badgeVariant}`}>
            {activeSection.badge}
          </span>
        </div>
        <p className="workspace-card__copy">{activeSection.description}</p>
        <div className="workspace-card__meta">
          <span className="pill pill-slate">{activeSection.phaseNote}</span>
          <span className="pill pill-sand">
            Mode: {isDesktop ? "Desktop Full Workspace" : "Mobile Read-Only"}
          </span>
        </div>
      </section>
    );
  };

  return (
    <>
      <div
        data-app-shell-wrapper=""
        inert={
          isImportModalOpen ||
          isKeyConfirmModalOpen ||
          isKeyImportModalOpen ||
          isResultsDrawerOpen
            ? true
            : undefined
        }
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
          pendingReviewCount={pendingReviewCount}
          onNewExam={() => {
            if (isSessionPaused) {
              return;
            }
            navigateTo("/exams/new");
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
          {renderMainContent()}
        </AppShell>
      </div>

      <div ref={setModalContainer} data-modal-portal-root="" />
    </>
  );
}

export function App({
  authService,
  client,
  studentsService,
  examsService,
  submissionsService,
  scannerClient,
}: AppProps = {}) {
  const { mode, isDesktop } = useDeviceMode();

  return (
    <AuthProvider authService={authService} client={client}>
      <AuthGuard mode={mode}>
        <WorkspaceView
          mode={mode}
          isDesktop={isDesktop}
          client={client}
          studentsService={studentsService}
          examsService={examsService}
          submissionsService={submissionsService}
          scannerClient={scannerClient}
        />
      </AuthGuard>
    </AuthProvider>
  );
}
