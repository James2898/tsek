import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { ScanFrameIcon } from "@/components/Icons";
import { useDeviceMode } from "@/hooks/useDeviceMode";
import { appReady } from "@/lib/appReady";
import type { NavItemId } from "@/lib/navigation";

interface WorkspaceSectionContent {
  heading: string;
  badge: string;
  badgeVariant: "pill-olive" | "pill-amber" | "pill-sand" | "pill-slate";
  description: string;
  phaseNote: string;
}

const DEFAULT_SECTION_CONTENT: WorkspaceSectionContent = Object.freeze({
  heading: "Exams Overview",
  badge: "Phase 0 Shell",
  badgeVariant: "pill-olive",
  description:
    "Your exams dashboard shell is ready. Exams, answer keys, and grading metrics will populate once Supabase persistence is wired.",
  phaseNote: "Connects in Phases 1–3",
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

export function App() {
  const { mode, isDesktop } = useDeviceMode();
  const [activeNav, setActiveNav] = useState<NavItemId>("exams");
  const [statusHint, setStatusHint] = useState<string | null>(null);

  const effectiveNav: NavItemId =
    !isDesktop && activeNav === "review" ? "exams" : activeNav;
  const activeSection =
    WORKSPACE_SECTIONS_MAP.get(effectiveNav) ?? DEFAULT_SECTION_CONTENT;

  const handleNavigate = (item: NavItemId) => {
    setActiveNav(item);
    setStatusHint(null);
  };

  return (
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
      onNewExam={() =>
        setStatusHint(
          "Exam creation and Sets A–D answer key editing connect in Phase 3.",
        )
      }
      onOpenReview={() => handleNavigate("review")}
      onSignOut={() =>
        setStatusHint(
          "Teacher authentication and sign-out connect in Phase 1.",
        )
      }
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

      {isDesktop && (
        <section
          className="glass-card workspace-quickstart"
          aria-label="Quick-Start Batch Scan"
        >
          <div className="workspace-quickstart__top">
            <div className="workspace-quickstart__lead">
              <div className="workspace-quickstart__icon" aria-hidden="true">
                <ScanFrameIcon size={21} />
              </div>
              <div>
                <h2 className="workspace-quickstart__title">
                  Quick-Start Batch Scan
                </h2>
                <p className="workspace-quickstart__sub">
                  Desktop Web Worker OMR pipeline · Available once Phase 4 scan
                  pipeline is wired
                </p>
              </div>
            </div>

            <div className="workspace-quickstart__actions">
              <button
                type="button"
                className="btn btn-white btn-sm"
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
              Drop up to <strong>50 sheet photos</strong> here to scan locally
              in your desktop browser (connects in Phase 4)
            </span>
            <span className="workspace-drop-strip__formats">
              JPEG · PNG · WebP · HEIC
            </span>
          </div>
        </section>
      )}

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
    </AppShell>
  );
}
