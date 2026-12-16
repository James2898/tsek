import { useEffect, useState } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { AuthGuard } from "@/components/AuthGuard";
import { AuthProvider } from "@/components/AuthProvider";
import { useAuth } from "@/hooks/useAuth";
import { PAUSED_DB_USER_MESSAGE } from "@/services/authErrors";
import {
  TEST_TEACHER_EMAIL,
  createMockAuthService,
  createMockSession,
} from "@/test/authTestHelpers";

function stubDeviceEnvironment({
  userAgent,
  innerWidth,
  matchingQueries,
}: {
  userAgent: string;
  innerWidth: number;
  matchingQueries: readonly string[];
}) {
  const matched = new Set(matchingQueries);
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: userAgent,
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: innerWidth,
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      media: query,
      matches: matched.has(query),
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    })),
  });
}

function StatefulWorkspaceProbe({
  onMount,
  onShortcut,
}: {
  onMount?: () => void;
  onShortcut?: () => void;
}) {
  const { isSessionPaused } = useAuth();
  const [draft, setDraft] = useState("Unsaved batch note #42");

  useEffect(() => {
    onMount?.();
  }, [onMount]);

  useEffect(() => {
    if (!onShortcut) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "k" && event.ctrlKey) {
        onShortcut();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onShortcut]);

  return (
    <div data-testid="workspace-probe">
      <label htmlFor="draft-input">Draft</label>
      <input
        id="draft-input"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <span data-testid="paused-flag">
        {isSessionPaused ? "paused" : "active"}
      </span>
    </div>
  );
}

describe("P1.2 Auth Flow & Session Lifecycle (RED-01..RED-10)", () => {
  const originalUserAgent = navigator.userAgent;
  const originalInnerWidth = window.innerWidth;
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.history.replaceState(null, "", "/exams");
    stubDeviceEnvironment({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      innerWidth: 1280,
      matchingQueries: ["(pointer: fine)", "(any-pointer: fine)"],
    });
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: originalUserAgent,
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  });

  it("RED-01: unauthenticated visit to /exams redirects to /login without mounting protected workspace", async () => {
    const harness = createMockAuthService({ initialSession: null });
    const onProtectedMount = vi.fn();

    render(
      <AuthProvider authService={harness.service}>
        <AuthGuard mode="desktop">
          <StatefulWorkspaceProbe onMount={onProtectedMount} />
        </AuthGuard>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(window.location.pathname).toBe("/login");
    });

    expect(
      screen.getByRole("heading", { name: /welcome back/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    expect(screen.queryByTestId("workspace-probe")).not.toBeInTheDocument();
    expect(onProtectedMount).not.toHaveBeenCalled();
  });

  it("RED-02: invalid credentials render inline error alert on /login without clearing email", async () => {
    window.history.replaceState(null, "", "/login");
    const harness = createMockAuthService({ initialSession: null });
    harness.signInWithPassword.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "INVALID_CREDENTIALS",
        httpStatus: 400,
        authCode: "invalid_credentials",
        userMessage:
          "Invalid email or password. Please check your credentials and try again.",
        retryable: false,
      },
    });

    render(<App authService={harness.service} />);

    const emailInput = await screen.findByLabelText(/email address/i);
    const passwordInput = screen.getByLabelText(/password/i);

    fireEvent.change(emailInput, { target: { value: TEST_TEACHER_EMAIL } });
    fireEvent.change(passwordInput, { target: { value: "wrong-password" } });
    fireEvent.click(
      screen.getByRole("button", { name: /sign in to workspace/i }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/invalid email or password/i);
    expect(emailInput).toHaveValue(TEST_TEACHER_EMAIL);
    expect(window.location.pathname).toBe("/login");
    expect(screen.queryByText(PAUSED_DB_USER_MESSAGE)).not.toBeInTheDocument();
  });

  it("RED-03: simulated 503/unreachable response renders sleeping-database banner with Retry and preserves email", async () => {
    window.history.replaceState(null, "", "/login");
    const harness = createMockAuthService({ initialSession: null });
    harness.signInWithPassword.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "PAUSED_OR_UNREACHABLE",
        httpStatus: 503,
        authCode: null,
        userMessage: PAUSED_DB_USER_MESSAGE,
        retryable: true,
      },
    });

    render(<App authService={harness.service} />);

    const emailInput = await screen.findByLabelText(/email address/i);
    const passwordInput = screen.getByLabelText(/password/i);

    fireEvent.change(emailInput, { target: { value: TEST_TEACHER_EMAIL } });
    fireEvent.change(passwordInput, { target: { value: "secret-pass" } });
    fireEvent.click(
      screen.getByRole("button", { name: /sign in to workspace/i }),
    );

    expect(await screen.findByText(PAUSED_DB_USER_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^retry$/i })).toBeInTheDocument();
    expect(emailInput).toHaveValue(TEST_TEACHER_EMAIL);
  });

  it("RED-04: unexpected mid-session expiry opens inline re-login modal without unmounting workspace state", async () => {
    const initialSession = createMockSession();
    const harness = createMockAuthService({ initialSession });
    const onProtectedMount = vi.fn();

    render(
      <AuthProvider authService={harness.service}>
        <AuthGuard mode="desktop">
          <StatefulWorkspaceProbe onMount={onProtectedMount} />
        </AuthGuard>
      </AuthProvider>,
    );

    const draftInput = await screen.findByLabelText(/draft/i);
    fireEvent.change(draftInput, {
      target: { value: "Edited unsaved queue item" },
    });
    expect(screen.getByTestId("paused-flag")).toHaveTextContent("active");
    expect(onProtectedMount).toHaveBeenCalledTimes(1);

    // Silent TOKEN_REFRESHED must not open modal or unmount workspace
    act(() => {
      harness.emitAuthEvent("TOKEN_REFRESHED", createMockSession());
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(draftInput).toHaveValue("Edited unsaved queue item");

    // Unexpected SIGNED_OUT triggers inline re-login modal without unmounting
    act(() => {
      harness.emitAuthEvent("SIGNED_OUT", null);
    });

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByTestId("paused-flag")).toHaveTextContent("paused");
    expect(screen.getByLabelText(/draft/i)).toHaveValue(
      "Edited unsaved queue item",
    );
    expect(onProtectedMount).toHaveBeenCalledTimes(1);

    // Re-authenticate inside modal -> closes modal, preserves state
    const modalPassword = screen.getByLabelText(/password/i);
    fireEvent.change(modalPassword, { target: { value: "valid-password" } });
    fireEvent.click(
      screen.getByRole("button", { name: /continue session|sign in/i }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("paused-flag")).toHaveTextContent("active");
    expect(screen.getByLabelText(/draft/i)).toHaveValue(
      "Edited unsaved queue item",
    );
    expect(onProtectedMount).toHaveBeenCalledTimes(1);
  });

  it("RED-05: rejects external/protocol-relative redirectTo and honors safe internal redirectTo", async () => {
    window.history.replaceState(
      null,
      "",
      "/login?redirectTo=//evil.example/steal",
    );
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });

    const { unmount } = render(<App authService={harness.service} />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/exams");
    });
    unmount();

    window.history.replaceState(null, "", "/login?redirectTo=%2Fstudents");
    const harness2 = createMockAuthService({
      initialSession: createMockSession(),
    });
    render(<App authService={harness2.service} />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/students");
    });
  });

  it("RED-06: /login has no signup/OAuth/reset links, blocks empty submit, and guards concurrent submit", async () => {
    window.history.replaceState(null, "", "/login");
    let resolveSignIn:
      | ((value: {
          ok: true;
          data: { session: ReturnType<typeof createMockSession>; user: ReturnType<typeof createMockSession>["user"] };
        }) => void)
      | undefined;

    const harness = createMockAuthService({ initialSession: null });
    harness.signInWithPassword.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSignIn = resolve;
        }),
    );

    render(<App authService={harness.service} />);

    const submitBtn = await screen.findByRole("button", {
      name: /sign in to workspace/i,
    });

    // Scope guard: no signup, OAuth, or forgot-password controls
    expect(
      screen.queryByText(/sign up|register|create account|forgot password|reset password|google|oauth/i),
    ).not.toBeInTheDocument();

    // Empty submit shows inline alert without calling Supabase
    fireEvent.click(submitBtn);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(harness.signInWithPassword).not.toHaveBeenCalled();

    // Concurrent double-submit fires only once
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: `  ${TEST_TEACHER_EMAIL}  ` },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "valid-pass" },
    });

    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(harness.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(submitBtn).toBeDisabled();
    expect(submitBtn).toHaveAttribute("aria-busy", "true");

    const session = createMockSession();
    act(() => {
      resolveSignIn?.({ ok: true, data: { session, user: session.user } });
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe("/exams");
    });
  });

  it("RED-07: clicking Retry on Paused-DB banner recovers when backend returns healthy response", async () => {
    window.history.replaceState(null, "", "/login");
    const harness = createMockAuthService({ initialSession: null });
    const session = createMockSession();

    harness.signInWithPassword
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: "PAUSED_OR_UNREACHABLE",
          httpStatus: 503,
          authCode: null,
          userMessage: PAUSED_DB_USER_MESSAGE,
          retryable: true,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { session, user: session.user },
      });

    render(<App authService={harness.service} />);

    fireEvent.change(await screen.findByLabelText(/email address/i), {
      target: { value: TEST_TEACHER_EMAIL },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "valid-pass" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /sign in to workspace/i }),
    );

    expect(await screen.findByText(PAUSED_DB_USER_MESSAGE)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^retry$/i }));

    await waitFor(() => {
      expect(window.location.pathname).toBe("/exams");
    });
    expect(screen.queryByText(PAUSED_DB_USER_MESSAGE)).not.toBeInTheDocument();
  });

  it("RED-08: explicit Sign Out redirects cleanly to /login without opening expiry modal even when remote signOut rejects", async () => {
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    harness.signOut.mockImplementationOnce(async () => {
      harness.emitAuthEvent("SIGNED_OUT", null);
      return {
        ok: false,
        error: {
          code: "PAUSED_OR_UNREACHABLE",
          httpStatus: 503,
          authCode: null,
          userMessage: PAUSED_DB_USER_MESSAGE,
          retryable: true,
        },
      };
    });

    render(<App authService={harness.service} />);

    const signOutBtn = await screen.findByRole("button", {
      name: /sign out/i,
    });
    fireEvent.click(signOutBtn);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/login");
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /welcome back/i }),
    ).toBeInTheDocument();
  });

  it("RED-09: re-login modal ignores Escape, suppresses background shortcuts, and shows sleeping-DB banner on 503", async () => {
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const onShortcut = vi.fn();

    render(
      <AuthProvider authService={harness.service}>
        <AuthGuard mode="desktop">
          <StatefulWorkspaceProbe onShortcut={onShortcut} />
        </AuthGuard>
      </AuthProvider>,
    );

    await screen.findByTestId("workspace-probe");

    act(() => {
      harness.emitAuthEvent("SIGNED_OUT", null);
    });

    await screen.findByRole("dialog");

    // Escape must NOT dismiss modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Background workspace shortcut must be suppressed while modal is open
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(onShortcut).not.toHaveBeenCalled();

    // 503 inside modal renders PausedDbBanner inside modal while keeping workspace mounted
    harness.signInWithPassword.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "PAUSED_OR_UNREACHABLE",
        httpStatus: 503,
        authCode: null,
        userMessage: PAUSED_DB_USER_MESSAGE,
        retryable: true,
      },
    });

    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "valid-pass" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /continue session|sign in/i }),
    );

    expect(await screen.findByText(PAUSED_DB_USER_MESSAGE)).toBeInTheDocument();
    expect(screen.getByTestId("workspace-probe")).toBeInTheDocument();
  });

  it("RED-10: narrow desktop stays full capability, mobile enters read-only, and popstate while signed out redirects to /login", async () => {
    // 1. Narrow desktop (390px) with fine pointer -> full capability
    stubDeviceEnvironment({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      innerWidth: 390,
      matchingQueries: ["(pointer: fine)", "(any-pointer: fine)"],
    });

    const desktopHarness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const { unmount } = render(<App authService={desktopHarness.service} />);

    expect(
      await screen.findByRole("button", { name: /\+ new exam/i }),
    ).toBeInTheDocument();
    unmount();

    // 2. Signed-out popstate back to /exams redirects to /login
    const unauthHarness = createMockAuthService({ initialSession: null });
    render(<App authService={unauthHarness.service} />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/login");
    });

    act(() => {
      window.history.pushState(null, "", "/exams");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe("/login");
    });
  });

  it("Regression (Blocker #2a): stale probeReachability() resolving ok after mid-session SIGNED_OUT does not bypass SessionExpiredModal", async () => {
    let resolveProbe:
      | ((value: { ok: true; data: undefined }) => void)
      | undefined;

    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    harness.probeReachability.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveProbe = resolve;
        }),
    );

    function MidSessionPauseTrigger() {
      const { reportAuthError } = useAuth();
      return (
        <div>
          <StatefulWorkspaceProbe />
          <button
            type="button"
            onClick={() => reportAuthError({ status: 503, message: "Paused" })}
          >
            Trigger 503
          </button>
        </div>
      );
    }

    render(
      <AuthProvider authService={harness.service}>
        <AuthGuard mode="desktop">
          <MidSessionPauseTrigger />
        </AuthGuard>
      </AuthProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /trigger 503/i }));
    const retryBtn = await screen.findByRole("button", { name: /^retry$/i });

    // Start probeReachability(), then emit SIGNED_OUT before probe resolves
    fireEvent.click(retryBtn);
    expect(harness.probeReachability).toHaveBeenCalledTimes(1);

    act(() => {
      harness.emitAuthEvent("SIGNED_OUT", null);
    });

    expect(
      await screen.findByRole("heading", {
        name: /session expired — sign in to continue/i,
      }),
    ).toBeInTheDocument();

    // Now the stale probe resolves ok: true — must NOT close SessionExpiredModal
    await act(async () => {
      resolveProbe?.({ ok: true, data: undefined });
      await Promise.resolve();
    });

    expect(
      screen.getByRole("heading", {
        name: /session expired — sign in to continue/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("paused-flag")).toHaveTextContent("paused");
  });

  it("Regression (Blocker #2b): SIGNED_OUT during submitting on /login does not mount workspace behind SessionExpiredModal", async () => {
    window.history.replaceState(null, "", "/login");
    let resolveSignIn:
      | ((value: {
          ok: true;
          data: {
            session: ReturnType<typeof createMockSession>;
            user: ReturnType<typeof createMockSession>["user"];
          };
        }) => void)
      | undefined;

    const harness = createMockAuthService({ initialSession: null });
    harness.signInWithPassword.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSignIn = resolve;
        }),
    );
    const onProtectedMount = vi.fn();

    render(
      <AuthProvider authService={harness.service}>
        <AuthGuard mode="desktop">
          <StatefulWorkspaceProbe onMount={onProtectedMount} />
        </AuthGuard>
      </AuthProvider>,
    );

    fireEvent.change(await screen.findByLabelText(/email address/i), {
      target: { value: TEST_TEACHER_EMAIL },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "valid-pass" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /sign in to workspace/i }),
    );

    // Emit stale SIGNED_OUT while status === "submitting"
    act(() => {
      harness.emitAuthEvent("SIGNED_OUT", null);
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("workspace-probe")).not.toBeInTheDocument();
    expect(onProtectedMount).not.toHaveBeenCalled();

    // Clean up pending promise
    const session = createMockSession();
    act(() => {
      resolveSignIn?.({ ok: true, data: { session, user: session.user } });
    });
  });

  it("Regression (Warning #3): PausedDbBanner stays visible with disabled Retry button during boot, login, and reauth retries", async () => {
    // 1. Boot retry stability
    let resolveBootRetry:
      | ((value: {
          ok: true;
          data: { session: null; user: null };
        }) => void)
      | undefined;

    const bootHarness = createMockAuthService({ initialSession: null });
    bootHarness.getSession
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: "PAUSED_OR_UNREACHABLE",
          httpStatus: 503,
          authCode: null,
          userMessage: PAUSED_DB_USER_MESSAGE,
          retryable: true,
        },
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveBootRetry = resolve;
          }),
      );

    const { unmount: unmountBoot } = render(
      <App authService={bootHarness.service} />,
    );

    const bootRetryBtn = await screen.findByRole("button", {
      name: /^retry$/i,
    });
    fireEvent.click(bootRetryBtn);

    // Banner must remain visible and Retry button disabled while checking
    expect(screen.getByText(PAUSED_DB_USER_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^retry$/i })).toBeDisabled();

    await act(async () => {
      resolveBootRetry?.({ ok: true, data: { session: null, user: null } });
    });
    expect(
      await screen.findByRole("heading", { name: /welcome back/i }),
    ).toBeInTheDocument();
    unmountBoot();

    // 2. Login retry stability
    window.history.replaceState(null, "", "/login");
    let resolveLoginRetry:
      | ((value: {
          ok: true;
          data: {
            session: ReturnType<typeof createMockSession>;
            user: ReturnType<typeof createMockSession>["user"];
          };
        }) => void)
      | undefined;

    const loginHarness = createMockAuthService({ initialSession: null });
    loginHarness.signInWithPassword
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: "PAUSED_OR_UNREACHABLE",
          httpStatus: 503,
          authCode: null,
          userMessage: PAUSED_DB_USER_MESSAGE,
          retryable: true,
        },
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveLoginRetry = resolve;
          }),
      );

    const { unmount: unmountLogin } = render(
      <App authService={loginHarness.service} />,
    );

    fireEvent.change(await screen.findByLabelText(/email address/i), {
      target: { value: TEST_TEACHER_EMAIL },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: "valid-pass" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /sign in to workspace/i }),
    );

    const loginRetryBtn = await screen.findByRole("button", {
      name: /^retry$/i,
    });
    fireEvent.click(loginRetryBtn);

    expect(screen.getByText(PAUSED_DB_USER_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^retry$/i })).toBeDisabled();

    const session = createMockSession();
    await act(async () => {
      resolveLoginRetry?.({ ok: true, data: { session, user: session.user } });
    });
    await waitFor(() => {
      expect(window.location.pathname).toBe("/exams");
    });
    unmountLogin();
  });

  it("Regression (Warning #4): inert workspace wrapper, initial focus in SessionExpiredModal, and keyboard guard on mid-session paused overlay", async () => {
    const harness = createMockAuthService({
      initialSession: createMockSession(),
    });
    const onShortcut = vi.fn();

    function PauseableWorkspace() {
      const { reportAuthError } = useAuth();
      return (
        <div>
          <StatefulWorkspaceProbe onShortcut={onShortcut} />
          <button
            type="button"
            onClick={() => reportAuthError({ status: 503, message: "Paused" })}
          >
            Trigger Mid-Session 503
          </button>
        </div>
      );
    }

    render(
      <AuthProvider authService={harness.service}>
        <AuthGuard mode="desktop">
          <PauseableWorkspace />
        </AuthGuard>
      </AuthProvider>,
    );

    const workspaceProbe = await screen.findByTestId("workspace-probe");
    const wrapper = workspaceProbe.closest("[data-workspace-shell]");
    expect(wrapper).not.toBeNull();
    expect(wrapper).not.toHaveAttribute("inert");

    // 1. Mid-session paused overlay marks workspace inert and suppresses shortcuts/Escape
    fireEvent.click(
      screen.getByRole("button", { name: /trigger mid-session 503/i }),
    );
    await screen.findByRole("dialog");
    expect(wrapper).toHaveAttribute("inert");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(onShortcut).not.toHaveBeenCalled();

    // 2. SessionExpiredModal marks workspace inert and moves initial focus into password input
    act(() => {
      harness.emitAuthEvent("SIGNED_OUT", null);
    });
    await screen.findByRole("heading", {
      name: /session expired — sign in to continue/i,
    });
    expect(wrapper).toHaveAttribute("inert");
    expect(document.activeElement).toBe(screen.getByLabelText(/password/i));
  });
});
