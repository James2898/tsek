import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnswerKeyEditorScreen } from "@/components/AnswerKeyEditorScreen";
import { AppShell } from "@/components/AppShell";
import { AuthGuard } from "@/components/AuthGuard";
import { AuthProvider } from "@/components/AuthProvider";
import { ExamCreateScreen } from "@/components/ExamCreateScreen";
import { ExamDetailScreen } from "@/components/ExamDetailScreen";
import { ExamsDashboardScreen } from "@/components/ExamsDashboardScreen";
import { ReviewOverviewScreen } from "@/components/ReviewOverviewScreen";
import { SettingsScreen } from "@/components/SettingsScreen";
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
import type { ScannerClient } from "@/services/scannerClient";
import {
  createStorageTtlService,
  type AutoPurgeExamFailure,
  type StorageTtlService,
} from "@/services/storageTtlService";
import {
  createStudentsService,
  type StudentsService,
} from "@/services/studentsService";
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
  readonly storageTtlService?: StorageTtlService;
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
  phaseNote: "Phase 5 Active",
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
      phaseNote: "Phase 5 Active",
    },
  ],
  ["exam", DEFAULT_SECTION_CONTENT],
]);

interface AutoPurgeNoticeState {
  readonly message: string;
  readonly failedExamIds: readonly string[];
  readonly isRetrying: boolean;
}

function WorkspaceView({
  mode,
  isDesktop,
  client,
  hasInjectedAuthService,
  studentsService,
  examsService,
  submissionsService,
  storageTtlService,
  scannerClient,
}: {
  readonly mode: DeviceMode;
  readonly isDesktop: boolean;
  readonly client?: TypedSupabaseClient;
  readonly hasInjectedAuthService?: boolean;
  readonly studentsService?: StudentsService;
  readonly examsService?: ExamsService;
  readonly submissionsService?: SubmissionsService;
  readonly storageTtlService?: StorageTtlService;
  readonly scannerClient?: ScannerClient;
}) {
  const { signOut, isSessionPaused, reportAuthError } = useAuth();
  const [location, setLocation] = useState(() => readCurrentLocation());
  const [pendingReviewCount, setPendingReviewCount] = useState(0);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isKeyConfirmModalOpen, setIsKeyConfirmModalOpen] = useState(false);
  const [isKeyImportModalOpen, setIsKeyImportModalOpen] = useState(false);
  const [isResultsDrawerOpen, setIsResultsDrawerOpen] = useState(false);
  const [modalContainer, setModalContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const [autoPurgeNotice, setAutoPurgeNotice] =
    useState<AutoPurgeNoticeState | null>(null);

  const autoPurgeStartedRef = useRef(false);
  const autoPurgeInFlightRef = useRef(false);
  const isMountedRef = useRef(true);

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

  const resolvedStorageTtlService = useMemo<StorageTtlService>(
    () =>
      storageTtlService ??
      createStorageTtlService(client ? { client } : undefined),
    [storageTtlService, client],
  );

  // Shared handler for initial desktop 30-day UTC auto-purge and retry
  const executeAutoPurge = useCallback(
    async (examIdsFilter?: readonly string[]) => {
      if (!isDesktop || autoPurgeInFlightRef.current) {
        return;
      }
      autoPurgeInFlightRef.current = true;
      setAutoPurgeNotice((prev) =>
        prev ? { ...prev, isRetrying: true } : prev,
      );

      try {
        const res =
          await resolvedStorageTtlService.runAutoPurgeEligibleExams(
            examIdsFilter,
          );
        if (!isMountedRef.current) {
          return;
        }

        if (!res.ok) {
          if (res.error.code === "CONFIG_ERROR") {
            setAutoPurgeNotice((prev) =>
              prev ? { ...prev, isRetrying: false } : prev,
            );
            return;
          }
          if (res.error.code === "AUTH_REQUIRED") {
            setAutoPurgeNotice((prev) =>
              prev ? { ...prev, isRetrying: false } : prev,
            );
            reportAuthError(res.error.rawError);
            return;
          }
          setAutoPurgeNotice({
            message: `30-day photo auto-purge paused: ${res.error.userMessage}`,
            failedExamIds: examIdsFilter ?? [],
            isRetrying: false,
          });
          return;
        }

        const { failedExams, abortedReason } = res.data;
        if (abortedReason === "AUTH_REQUIRED") {
          setAutoPurgeNotice((prev) =>
            prev ? { ...prev, isRetrying: false } : prev,
          );
          const authErr = failedExams.find(
            (f) => f.error.code === "AUTH_REQUIRED",
          );
          reportAuthError(authErr?.error.rawError ?? null);
          return;
        }

        if (failedExams.length === 0) {
          setAutoPurgeNotice(null);
          return;
        }

        const firstFailure: AutoPurgeExamFailure = failedExams[0]!;
        const countSuffix =
          failedExams.length > 1
            ? ` (+${failedExams.length - 1} more exam(s))`
            : "";
        setAutoPurgeNotice({
          message: `30-day photo auto-purge could not clear "${firstFailure.examTitle}": ${firstFailure.error.userMessage}${countSuffix}`,
          failedExamIds: failedExams.map((f) => f.examId),
          isRetrying: false,
        });
      } finally {
        autoPurgeInFlightRef.current = false;
      }
    },
    [isDesktop, reportAuthError, resolvedStorageTtlService],
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // AC-13: Run non-blocking desktop 30-day UTC auto-purge once per workspace entry (StrictMode safe)
  useEffect(() => {
    if (!isDesktop || autoPurgeStartedRef.current) {
      return;
    }
    // In tests with an injected mock AuthService and no injected storageTtlService/client,
    // skip hitting the live Supabase endpoint with a synthetic test session.
    if (hasInjectedAuthService && !storageTtlService && !client) {
      return;
    }
    autoPurgeStartedRef.current = true;
    void executeAutoPurge();
  }, [
    client,
    executeAutoPurge,
    hasInjectedAuthService,
    isDesktop,
    storageTtlService,
  ]);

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

    if (effectiveNav === "settings") {
      return (
        <SettingsScreen
          mode={mode}
          storageTtlService={resolvedStorageTtlService}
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
          {autoPurgeNotice && (
            <div
              className="alert-banner alert-amber auto-purge-notice"
              role="status"
            >
              <span>{autoPurgeNotice.message}</span>
              <div className="review-inline-confirm__actions">
                <button
                  type="button"
                  className="btn btn-white btn-sm"
                  disabled={autoPurgeNotice.isRetrying}
                  onClick={() =>
                    void executeAutoPurge(
                      autoPurgeNotice.failedExamIds.length > 0
                        ? autoPurgeNotice.failedExamIds
                        : undefined,
                    )
                  }
                >
                  {autoPurgeNotice.isRetrying ? "Retrying…" : "Retry"}
                </button>
                <button
                  type="button"
                  className="btn btn-white btn-sm"
                  onClick={() => setAutoPurgeNotice(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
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
  storageTtlService,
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
          hasInjectedAuthService={Boolean(authService)}
          studentsService={studentsService}
          examsService={examsService}
          submissionsService={submissionsService}
          storageTtlService={storageTtlService}
          scannerClient={scannerClient}
        />
      </AuthGuard>
    </AuthProvider>
  );
}
