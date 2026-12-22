import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent,
} from "react";
import { AlertTriangleIcon, UploadIcon, XIcon } from "@/components/Icons";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import {
  ROSTER_CSV_MAX_BYTES,
  ROSTER_CSV_PREVIEW_LIMIT,
  computeRosterDryRunDiff,
  parseRosterCsvBytes,
  suggestRosterColumnMapping,
  type ParsedCsvBytesResult,
  type RosterColumnMapping,
  type RosterDryRunDiff,
} from "@/domain/rosterCsv";
import { useModalKeyboardGuard } from "@/hooks/useModalKeyboardGuard";
import type { StudentRow } from "@/services/database.types";
import type {
  StudentImportBatchResult,
  StudentsService,
} from "@/services/studentsService";

export interface CsvImportModalProps {
  readonly open: boolean;
  readonly existingRoster: readonly StudentRow[];
  readonly studentsService: StudentsService;
  readonly isSessionPaused: boolean;
  readonly onClose: () => void;
  readonly onImportSuccess: (result: StudentImportBatchResult) => void;
  readonly onPartialCommit: (result: StudentImportBatchResult) => void;
  readonly onAuthRequired: (rawError: unknown) => void;
}

const EMPTY_MAPPING: RosterColumnMapping = Object.freeze({
  name: "",
  section: "",
  qr_value: "",
});

const EMPTY_HEADERS: readonly string[] = [];

export function CsvImportModal({
  open,
  existingRoster,
  studentsService,
  isSessionPaused,
  onClose,
  onImportSuccess,
  onPartialCommit,
  onAuthRequired,
}: CsvImportModalProps) {
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [parsedCsv, setParsedCsv] = useState<ParsedCsvBytesResult | null>(null);
  const [mapping, setMapping] = useState<RosterColumnMapping>(EMPTY_MAPPING);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [batchResult, setBatchResult] =
    useState<StudentImportBatchResult | null>(null);
  const [showPausedBanner, setShowPausedBanner] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileAttemptIdRef = useRef(0);
  const submitAttemptIdRef = useRef(0);
  const submitInFlightRef = useRef(false);
  const isMountedRef = useRef(true);

  const resetModalState = useCallback(() => {
    fileAttemptIdRef.current += 1;
    submitAttemptIdRef.current += 1;
    submitInFlightRef.current = false;
    setSelectedFileName(null);
    setFileError(null);
    setParsedCsv(null);
    setMapping(EMPTY_MAPPING);
    setIsSubmitting(false);
    setBatchResult(null);
    setShowPausedBanner(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      submitInFlightRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (open) {
      resetModalState();
      fileInputRef.current?.focus();
    } else {
      fileAttemptIdRef.current += 1;
      submitAttemptIdRef.current += 1;
      submitInFlightRef.current = false;
    }
  }, [open, resetModalState]);

  // AM-1: Use useModalKeyboardGuard ONLY while submitting (it unconditionally suppresses Escape).
  useModalKeyboardGuard(open && isSubmitting && !isSessionPaused, dialogRef);

  // AM-1: While idle, capture-phase Escape closes modal and suppresses outside shortcuts.
  useEffect(() => {
    if (!open || isSubmitting || isSessionPaused || typeof window === "undefined") {
      return;
    }

    const handleIdleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }

      const targetNode = event.target;
      const isInsideDialog =
        dialogRef.current !== null &&
        targetNode instanceof Node &&
        dialogRef.current.contains(targetNode);

      if (!isInsideDialog) {
        event.stopImmediatePropagation();
        if (event.ctrlKey || event.metaKey || event.altKey) {
          event.preventDefault();
        }
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        const lowerKey = event.key.toLowerCase();
        const isEditingShortcut =
          lowerKey === "a" ||
          lowerKey === "c" ||
          lowerKey === "v" ||
          lowerKey === "x" ||
          lowerKey === "z";
        if (!isEditingShortcut) {
          event.stopImmediatePropagation();
        }
      }
    };

    window.addEventListener("keydown", handleIdleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleIdleKeyDown, {
        capture: true,
      });
    };
  }, [open, isSubmitting, isSessionPaused, onClose]);

  const diff = useMemo<RosterDryRunDiff | null>(() => {
    if (!parsedCsv || parsedCsv.errors.length > 0) {
      return null;
    }
    return computeRosterDryRunDiff(parsedCsv, mapping, existingRoster);
  }, [parsedCsv, mapping, existingRoster]);

  const nonEmptyHeaders = useMemo<readonly string[]>(() => {
    if (!parsedCsv) {
      return EMPTY_HEADERS;
    }
    return parsedCsv.headers.filter((header) => header.trim().length > 0);
  }, [parsedCsv]);

  const headerAssignmentMap = useMemo<ReadonlyMap<string, string[]>>(() => {
    const assignments = new Map<string, string[]>();
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ["Name", mapping.name],
      ["Section", mapping.section],
      ["QR Value", mapping.qr_value],
    ];
    for (const [label, mappedHeader] of pairs) {
      if (mappedHeader.length === 0) {
        continue;
      }
      const existing = assignments.get(mappedHeader);
      if (existing) {
        existing.push(label);
      } else {
        assignments.set(mappedHeader, [label]);
      }
    }
    return assignments;
  }, [mapping]);

  if (!open) {
    return null;
  }

  const isMappingComplete =
    mapping.name.trim().length > 0 &&
    mapping.section.trim().length > 0 &&
    mapping.qr_value.trim().length > 0;

  const hasActionableChanges =
    diff !== null && (diff.toInsert.length > 0 || diff.toUpdate.length > 0);

  const isConfirmDisabled =
    !parsedCsv ||
    parsedCsv.errors.length > 0 ||
    !isMappingComplete ||
    diff === null ||
    diff.errors.length > 0 ||
    !hasActionableChanges ||
    isSubmitting ||
    isSessionPaused;

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    const attemptId = ++fileAttemptIdRef.current;

    // Clear all prior parse/mapping/diff/encoding/submit state on new selection (AC-11, AC-14, AC-15)
    setFileError(null);
    setParsedCsv(null);
    setMapping(EMPTY_MAPPING);
    setBatchResult(null);
    setShowPausedBanner(false);

    if (!file) {
      setSelectedFileName(null);
      return;
    }

    setSelectedFileName(file.name);

    // AC-11: Pre-parse byte-size cap BEFORE file.arrayBuffer() / parseRosterCsvBytes()
    if (file.size > ROSTER_CSV_MAX_BYTES) {
      setFileError(
        "File exceeds the 2 MB limit. Please upload a smaller CSV file.",
      );
      return;
    }

    if (file.size === 0) {
      setFileError(
        "The selected CSV file is empty (0 bytes). Please choose a non-empty CSV file.",
      );
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      if (!isMountedRef.current || fileAttemptIdRef.current !== attemptId) {
        return;
      }

      const parsed = parseRosterCsvBytes(buffer);
      if (!isMountedRef.current || fileAttemptIdRef.current !== attemptId) {
        return;
      }

      if (parsed.errors.length > 0) {
        setParsedCsv(null);
        setFileError(
          parsed.errors[0]?.message ??
            "Could not parse the selected CSV file. Please check its formatting.",
        );
        return;
      }

      const suggested = suggestRosterColumnMapping(parsed.headers);
      setParsedCsv(parsed);
      setMapping({
        name: suggested.name ?? "",
        section: suggested.section ?? "",
        qr_value: suggested.qr_value ?? "",
      });
    } catch {
      if (!isMountedRef.current || fileAttemptIdRef.current !== attemptId) {
        return;
      }
      setParsedCsv(null);
      setFileError(
        "Could not read the selected CSV file. Please verify the file is accessible and try again.",
      );
    }
  };

  const handleMappingChange = (
    field: keyof RosterColumnMapping,
    value: string,
  ) => {
    setBatchResult(null);
    setShowPausedBanner(false);
    setMapping((prev) => ({ ...prev, [field]: value }));
  };

  const executeImport = async () => {
    if (submitInFlightRef.current || isConfirmDisabled || diff === null) {
      return;
    }

    submitInFlightRef.current = true;
    const attemptId = ++submitAttemptIdRef.current;
    setIsSubmitting(true);
    setBatchResult(null);

    try {
      const result = await studentsService.applyRosterDiff(diff);
      if (!isMountedRef.current || submitAttemptIdRef.current !== attemptId) {
        return;
      }

      submitInFlightRef.current = false;
      setIsSubmitting(false);

      if (result.status === "success") {
        setShowPausedBanner(false);
        onImportSuccess(result);
        return;
      }

      setBatchResult(result);

      if (result.inserted.length > 0 || result.updated.length > 0) {
        onPartialCommit(result);
      }

      if (result.abortedReason === "AUTH_REQUIRED" && result.error) {
        setShowPausedBanner(false);
        onAuthRequired(result.error.rawError);
        return;
      }

      if (result.abortedReason === "PAUSED_OR_UNREACHABLE") {
        setShowPausedBanner(true);
      } else {
        setShowPausedBanner(false);
      }
    } catch {
      if (!isMountedRef.current || submitAttemptIdRef.current !== attemptId) {
        return;
      }
      submitInFlightRef.current = false;
      setIsSubmitting(false);
      setBatchResult({
        status: "failed",
        inserted: [],
        updated: [],
        failed: [],
        notAttemptedCount: diff.toInsert.length + diff.toUpdate.length,
        abortedReason: null,
        error: {
          code: "UNKNOWN_DB_ERROR",
          sqlState: null,
          httpStatus: null,
          userMessage: "An unexpected database error occurred. Please try again.",
          retryable: true,
          constraint: null,
          rawError: null,
        },
      });
    } finally {
      if (submitAttemptIdRef.current === attemptId) {
        submitInFlightRef.current = false;
      }
    }
  };

  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && !isSubmitting) {
      onClose();
    }
  };

  const showWindows1252Notice =
    parsedCsv !== null && parsedCsv.encoding === "windows-1252";

  return (
    <div
      className="overlay-backdrop center"
      onClick={handleBackdropClick}
    >
      <div
        ref={dialogRef}
        className="modal-panel csv-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="csv-import-modal-title"
      >
        <div className="csv-modal__header">
          <div>
            <h2 id="csv-import-modal-title" className="modal-panel__title">
              Import Student Roster CSV
            </h2>
            <p className="modal-panel__desc">
              Upload a CSV file to add new students or update existing sections
              by QR value. Existing students absent from the file are never
              deleted.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon-circle"
            aria-label="Close import modal"
            disabled={isSubmitting}
            onClick={onClose}
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="csv-modal__file-row">
          <label htmlFor="roster-csv-file" className="csv-modal__file-label">
            Choose CSV file
          </label>
          <input
            ref={fileInputRef}
            id="roster-csv-file"
            type="file"
            accept=".csv,text/csv"
            className="input"
            disabled={isSubmitting}
            onChange={(event) => {
              void handleFileChange(event);
            }}
          />
          <span className="csv-modal__file-hint">
            CSV files up to 2 MB · Preview shows up to{" "}
            {ROSTER_CSV_PREVIEW_LIMIT} rows
            {selectedFileName ? ` · Selected: ${selectedFileName}` : ""}
          </span>
        </div>

        {showPausedBanner && (
          <PausedDbBanner
            isRetrying={isSubmitting}
            onRetry={() => {
              void executeImport();
            }}
          />
        )}

        {fileError !== null && (
          <div className="alert-banner alert-danger" role="alert">
            <span>{fileError}</span>
          </div>
        )}

        {showWindows1252Notice && (
          <div className="alert-banner alert-amber" role="status">
            <div className="paused-banner__lead">
              <AlertTriangleIcon size={17} className="paused-banner__icon" />
              <span>
                Decoded with Windows-1252 fallback. Please verify accented names
                (such as Ñ / Peña) in the preview below before confirming
                import.
              </span>
            </div>
          </div>
        )}

        {parsedCsv !== null && (
          <>
            <div>
              <h3 className="csv-modal__section-title">Column Mapping</h3>
              <div className="csv-modal__mapping-grid">
                <div className="field">
                  <label htmlFor="csv-map-name">Name column</label>
                  <select
                    id="csv-map-name"
                    className="select"
                    value={mapping.name}
                    disabled={isSubmitting}
                    onChange={(event) =>
                      handleMappingChange("name", event.target.value)
                    }
                  >
                    <option value="">-- Select column --</option>
                    {nonEmptyHeaders.map((header) => (
                      <option key={header} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="csv-map-section">Section column</label>
                  <select
                    id="csv-map-section"
                    className="select"
                    value={mapping.section}
                    disabled={isSubmitting}
                    onChange={(event) =>
                      handleMappingChange("section", event.target.value)
                    }
                  >
                    <option value="">-- Select column --</option>
                    {nonEmptyHeaders.map((header) => (
                      <option key={header} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="csv-map-qr">QR Value column</label>
                  <select
                    id="csv-map-qr"
                    className="select"
                    value={mapping.qr_value}
                    disabled={isSubmitting}
                    onChange={(event) =>
                      handleMappingChange("qr_value", event.target.value)
                    }
                  >
                    <option value="">-- Select column --</option>
                    {nonEmptyHeaders.map((header) => (
                      <option key={header} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {diff !== null && (
              <div>
                <h3 className="csv-modal__section-title">Dry-Run Summary</h3>
                <div className="csv-modal__summary-pills">
                  <span className="pill pill-olive">{diff.newCount} new</span>
                  <span className="pill pill-sand">
                    {diff.updatedCount} updated
                  </span>
                  <span className="pill pill-slate">
                    {diff.skipped} skipped
                  </span>
                  <span
                    className={
                      diff.errors.length > 0
                        ? "pill pill-danger"
                        : "pill pill-slate"
                    }
                  >
                    {diff.errors.length}{" "}
                    {diff.errors.length === 1 ? "error" : "errors"}
                  </span>
                </div>
              </div>
            )}

            {diff !== null && diff.errors.length > 0 && (
              <div className="alert-banner alert-danger" role="alert">
                <div>
                  <strong>
                    Fix {diff.errors.length}{" "}
                    {diff.errors.length === 1 ? "error" : "errors"} before
                    importing:
                  </strong>
                  <ul className="csv-modal__error-list">
                    {diff.errors.map((err, index) => (
                      <li
                        key={`${err.code}-${err.lineNumber ?? "h"}-${err.field ?? index}-${index}`}
                      >
                        {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <div>
              <h3 className="csv-modal__section-title">
                Preview (first {parsedCsv.previewRows.length} of{" "}
                {parsedCsv.rows.length} rows)
              </h3>
              <div className="roster-table-wrap">
                <table className="roster-table" aria-label="CSV preview">
                  <thead>
                    <tr>
                      {parsedCsv.headers.map((header, colIdx) => {
                        const assigned = headerAssignmentMap.get(header);
                        return (
                          <th key={`${header}-${colIdx}`} scope="col">
                            {header || `Column ${colIdx + 1}`}
                            {assigned && assigned.length > 0
                              ? ` (${assigned.join(", ")})`
                              : ""}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {parsedCsv.previewRows.length === 0 ? (
                      <tr>
                        <td colSpan={Math.max(1, parsedCsv.headers.length)}>
                          No data rows found in this CSV file.
                        </td>
                      </tr>
                    ) : (
                      parsedCsv.previewRows.map((row) => (
                        <tr key={row.lineNumber}>
                          {parsedCsv.headers.map((_, colIdx) => (
                            <td key={`${row.lineNumber}-${colIdx}`}>
                              {row.cells[colIdx] ?? ""}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {batchResult !== null && batchResult.status !== "success" && (
          <div className="alert-banner alert-danger" role="alert">
            <div>
              <strong>
                {batchResult.status === "partial_failure"
                  ? `Partial import: ${batchResult.inserted.length} inserted, ${batchResult.updated.length} updated, ${batchResult.failed.length} failed`
                  : batchResult.status === "blocked"
                    ? "Import blocked"
                    : `Import failed: ${batchResult.failed.length} failed`}
                {batchResult.notAttemptedCount > 0
                  ? `, ${batchResult.notAttemptedCount} not attempted`
                  : ""}
                .
              </strong>
              {batchResult.error && batchResult.failed.length === 0 && (
                <p className="csv-modal__batch-error-msg">
                  {batchResult.error.userMessage}
                </p>
              )}
              {batchResult.failed.length > 0 && (
                <ul className="csv-modal__error-list">
                  {batchResult.failed.map((item, idx) => (
                    <li key={`${item.operation}-${item.lineNumber}-${idx}`}>
                      Line {item.lineNumber} ({item.qrValue}):{" "}
                      {item.error.userMessage}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        <div className="csv-modal__footer">
          <button
            type="button"
            className="btn btn-white"
            disabled={isSubmitting}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isConfirmDisabled}
            aria-busy={isSubmitting}
            onClick={() => {
              void executeImport();
            }}
          >
            <UploadIcon size={15} />
            {isSubmitting ? "Importing..." : "Confirm Import"}
          </button>
        </div>
      </div>
    </div>
  );
}
