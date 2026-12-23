import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/components/AuthProvider";
import { SettingsScreen } from "@/components/SettingsScreen";
import type { ExamRow } from "@/services/database.types";
import {
  STORAGE_QUOTA_BYTES,
  type ClearExamPhotosResult,
  type StorageTtlService,
  type StorageUsageExamSummary,
  type StorageUsageSnapshot,
} from "@/services/storageTtlService";
import {
  createMockAuthService,
  createMockSession,
} from "@/test/authTestHelpers";

function makeExam(overrides: Partial<ExamRow> = {}): ExamRow {
  return {
    id: "exam-1",
    title: "Midterm Algebra",
    subject: "Mathematics",
    layout: "zg60",
    item_count: 20,
    photos_cleared_at: null,
    created_at: "2026-12-20T08:00:00Z",
    ...overrides,
  };
}

function makeSummary(
  overrides: Partial<StorageUsageExamSummary> = {},
): StorageUsageExamSummary {
  return {
    exam: makeExam(),
    photoCount: 12,
    knownBytes: 5_000_000,
    sizeUnavailableCount: 0,
    status: "active",
    ...overrides,
  };
}

function makeSnapshot(
  exams: readonly StorageUsageExamSummary[],
  totalKnownBytes?: number,
): StorageUsageSnapshot {
  const bytes =
    totalKnownBytes ?? exams.reduce((sum, e) => sum + e.knownBytes, 0);
  const sizeUnavailableCount = exams.reduce(
    (sum, e) => sum + e.sizeUnavailableCount,
    0,
  );
  return {
    quotaBytes: STORAGE_QUOTA_BYTES,
    totalKnownBytes: bytes,
    totalPhotoCount: exams.reduce((sum, e) => sum + e.photoCount, 0),
    sizeUnavailableCount,
    usedPct: Math.min(100, Math.max(0, (bytes / STORAGE_QUOTA_BYTES) * 100)),
    exams,
  };
}

function renderWithAuth(ui: React.ReactNode) {
  const harness = createMockAuthService({
    initialSession: createMockSession(),
  });
  return render(<AuthProvider authService={harness.service}>{ui}</AuthProvider>);
}

describe("SettingsScreen — 1 GB meter, breakdown & inline two-step Clear Photos", () => {
  it("RED-9a: renders 1 GB storage meter with progressbar semantics and 80%/95% warning/critical states", async () => {
    const amberSnapshot = makeSnapshot(
      [makeSummary({ knownBytes: 850_000_000 })],
      850_000_000,
    );
    const serviceAmber: StorageTtlService = {
      loadStorageUsage: vi.fn(async () => ({
        ok: true as const,
        data: amberSnapshot,
      })),
      clearExamPhotos: vi.fn(),
      runAutoPurgeEligibleExams: vi.fn(),
    };

    const { unmount } = renderWithAuth(
      <SettingsScreen mode="desktop" storageTtlService={serviceAmber} />,
    );

    const barAmber = await screen.findByRole("progressbar");
    expect(barAmber).toHaveAttribute("aria-valuemin", "0");
    expect(barAmber).toHaveAttribute("aria-valuemax", "100");
    expect(barAmber).toHaveAttribute("aria-valuenow", "85");
    expect(barAmber.querySelector(".storage-meter-bar__fill--amber")).not.toBeNull();
    unmount();

    const dangerSnapshot = makeSnapshot(
      [makeSummary({ knownBytes: 960_000_000 })],
      960_000_000,
    );
    const serviceDanger: StorageTtlService = {
      loadStorageUsage: vi.fn(async () => ({
        ok: true as const,
        data: dangerSnapshot,
      })),
      clearExamPhotos: vi.fn(),
      runAutoPurgeEligibleExams: vi.fn(),
    };

    renderWithAuth(
      <SettingsScreen mode="desktop" storageTtlService={serviceDanger} />,
    );
    const barDanger = await screen.findByRole("progressbar");
    expect(barDanger).toHaveAttribute("aria-valuenow", "96");
    expect(barDanger.querySelector(".storage-meter-bar__fill--danger")).not.toBeNull();
  });

  it("RED-9b: handles loading, genuine empty state, Size unavailable metadata, and PausedDbBanner onRetry without EMPTY_* fallback", async () => {
    let attempt = 0;
    const service: StorageTtlService = {
      loadStorageUsage: vi.fn(async () => {
        attempt += 1;
        if (attempt === 1) {
          return {
            ok: false as const,
            error: {
              code: "PAUSED_OR_UNREACHABLE" as const,
              sqlState: null,
              httpStatus: 503,
              userMessage:
                "Database is waking up or temporarily unreachable. Please retry in a moment.",
              retryable: true,
              constraint: null,
              rawError: new Error("503"),
              stage: "read" as const,
            },
          };
        }
        if (attempt === 2) {
          return {
            ok: true as const,
            data: makeSnapshot([]),
          };
        }
        return {
          ok: true as const,
          data: makeSnapshot([
            makeSummary({ knownBytes: 0, sizeUnavailableCount: 4 }),
          ]),
        };
      }),
      clearExamPhotos: vi.fn(),
      runAutoPurgeEligibleExams: vi.fn(),
    };

    renderWithAuth(
      <SettingsScreen mode="desktop" storageTtlService={service} />,
    );

    // First attempt -> PausedDbBanner, NOT "No exams yet."
    expect(await screen.findByRole("alert")).toHaveTextContent(/database is sleeping/i);
    expect(screen.queryByText(/no exams yet/i)).not.toBeInTheDocument();

    // Retry -> genuine empty state
    fireEvent.click(screen.getByRole("button", { name: /^retry$/i }));
    expect(await screen.findByText(/no exams yet/i)).toBeInTheDocument();

    // Refresh -> Size unavailable (shown in both meter summary and exam row)
    fireEvent.click(screen.getByRole("button", { name: /refresh/i }));
    const unavailableEls = await screen.findAllByText(/size unavailable/i);
    expect(unavailableEls.length).toBeGreaterThanOrEqual(2);
  });

  it("RED-9c: shows inline two-step Confirm Clear Photos / Cancel without window.confirm and resets on exam switch", async () => {
    const confirmSpy = vi
      .spyOn(window, "confirm")
      .mockImplementation(() => true);

    try {
      const snapshot = makeSnapshot([
        makeSummary({
          exam: makeExam({ id: "exam-1", title: "Midterm Algebra" }),
          photoCount: 10,
          knownBytes: 2_000_000,
        }),
        makeSummary({
          exam: makeExam({ id: "exam-2", title: "Final Geometry" }),
          photoCount: 5,
          knownBytes: 1_000_000,
        }),
      ]);

      const clearMock = vi.fn(
        async (examId: string): Promise<ClearExamPhotosResult> => ({
          ok: true,
          data: {
            examId,
            deletedPathsCount: 5,
            clearedSubmissionRows: 5,
            failedPaths: [],
            storageCleared: true,
            photosClearedAt: "2026-12-23T12:00:00Z",
          },
        }),
      );

      const service: StorageTtlService = {
        loadStorageUsage: vi.fn(async () => ({
          ok: true as const,
          data: snapshot,
        })),
        clearExamPhotos: clearMock,
        runAutoPurgeEligibleExams: vi.fn(),
      };

      renderWithAuth(
        <SettingsScreen mode="desktop" storageTtlService={service} />,
      );

      const clearButtons = await screen.findAllByRole("button", {
        name: /finalize & clear photos/i,
      });
      expect(clearButtons).toHaveLength(2);

      // Click first exam's Clear Photos -> reveals inline confirm for Midterm Algebra
      fireEvent.click(clearButtons[0]!);
      const firstConfirmBtn = screen.getByRole("button", {
        name: /confirm clear photos/i,
      });
      expect(firstConfirmBtn).toBeInTheDocument();
      expect(
        firstConfirmBtn.closest(".review-inline-confirm"),
      ).toHaveTextContent(/csv export/i);

      // Switch to second exam -> resets pending confirm to Final Geometry
      fireEvent.click(clearButtons[1]!);
      const confirmBanner = screen
        .getByRole("button", { name: /confirm clear photos/i })
        .closest(".review-inline-confirm");
      expect(confirmBanner).toHaveTextContent("Final Geometry");

      // Confirm -> executes clearExamPhotos("exam-2") and never calls window.confirm
      fireEvent.click(
        screen.getByRole("button", { name: /confirm clear photos/i }),
      );
      await waitFor(() => {
        expect(clearMock).toHaveBeenCalledWith("exam-2");
      });
      expect(confirmSpy).not.toHaveBeenCalled();
    } finally {
      confirmSpy.mockRestore();
    }
  });

  it("RED-10b: reconciles partialResult and retries via single shared recursive handler", async () => {
    const snapshot = makeSnapshot([
      makeSummary({
        exam: makeExam({ id: "exam-1", title: "Midterm Algebra" }),
        photoCount: 10,
        knownBytes: 2_000_000,
      }),
    ]);

    let callCount = 0;
    const clearMock = vi.fn(
      async (examId: string): Promise<ClearExamPhotosResult> => {
        callCount += 1;
        if (callCount === 1) {
          return {
            ok: false,
            error: {
              code: "UNKNOWN_DB_ERROR",
              sqlState: null,
              httpStatus: 500,
              userMessage: "Temporary error stamping photos_cleared_at.",
              retryable: true,
              constraint: null,
              rawError: new Error("500"),
              stage: "db_update",
            },
            partialResult: {
              examId,
              deletedPathsCount: 10,
              clearedSubmissionRows: 10,
              failedPaths: [],
              storageCleared: true,
              photosClearedAt: null,
            },
          };
        }
        return {
          ok: true,
          data: {
            examId,
            deletedPathsCount: 0,
            clearedSubmissionRows: 0,
            failedPaths: [],
            storageCleared: true,
            photosClearedAt: "2026-12-23T12:05:00Z",
          },
        };
      },
    );

    const service: StorageTtlService = {
      loadStorageUsage: vi.fn(async () => ({
        ok: true as const,
        data: snapshot,
      })),
      clearExamPhotos: clearMock,
      runAutoPurgeEligibleExams: vi.fn(),
    };

    renderWithAuth(
      <SettingsScreen mode="desktop" storageTtlService={service} />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /finalize & clear photos/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /confirm clear photos/i }),
    );

    // Partial failure alert with Retry button
    expect(
      await screen.findByText(/temporary error stamping photos_cleared_at/i),
    ).toBeInTheDocument();
    const retryBtn = screen.getByRole("button", { name: /retry clear/i });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByText(/cleared 2026-12-23/i)).toBeInTheDocument();
    });
    expect(clearMock).toHaveBeenCalledTimes(2);
  });

  it("RED-12b: enables CSV/Clear Photos per capability mode rather than viewport width", async () => {
    const snapshot = makeSnapshot([
      makeSummary({
        exam: makeExam({ id: "exam-1", title: "Midterm Algebra" }),
      }),
    ]);
    const service: StorageTtlService = {
      loadStorageUsage: vi.fn(async () => ({
        ok: true as const,
        data: snapshot,
      })),
      clearExamPhotos: vi.fn(),
      runAutoPurgeEligibleExams: vi.fn(),
    };

    // mobile-readonly: Clear Photos disabled with desktop-only hint
    const { unmount } = renderWithAuth(
      <SettingsScreen mode="mobile-readonly" storageTtlService={service} />,
    );
    const mobileBtn = await screen.findByRole("button", {
      name: /finalize & clear photos/i,
    });
    expect(mobileBtn).toBeDisabled();
    expect(mobileBtn).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByText(
        /switch to a desktop browser to scan sheets or export pdfs/i,
      ),
    ).toBeInTheDocument();
    unmount();

    // desktop mode even on narrow viewport: enabled
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 375,
    });
    renderWithAuth(
      <SettingsScreen mode="desktop" storageTtlService={service} />,
    );
    const desktopBtn = await screen.findByRole("button", {
      name: /finalize & clear photos/i,
    });
    expect(desktopBtn).not.toBeDisabled();
  });
});
