import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent,
} from "react";
import { UploadIcon, XIcon } from "@/components/Icons";
import {
  ANSWER_KEY_IMPORT_MAX_BYTES,
  decodeAnswerKeyBytes,
  generateAnswerKeyTemplate,
  parseAnswerKeyImport,
  type ParsedAnswerKeyEntry,
} from "@/domain/answerKeyImport";
import { EXAM_SETS, type DraftAnswerSlot } from "@/domain/examViewHelpers";
import { useModalKeyboardGuard } from "@/hooks/useModalKeyboardGuard";
import type { ExamSet } from "@/services/database.types";

export interface AnswerKeyImportModalProps {
  readonly open: boolean;
  readonly activeSet: ExamSet;
  readonly itemCount: number;
  readonly draftKeys: ReadonlyMap<ExamSet, readonly DraftAnswerSlot[]>;
  readonly isSessionPaused: boolean;
  readonly onClose: () => void;
  readonly onApplyImport: (
    targetSet: ExamSet,
    entries: readonly ParsedAnswerKeyEntry[],
  ) => void;
}

const EMPTY_SLOTS: readonly DraftAnswerSlot[] = [];

function countFilledSlots(
  slots: readonly DraftAnswerSlot[],
  itemCount: number,
): number {
  let count = 0;
  for (let i = 0; i < itemCount; i += 1) {
    const val = slots[i];
    if (val === "A" || val === "B" || val === "C" || val === "D") {
      count += 1;
    }
  }
  return count;
}

export function AnswerKeyImportModal({
  open,
  activeSet,
  itemCount,
  draftKeys,
  isSessionPaused,
  onClose,
  onApplyImport,
}: AnswerKeyImportModalProps) {
  const [targetSet, setTargetSet] = useState<ExamSet>(activeSet);
  const [rawText, setRawText] = useState("");
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isReadingFile, setIsReadingFile] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const destinationSelectRef = useRef<HTMLSelectElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileAttemptIdRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (open) {
      fileAttemptIdRef.current += 1;
      setTargetSet(activeSet);
      setRawText("");
      setSelectedFileName(null);
      setFileError(null);
      setIsReadingFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      destinationSelectRef.current?.focus();
    } else {
      fileAttemptIdRef.current += 1;
    }
  }, [open, activeSet]);

  // BUG-007: Gate both useModalKeyboardGuard and idle capture-phase keydown on !isSessionPaused
  useModalKeyboardGuard(open && isReadingFile && !isSessionPaused, dialogRef);

  useEffect(() => {
    if (
      !open ||
      isReadingFile ||
      isSessionPaused ||
      typeof window === "undefined"
    ) {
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
        event.stopImmediatePropagation();
      }
    };

    window.addEventListener("keydown", handleIdleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleIdleKeyDown, {
        capture: true,
      });
    };
  }, [open, isReadingFile, isSessionPaused, onClose]);

  const parsedResult = useMemo(() => {
    if (rawText.trim().length === 0) {
      return null;
    }
    return parseAnswerKeyImport(rawText, itemCount);
  }, [rawText, itemCount]);

  const targetSlots = draftKeys.get(targetSet) ?? EMPTY_SLOTS;
  const filledInTarget = useMemo(
    () => countFilledSlots(targetSlots, itemCount),
    [targetSlots, itemCount],
  );

  const overwriteCount = useMemo(() => {
    if (!parsedResult || !parsedResult.ok) {
      return 0;
    }
    let overlaps = 0;
    for (const entry of parsedResult.entries) {
      const existing = targetSlots[entry.itemNumber - 1];
      if (
        existing === "A" ||
        existing === "B" ||
        existing === "C" ||
        existing === "D"
      ) {
        overlaps += 1;
      }
    }
    return overlaps;
  }, [parsedResult, targetSlots]);

  const handleDownloadTemplate = useCallback(() => {
    const content = generateAnswerKeyTemplate(itemCount);
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `answer-key-template-${itemCount}-items.txt`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      // SEED-004: Always revoke scoped Object URL immediately after download trigger
      URL.revokeObjectURL(objectUrl);
    }
  }, [itemCount]);

  const handleFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const inputEl = event.target;
      const file = inputEl.files?.[0];
      if (!file) {
        return;
      }

      const attemptId = ++fileAttemptIdRef.current;
      setFileError(null);

      if (file.size === 0) {
        setSelectedFileName(null);
        setRawText("");
        setFileError(`File "${file.name}" is empty. Use the downloadable template format (e.g. "1. A").`);
        inputEl.value = "";
        return;
      }

      if (file.size > ANSWER_KEY_IMPORT_MAX_BYTES) {
        setSelectedFileName(null);
        setRawText("");
        setFileError(
          `File "${file.name}" is too large (${Math.ceil(file.size / 1024)} KB). Maximum supported size is 128 KB.`,
        );
        inputEl.value = "";
        return;
      }

      setIsReadingFile(true);
      try {
        const buffer = await file.arrayBuffer();
        if (!isMountedRef.current || attemptId !== fileAttemptIdRef.current) {
          return;
        }
        const decoded = decodeAnswerKeyBytes(buffer);
        setSelectedFileName(file.name);
        setRawText(decoded.text);
      } catch {
        if (!isMountedRef.current || attemptId !== fileAttemptIdRef.current) {
          return;
        }
        setSelectedFileName(null);
        setRawText("");
        setFileError(
          `Unable to read "${file.name}". Check that the file is a valid UTF-8 or plain text file.`,
        );
      } finally {
        inputEl.value = "";
        if (isMountedRef.current && attemptId === fileAttemptIdRef.current) {
          setIsReadingFile(false);
        }
      }
    },
    [],
  );

  const handleApply = useCallback(() => {
    if (
      !parsedResult ||
      !parsedResult.ok ||
      parsedResult.entries.length === 0 ||
      isReadingFile ||
      isSessionPaused ||
      fileError !== null
    ) {
      return;
    }
    onApplyImport(targetSet, parsedResult.entries);
  }, [
    fileError,
    isReadingFile,
    isSessionPaused,
    onApplyImport,
    parsedResult,
    targetSet,
  ]);

  if (!open) {
    return null;
  }

  const canApply =
    parsedResult !== null &&
    parsedResult.ok &&
    parsedResult.entries.length > 0 &&
    !isReadingFile &&
    !isSessionPaused &&
    fileError === null;

  const handleBackdropClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && !isReadingFile) {
      onClose();
    }
  };

  return (
    <div className="overlay-backdrop center" onClick={handleBackdropClick}>
      <div
        ref={dialogRef}
        className="modal-panel key-import-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="answer-key-import-title"
        tabIndex={-1}
      >
        <div className="key-import-modal__head">
          <div>
            <h2 id="answer-key-import-title" className="modal-panel__title">
              Import Answer Key
            </h2>
            <p className="modal-panel__desc">
              Use strict numbered format (e.g. <code>1. A</code>,{" "}
              <code>2. B</code>). Imports populate the draft grid only until you
              click Save Changes.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-white btn-sm"
            aria-label="Close import modal"
            disabled={isReadingFile}
            onClick={onClose}
          >
            <XIcon size={15} />
          </button>
        </div>

        {/* Destination selector + confirmation banner */}
        <div className="key-import-modal__dest-row">
          <div className="field key-import-modal__dest-field">
            <label htmlFor="key-import-destination-set">Destination Set</label>
            <select
              ref={destinationSelectRef}
              id="key-import-destination-set"
              className="input"
              value={targetSet}
              disabled={isReadingFile || isSessionPaused}
              onChange={(e) => setTargetSet(e.target.value as ExamSet)}
            >
              {EXAM_SETS.map((set) => (
                <option key={set} value={set}>
                  Set {set}
                </option>
              ))}
            </select>
          </div>

          <div className="key-import-modal__dest-banner" role="status">
            <strong>
              Destination: Set {targetSet} ({filledInTarget} / {itemCount}{" "}
              filled)
            </strong>
          </div>
        </div>

        {/* Template download & file upload toolbar */}
        <div className="key-import-modal__tools">
          <button
            type="button"
            className="btn btn-white btn-sm"
            disabled={isReadingFile}
            onClick={handleDownloadTemplate}
          >
            Download Template ({itemCount} items)
          </button>

          <label className="btn btn-white btn-sm key-import-modal__file-label">
            <UploadIcon size={14} />
            <span>
              {selectedFileName
                ? `Loaded: ${selectedFileName}`
                : "Upload .txt / .csv"}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.csv,text/plain,text/csv"
              className="key-import-modal__file-input"
              aria-label="Upload answer key file"
              disabled={isReadingFile || isSessionPaused}
              onChange={(e) => void handleFileChange(e)}
            />
          </label>
        </div>

        {/* Paste textarea */}
        <div className="field">
          <label htmlFor="key-import-textarea">Paste Answer Key</label>
          <textarea
            id="key-import-textarea"
            className="input key-import-modal__textarea"
            rows={7}
            placeholder={"1. A\n2. B\n3. C\n4. D"}
            value={rawText}
            disabled={isReadingFile || isSessionPaused}
            onChange={(e) => {
              setRawText(e.target.value);
              setFileError(null);
            }}
          />
        </div>

        {fileError && (
          <div className="alert-banner alert-danger" role="alert">
            <span>{fileError}</span>
          </div>
        )}

        {parsedResult && !parsedResult.ok && (
          <div className="alert-banner alert-danger" role="alert">
            <div className="key-import-modal__error-list">
              <strong>Fix these lines before importing:</strong>
              <ul>
                {parsedResult.errors.slice(0, 25).map((err, index) => (
                  <li key={`${err.code}-${err.lineNumber ?? index}`}>
                    {err.message}
                  </li>
                ))}
                {parsedResult.errors.length > 25 && (
                  <li key="overflow-errors">
                    …and {parsedResult.errors.length - 25} more error
                    {parsedResult.errors.length - 25 === 1 ? "" : "s"}.
                  </li>
                )}
              </ul>
            </div>
          </div>
        )}

        {parsedResult && parsedResult.ok && (
          <div className="key-import-modal__previews">
            <div className="alert-banner alert-olive" role="status">
              <span>
                Ready to import{" "}
                <strong>
                  {parsedResult.entries.length}{" "}
                  {parsedResult.entries.length === 1 ? "answer" : "answers"}
                </strong>{" "}
                into Set {targetSet}.
              </span>
            </div>

            {overwriteCount > 0 && (
              <div className="alert-banner alert-amber" role="status">
                <span>
                  Will overwrite {overwriteCount} existing{" "}
                  {overwriteCount === 1 ? "answer" : "answers"} in Set{" "}
                  {targetSet}. Untouched questions remain unchanged.
                </span>
              </div>
            )}

            {parsedResult.ignoredAboveItemCount.length > 0 && (
              <div className="alert-banner alert-amber" role="status">
                <span>
                  {parsedResult.ignoredAboveItemCount.length}{" "}
                  {parsedResult.ignoredAboveItemCount.length === 1
                    ? "answer"
                    : "answers"}{" "}
                  above Q{itemCount} will be ignored (item count stays{" "}
                  {itemCount}).
                </span>
              </div>
            )}
          </div>
        )}

        <div className="modal-panel__actions-row">
          <button
            type="button"
            className="btn btn-white"
            disabled={isReadingFile}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canApply}
            onClick={handleApply}
          >
            Import into Set {targetSet}
          </button>
        </div>
      </div>
    </div>
  );
}
