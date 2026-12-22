import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeftIcon } from "@/components/Icons";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import { validateExamDomainFields } from "@/domain/scoring";
import { useAuth } from "@/hooks/useAuth";
import type { DeviceMode } from "@/lib/deviceMode";
import { navigateTo } from "@/lib/router";
import { MAX_ITEM_COUNT, MIN_ITEM_COUNT } from "@/services/database.types";
import type { ExamsService } from "@/services/examsService";
import "@/components/ExamsScreens.css";

export interface ExamCreateScreenProps {
  readonly mode: DeviceMode;
  readonly examsService: ExamsService;
}

const EMPTY_FIELD_ERRORS: ReadonlyMap<string, string> = new Map();

export function ExamCreateScreen({
  mode,
  examsService,
}: ExamCreateScreenProps) {
  const isDesktop = mode === "desktop";
  const { isSessionPaused, reportAuthError } = useAuth();

  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [itemCountRaw, setItemCountRaw] = useState("60");
  const [fieldErrors, setFieldErrors] =
    useState<ReadonlyMap<string, string>>(EMPTY_FIELD_ERRORS);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isPausedDb, setIsPausedDb] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const attemptIdRef = useRef(0);
  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      inFlightRef.current = false;
    };
  }, []);

  if (!isDesktop) {
    return (
      <section className="glass-card exams-card exam-form-card">
        <h2 className="exams-card__title">Create New Exam</h2>
        <div className="alert-banner alert-amber" role="status">
          <span>
            Creating exams is available on desktop browsers. Switch to a desktop
            browser to create exams and edit answer keys.
          </span>
        </div>
        <div>
          <button
            type="button"
            className="btn btn-white btn-sm"
            onClick={() => navigateTo("/exams")}
          >
            <ArrowLeftIcon size={15} />
            Back to Exams
          </button>
        </div>
      </section>
    );
  }

  const submitCreateExam = async () => {
    if (inFlightRef.current || isSessionPaused) {
      return;
    }

    const errors = new Map<string, string>();
    const parsedCount = Number(itemCountRaw);

    if (title.trim().length === 0) {
      errors.set("title", "Exam title is required.");
    }
    if (subject.trim().length === 0) {
      errors.set("subject", "Subject is required.");
    }
    if (
      !Number.isInteger(parsedCount) ||
      parsedCount < MIN_ITEM_COUNT ||
      parsedCount > MAX_ITEM_COUNT
    ) {
      errors.set(
        "item_count",
        `Item count must be a whole number between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
      );
    }

    const domainCheck = validateExamDomainFields({
      title,
      subject,
      layout: "zg60",
      item_count: parsedCount,
    });

    if (errors.size > 0 || !domainCheck.ok) {
      if (errors.size === 0 && !domainCheck.ok) {
        setSubmitError(domainCheck.error.message);
      } else {
        setSubmitError(null);
      }
      setFieldErrors(errors);
      return;
    }

    setFieldErrors(EMPTY_FIELD_ERRORS);
    setSubmitError(null);
    setIsSubmitting(true);
    inFlightRef.current = true;
    const attemptId = ++attemptIdRef.current;

    const result = await examsService.createExam({
      title: domainCheck.data.title,
      subject: domainCheck.data.subject,
      layout: "zg60",
      item_count: domainCheck.data.item_count,
    });

    if (!isMountedRef.current || attemptId !== attemptIdRef.current) {
      return;
    }

    inFlightRef.current = false;
    setIsSubmitting(false);

    if (!result.ok) {
      if (result.error.code === "AUTH_REQUIRED") {
        setIsPausedDb(false);
        reportAuthError(result.error.rawError);
        return;
      }
      if (result.error.code === "PAUSED_OR_UNREACHABLE") {
        setIsPausedDb(true);
        return;
      }
      setIsPausedDb(false);
      setSubmitError(result.error.userMessage);
      return;
    }

    setIsPausedDb(false);
    navigateTo(`/exams/${result.data.id}/keys`);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitCreateExam();
  };

  return (
    <div className="exams-stack">
      <div>
        <button
          type="button"
          className="btn btn-white btn-sm"
          onClick={() => navigateTo("/exams")}
        >
          <ArrowLeftIcon size={15} />
          Back to Exams
        </button>
      </div>

      <section className="glass-card exams-card exam-form-card">
        <div>
          <h2 className="exams-card__title">Create New Exam</h2>
          <p className="exams-card__sub">
            Set up exam metadata and item count (1–60), then author Sets A–D
            answer keys.
          </p>
        </div>

        {isPausedDb && (
          <PausedDbBanner
            isRetrying={isSubmitting}
            onRetry={() => {
              void submitCreateExam();
            }}
          />
        )}

        {submitError && (
          <div className="alert-banner alert-danger" role="alert">
            <span>{submitError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label htmlFor="exam-create-title">Exam Title</label>
            <input
              id="exam-create-title"
              type="text"
              className="input"
              placeholder="e.g., Midterm Examination"
              value={title}
              disabled={isSubmitting || isSessionPaused}
              onChange={(e) => setTitle(e.target.value)}
            />
            {fieldErrors.get("title") && (
              <p className="field-error" role="alert">
                {fieldErrors.get("title")}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="exam-create-subject">Subject</label>
            <input
              id="exam-create-subject"
              type="text"
              className="input"
              placeholder="e.g., Mathematics 10"
              value={subject}
              disabled={isSubmitting || isSessionPaused}
              onChange={(e) => setSubject(e.target.value)}
            />
            {fieldErrors.get("subject") && (
              <p className="field-error" role="alert">
                {fieldErrors.get("subject")}
              </p>
            )}
          </div>

          <div className="exam-form-grid">
            <div className="field">
              <label htmlFor="exam-create-item-count">Item Count (1–60)</label>
              <input
                id="exam-create-item-count"
                type="number"
                min={MIN_ITEM_COUNT}
                max={MAX_ITEM_COUNT}
                step={1}
                className="input"
                value={itemCountRaw}
                disabled={isSubmitting || isSessionPaused}
                onChange={(e) => setItemCountRaw(e.target.value)}
              />
              {fieldErrors.get("item_count") && (
                <p className="field-error" role="alert">
                  {fieldErrors.get("item_count")}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="exam-create-layout">Sheet Layout</label>
              <input
                id="exam-create-layout"
                type="text"
                className="input"
                value="zg60"
                readOnly
                aria-readonly="true"
              />
            </div>
          </div>

          <div className="exam-form-actions">
            <button
              type="button"
              className="btn btn-white"
              disabled={isSubmitting}
              onClick={() => navigateTo("/exams")}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmitting || isSessionPaused}
            >
              {isSubmitting ? "Creating…" : "Create Exam & Configure Keys"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
