import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/AppShell";
import { getNavItem } from "@/lib/navigation";

const MOBILE_BANNER_TEXT =
  "Read-only mobile view — switch to a desktop browser to scan sheets, edit keys, or export PDFs.";

describe("AppShell", () => {
  it("renders slim left icon rail, desktop-only controls, and no mobile banner in desktop mode (including 768px width)", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 768,
    });
    const onNavigate = vi.fn();
    const onNewExam = vi.fn();
    const onOpenReview = vi.fn();
    const onSignOut = vi.fn();

    render(
      <AppShell
        mode="desktop"
        activeNav="exams"
        onNavigate={onNavigate}
        title="Tsek Grade"
        subtitle="Desktop scanner ready"
        pendingReviewCount={3}
        onNewExam={onNewExam}
        onOpenReview={onOpenReview}
        onSignOut={onSignOut}
        desktopActions={
          <button type="button" data-testid="custom-desktop-action">
            Export PDF
          </button>
        }
        ready
      >
        <section>Exams Overview</section>
      </AppShell>,
    );

    expect(screen.queryByText(MOBILE_BANNER_TEXT)).not.toBeInTheDocument();

    const sidebar = screen.getByRole("complementary", {
      name: /main navigation/i,
    });
    const examsBtn = within(sidebar).getByRole("button", {
      name: /exams dashboard/i,
    });
    const studentsBtn = within(sidebar).getByRole("button", {
      name: /student roster/i,
    });
    const reviewRailBtn = within(sidebar).getByRole("button", {
      name: /review queue/i,
    });
    const activeExamBtn = within(sidebar).getByRole("button", {
      name: /active exam workspace/i,
    });
    const settingsBtn = within(sidebar).getByRole("button", {
      name: /settings & storage/i,
    });
    const signOutBtn = within(sidebar).getByRole("button", {
      name: /sign out/i,
    });

    expect(examsBtn).toHaveAttribute("aria-current", "page");
    expect(studentsBtn).not.toHaveAttribute("aria-current");
    expect(reviewRailBtn).toBeInTheDocument();
    expect(reviewRailBtn.querySelector(".badge-dot")).toBeInTheDocument();
    expect(activeExamBtn).toBeInTheDocument();
    expect(settingsBtn).toBeInTheDocument();
    expect(signOutBtn).toBeInTheDocument();

    // Prototype-safe lookup rejects prototype chain keys (SEED-008)
    expect(getNavItem("__proto__")).toBeUndefined();
    expect(getNavItem("constructor")).toBeUndefined();
    expect(getNavItem("toString")).toBeUndefined();
    expect(getNavItem("exams")?.label).toBe("Exams Dashboard");

    const header = screen.getByRole("banner");
    expect(within(header).queryByRole("navigation")).not.toBeInTheDocument();
    expect(
      within(header).getByRole("button", { name: /\+ new exam/i }),
    ).toBeInTheDocument();
    expect(
      within(header).getByRole("button", { name: /review queue/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("custom-desktop-action")).toBeInTheDocument();

    fireEvent.click(studentsBtn);
    expect(onNavigate).toHaveBeenCalledWith("students");

    fireEvent.click(within(header).getByRole("button", { name: /\+ new exam/i }));
    expect(onNewExam).toHaveBeenCalledTimes(1);

    fireEvent.click(signOutBtn);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("renders mobile read-only notice banner and omits desktop-only controls in mobile-readonly mode", () => {
    const onNavigate = vi.fn();

    render(
      <AppShell
        mode="mobile-readonly"
        activeNav="exams"
        onNavigate={onNavigate}
        title="Tsek Grade"
        subtitle="Read-only mobile workspace"
        pendingReviewCount={3}
        desktopActions={
          <button type="button" data-testid="custom-desktop-action">
            Export PDF
          </button>
        }
        ready
      >
        <section>Exams Overview</section>
      </AppShell>,
    );

    const banner = screen.getByRole("status", {
      name: /mobile read-only mode notice/i,
    });
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveTextContent(MOBILE_BANNER_TEXT);

    const sidebar = screen.getByRole("complementary", {
      name: /main navigation/i,
    });
    expect(
      within(sidebar).getByRole("button", { name: /exams dashboard/i }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      within(sidebar).getByRole("button", { name: /student roster/i }),
    ).toBeInTheDocument();
    expect(
      within(sidebar).getByRole("button", { name: /active exam workspace/i }),
    ).toBeInTheDocument();
    expect(
      within(sidebar).getByRole("button", { name: /settings & storage/i }),
    ).toBeInTheDocument();
    expect(
      within(sidebar).getByRole("button", { name: /sign out/i }),
    ).toBeInTheDocument();

    // Desktop-only controls must be omitted from the DOM
    expect(
      within(sidebar).queryByRole("button", { name: /review queue/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /\+ new exam/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /review queue/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("custom-desktop-action"),
    ).not.toBeInTheDocument();

    // Shared read-only content remains rendered and no duplicate top pill nav exists
    expect(screen.getByText("Exams Overview")).toBeInTheDocument();
    const header = screen.getByRole("banner");
    expect(within(header).queryByRole("navigation")).not.toBeInTheDocument();
  });
});
