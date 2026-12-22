import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { CsvImportModal } from "@/components/CsvImportModal";
import { PlusIcon, SearchIcon, UploadIcon } from "@/components/Icons";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import {
  ALL_SECTIONS_VALUE,
  EMPTY_STUDENTS,
  extractSortedSections,
  filterStudents,
  formatStudentCountSummary,
  mergeStudentsIntoRoster,
  sortStudents,
} from "@/domain/rosterHelpers";
import { useAuth } from "@/hooks/useAuth";
import type { DeviceMode } from "@/lib/deviceMode";
import type { StudentRow } from "@/services/database.types";
import {
  validateStudentInput,
  type ValidationIssue,
} from "@/services/schemaValidators";
import type {
  StudentImportBatchResult,
  StudentsService,
} from "@/services/studentsService";
import "@/components/StudentsScreen.css";

export interface StudentsScreenProps {
  readonly mode: DeviceMode;
  readonly studentsService: StudentsService;
  readonly modalContainer?: HTMLElement | null;
  readonly onImportModalOpenChange?: (open: boolean) => void;
}

type RosterLoadStatus = "loading" | "ready" | "paused_db" | "error";

const EMPTY_FIELD_ERRORS: ReadonlyMap<string, string> = new Map();

interface RosterTableProps {
  readonly students: readonly StudentRow[];
}

function RosterTable({ students }: RosterTableProps) {
  return (
    <div className="roster-table-wrap">
      <table className="roster-table" aria-label="Student roster">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Section</th>
            <th scope="col">QR Value</th>
          </tr>
        </thead>
        <tbody>
          {students.map((student) => (
            <tr key={student.id}>
              <td>{student.name}</td>
              <td>
                <span className="pill pill-sand">{student.section}</span>
              </td>
              <td>
                <code className="roster-qr-code">{student.qr_value}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function buildFieldErrorMap(
  issues: readonly ValidationIssue[],
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const issue of issues) {
    if (!map.has(issue.field)) {
      map.set(issue.field, issue.message);
    }
  }
  return map;
}

export function StudentsScreen({
  mode,
  studentsService,
  modalContainer,
  onImportModalOpenChange,
}: StudentsScreenProps) {
  const isDesktop = mode === "desktop";
  const { isSessionPaused, reportAuthError } = useAuth();

  const [students, setStudents] =
    useState<readonly StudentRow[]>(EMPTY_STUDENTS);
  const [loadStatus, setLoadStatus] = useState<RosterLoadStatus>("loading");
  const [isRetryingLoad, setIsRetryingLoad] = useState(false);
  const [loadErrorMessage, setLoadErrorMessage] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSection, setSelectedSection] =
    useState<string>(ALL_SECTIONS_VALUE);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  const [isAddFormOpen, setIsAddFormOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addSection, setAddSection] = useState("");
  const [addQrValue, setAddQrValue] = useState("");
  const [addFieldErrors, setAddFieldErrors] =
    useState<ReadonlyMap<string, string>>(EMPTY_FIELD_ERRORS);
  const [addErrorMessage, setAddErrorMessage] = useState<string | null>(null);
  const [isAddPausedDb, setIsAddPausedDb] = useState(false);
  const [isAdding, setIsAdding] = useState(false);

  const loadAttemptIdRef = useRef(0);
  const addAttemptIdRef = useRef(0);
  const addInFlightRef = useRef(false);
  const wasImportModalOpenRef = useRef(false);
  const isMountedRef = useRef(true);
  const importTriggerRef = useRef<HTMLButtonElement | null>(null);
  const addTriggerRef = useRef<HTMLButtonElement | null>(null);
  const addNameInputRef = useRef<HTMLInputElement | null>(null);

  const loadRoster = useCallback(
    async (options?: { readonly isRetry?: boolean; readonly silent?: boolean }) => {
      const attemptId = ++loadAttemptIdRef.current;

      if (options?.isRetry) {
        setIsRetryingLoad(true);
      } else if (!options?.silent) {
        setLoadStatus("loading");
        setLoadErrorMessage(null);
      }

      const result = await studentsService.listStudents();
      if (!isMountedRef.current || loadAttemptIdRef.current !== attemptId) {
        return;
      }

      setIsRetryingLoad(false);

      if (result.ok) {
        setStudents(sortStudents(result.data));
        setLoadStatus("ready");
        setLoadErrorMessage(null);
        return;
      }

      if (result.error.code === "AUTH_REQUIRED") {
        reportAuthError(result.error.rawError);
        if (!options?.silent) {
          setLoadErrorMessage(result.error.userMessage);
          setLoadStatus("error");
        }
        return;
      }

      if (result.error.code === "PAUSED_OR_UNREACHABLE") {
        setLoadStatus("paused_db");
        setLoadErrorMessage(result.error.userMessage);
        return;
      }

      setLoadStatus("error");
      setLoadErrorMessage(result.error.userMessage);
    },
    [reportAuthError, studentsService],
  );

  useEffect(() => {
    isMountedRef.current = true;
    void loadRoster();
    return () => {
      isMountedRef.current = false;
      loadAttemptIdRef.current += 1;
      addAttemptIdRef.current += 1;
      addInFlightRef.current = false;
    };
  }, [loadRoster]);

  useEffect(() => {
    onImportModalOpenChange?.(isImportModalOpen);
    return () => {
      onImportModalOpenChange?.(false);
    };
  }, [isImportModalOpen, onImportModalOpenChange]);

  useEffect(() => {
    if (wasImportModalOpenRef.current && !isImportModalOpen) {
      importTriggerRef.current?.focus();
    }
    wasImportModalOpenRef.current = isImportModalOpen;
  }, [isImportModalOpen]);

  useEffect(() => {
    if (!isDesktop && isImportModalOpen) {
      setIsImportModalOpen(false);
      onImportModalOpenChange?.(false);
    }
    if (!isDesktop && isAddFormOpen) {
      setIsAddFormOpen(false);
    }
  }, [isDesktop, isImportModalOpen, isAddFormOpen, onImportModalOpenChange]);

  const sections = useMemo(() => extractSortedSections(students), [students]);

  const effectiveSection = useMemo(() => {
    if (
      selectedSection !== ALL_SECTIONS_VALUE &&
      !sections.includes(selectedSection)
    ) {
      return ALL_SECTIONS_VALUE;
    }
    return selectedSection;
  }, [sections, selectedSection]);

  useEffect(() => {
    if (effectiveSection !== selectedSection) {
      setSelectedSection(effectiveSection);
    }
  }, [effectiveSection, selectedSection]);

  const filteredStudents = useMemo(
    () => filterStudents(students, searchQuery, effectiveSection),
    [students, searchQuery, effectiveSection],
  );

  const isFiltered =
    searchQuery.trim().length > 0 || effectiveSection !== ALL_SECTIONS_VALUE;

  const countSummary = useMemo(
    () =>
      formatStudentCountSummary(
        filteredStudents.length,
        students.length,
        isFiltered,
      ),
    [filteredStudents.length, students.length, isFiltered],
  );

  const canMutate = isDesktop && loadStatus === "ready" && !isSessionPaused;

  const handleCloseImportModal = useCallback(() => {
    setIsImportModalOpen(false);
    onImportModalOpenChange?.(false);
  }, [onImportModalOpenChange]);

  const handleImportSuccess = useCallback(
    (result: StudentImportBatchResult) => {
      setIsImportModalOpen(false);
      onImportModalOpenChange?.(false);

      const merged = [...result.updated, ...result.inserted];
      if (merged.length > 0) {
        setStudents((prev) => mergeStudentsIntoRoster(prev, merged));
      }

      setStatusNotice(
        `Import complete: ${result.inserted.length} inserted, ${result.updated.length} updated.`,
      );
      void loadRoster({ silent: true });
    },
    [loadRoster, onImportModalOpenChange],
  );

  const handlePartialCommit = useCallback(
    (result: StudentImportBatchResult) => {
      const merged = [...result.updated, ...result.inserted];
      if (merged.length > 0) {
        setStudents((prev) => mergeStudentsIntoRoster(prev, merged));
      }
      if (result.abortedReason === null) {
        void loadRoster({ silent: true });
      }
    },
    [loadRoster],
  );

  const handleOpenAddForm = () => {
    if (!canMutate) {
      return;
    }
    setIsAddFormOpen(true);
    setAddFieldErrors(EMPTY_FIELD_ERRORS);
    setAddErrorMessage(null);
    setIsAddPausedDb(false);
    queueMicrotask(() => {
      addNameInputRef.current?.focus();
    });
  };

  const handleCancelAddForm = () => {
    addAttemptIdRef.current += 1;
    addInFlightRef.current = false;
    setIsAdding(false);
    setIsAddFormOpen(false);
    setAddName("");
    setAddSection("");
    setAddQrValue("");
    setAddFieldErrors(EMPTY_FIELD_ERRORS);
    setAddErrorMessage(null);
    setIsAddPausedDb(false);
    addTriggerRef.current?.focus();
  };

  const submitAddStudent = async () => {
    if (addInFlightRef.current || isAdding || isSessionPaused) {
      return;
    }

    const validation = validateStudentInput({
      name: addName,
      section: addSection,
      qr_value: addQrValue,
    });

    if (!validation.ok) {
      setAddFieldErrors(buildFieldErrorMap(validation.issues));
      setAddErrorMessage(null);
      setIsAddPausedDb(false);
      return;
    }

    addInFlightRef.current = true;
    const attemptId = ++addAttemptIdRef.current;
    setIsAdding(true);
    setAddFieldErrors(EMPTY_FIELD_ERRORS);
    setAddErrorMessage(null);

    try {
      const result = await studentsService.createStudent(validation.value);
      if (!isMountedRef.current || addAttemptIdRef.current !== attemptId) {
        return;
      }

      if (result.ok) {
        setStudents((prev) => mergeStudentsIntoRoster(prev, [result.data]));
        setAddName("");
        setAddSection("");
        setAddQrValue("");
        setAddFieldErrors(EMPTY_FIELD_ERRORS);
        setAddErrorMessage(null);
        setIsAddPausedDb(false);
        setIsAddFormOpen(false);
        setStatusNotice(`Added ${result.data.name} (${result.data.section}).`);
        addTriggerRef.current?.focus();
        return;
      }

      if (result.error.code === "AUTH_REQUIRED") {
        setIsAddPausedDb(false);
        reportAuthError(result.error.rawError);
        return;
      }

      if (result.error.code === "PAUSED_OR_UNREACHABLE") {
        setIsAddPausedDb(true);
        setAddErrorMessage(null);
        return;
      }

      setIsAddPausedDb(false);
      if (result.error.issues && result.error.issues.length > 0) {
        setAddFieldErrors(buildFieldErrorMap(result.error.issues));
      }
      setAddErrorMessage(result.error.userMessage);
    } catch {
      if (!isMountedRef.current || addAttemptIdRef.current !== attemptId) {
        return;
      }
      setIsAddPausedDb(false);
      setAddErrorMessage(
        "An unexpected database error occurred. Please try again.",
      );
    } finally {
      if (addAttemptIdRef.current === attemptId) {
        addInFlightRef.current = false;
        if (isMountedRef.current) {
          setIsAdding(false);
        }
      }
    }
  };

  const handleAddFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitAddStudent();
  };

  const handleClearFilters = () => {
    setSearchQuery("");
    setSelectedSection(ALL_SECTIONS_VALUE);
  };

  const portalTarget =
    modalContainer ?? (typeof document !== "undefined" ? document.body : null);

  const importModalNode =
    isDesktop && portalTarget
      ? createPortal(
          <CsvImportModal
            open={isImportModalOpen}
            existingRoster={students}
            studentsService={studentsService}
            isSessionPaused={isSessionPaused}
            onClose={handleCloseImportModal}
            onImportSuccess={handleImportSuccess}
            onPartialCommit={handlePartialCommit}
            onAuthRequired={reportAuthError}
          />,
          portalTarget,
        )
      : null;

  return (
    <>
      <section className="roster-screen" aria-label="Student Roster">
        <div className="glass-card roster-card">
          <div className="roster-header">
            <div className="roster-header__lead">
              <div className="roster-header__title-row">
                <h2 className="roster-header__title">Student Roster</h2>
                {loadStatus === "ready" && (
                  <span className="pill pill-olive">{countSummary}</span>
                )}
              </div>
              <p className="roster-header__sub">
                Global student directory ordered by section and name.
                {!isDesktop && " Read-only view on mobile devices."}
              </p>
            </div>

            {isDesktop && (
              <div className="roster-header__actions">
                <button
                  ref={importTriggerRef}
                  type="button"
                  className="btn btn-white"
                  disabled={!canMutate}
                  onClick={() => {
                    setStatusNotice(null);
                    setIsImportModalOpen(true);
                  }}
                >
                  <UploadIcon size={15} />
                  Import CSV
                </button>
                <button
                  ref={addTriggerRef}
                  type="button"
                  className="btn btn-primary"
                  disabled={!canMutate}
                  onClick={handleOpenAddForm}
                >
                  <PlusIcon size={15} />
                  + Add Student
                </button>
              </div>
            )}
          </div>

          {statusNotice !== null && (
            <div className="alert-banner alert-olive" role="status">
              <span>{statusNotice}</span>
              <button
                type="button"
                className="btn btn-white btn-sm"
                onClick={() => setStatusNotice(null)}
              >
                Dismiss
              </button>
            </div>
          )}

          {loadStatus === "paused_db" && (
            <PausedDbBanner
              isRetrying={isRetryingLoad}
              onRetry={() => {
                void loadRoster({ isRetry: true });
              }}
            />
          )}

          {loadStatus === "error" && loadErrorMessage !== null && (
            <div className="alert-banner alert-danger" role="alert">
              <span>{loadErrorMessage}</span>
              <button
                type="button"
                className="btn btn-white btn-sm"
                disabled={isRetryingLoad}
                onClick={() => {
                  void loadRoster({ isRetry: true });
                }}
              >
                Retry
              </button>
            </div>
          )}

          {isDesktop && isAddFormOpen && (
            <form
              className="roster-add-form"
              onSubmit={handleAddFormSubmit}
              noValidate
            >
              <h3 className="roster-add-form__title">Add Student</h3>

              {isAddPausedDb && (
                <PausedDbBanner
                  isRetrying={isAdding}
                  onRetry={() => {
                    void submitAddStudent();
                  }}
                />
              )}

              {addErrorMessage !== null && (
                <div className="alert-banner alert-danger" role="alert">
                  <span>{addErrorMessage}</span>
                </div>
              )}

              <div className="roster-add-form__grid">
                <div className="field">
                  <label htmlFor="add-student-name">Student name</label>
                  <input
                    ref={addNameInputRef}
                    id="add-student-name"
                    name="name"
                    type="text"
                    className="input"
                    placeholder="e.g. Peña, Mateo"
                    value={addName}
                    disabled={isAdding}
                    onChange={(event) => {
                      setAddName(event.target.value);
                    }}
                  />
                  {addFieldErrors.has("name") && (
                    <p className="roster-field-error" role="alert">
                      {addFieldErrors.get("name")}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="add-student-section">Section</label>
                  <input
                    id="add-student-section"
                    name="section"
                    type="text"
                    className="input"
                    placeholder="e.g. 7-A"
                    value={addSection}
                    disabled={isAdding}
                    onChange={(event) => {
                      setAddSection(event.target.value);
                    }}
                  />
                  {addFieldErrors.has("section") && (
                    <p className="roster-field-error" role="alert">
                      {addFieldErrors.get("section")}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="add-student-qr">QR value</label>
                  <input
                    id="add-student-qr"
                    name="qr_value"
                    type="text"
                    className="input"
                    placeholder="e.g. STU-QR-001"
                    value={addQrValue}
                    disabled={isAdding}
                    onChange={(event) => {
                      setAddQrValue(event.target.value);
                    }}
                  />
                  {addFieldErrors.has("qr_value") && (
                    <p className="roster-field-error" role="alert">
                      {addFieldErrors.get("qr_value")}
                    </p>
                  )}
                </div>
              </div>

              <div className="roster-add-form__actions">
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={isAdding || isSessionPaused}
                  aria-busy={isAdding}
                >
                  {isAdding ? "Saving..." : "Save Student"}
                </button>
                <button
                  type="button"
                  className="btn btn-white btn-sm"
                  disabled={isAdding}
                  onClick={handleCancelAddForm}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {loadStatus === "loading" && (
            <div className="roster-state-box" role="status">
              <p className="roster-state-box__title">Loading student roster...</p>
              <p className="roster-state-box__copy">
                Fetching your saved student directory from Supabase.
              </p>
            </div>
          )}

          {loadStatus === "ready" && students.length === 0 && (
            <div className="roster-state-box">
              <p className="roster-state-box__title">
                No students in roster yet
              </p>
              <p className="roster-state-box__copy">
                {isDesktop
                  ? "Import a CSV file or add your first student to start matching scanned answer sheets."
                  : "No students have been added yet. Switch to a desktop browser to import a CSV roster or add students."}
              </p>
              {isDesktop && (
                <div className="roster-state-box__actions">
                  <button
                    type="button"
                    className="btn btn-white btn-sm"
                    disabled={!canMutate}
                    onClick={() => {
                      setStatusNotice(null);
                      setIsImportModalOpen(true);
                    }}
                  >
                    Import CSV
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!canMutate}
                    onClick={handleOpenAddForm}
                  >
                    + Add Student
                  </button>
                </div>
              )}
            </div>
          )}

          {loadStatus === "ready" && students.length > 0 && (
            <>
              <div className="roster-toolbar">
                <div className="roster-search">
                  <SearchIcon size={15} className="roster-search__icon" />
                  <input
                    type="search"
                    className="input roster-search__input"
                    aria-label="Search students"
                    placeholder="Search by name, section, or QR value..."
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                </div>

                <select
                  className="select roster-filter-select"
                  aria-label="Filter by section"
                  value={effectiveSection}
                  onChange={(event) => setSelectedSection(event.target.value)}
                >
                  <option value={ALL_SECTIONS_VALUE}>All sections</option>
                  {sections.map((section) => (
                    <option key={section} value={section}>
                      {section}
                    </option>
                  ))}
                </select>
              </div>

              {filteredStudents.length === 0 ? (
                <div className="roster-state-box">
                  <p className="roster-state-box__title">
                    No matching students
                  </p>
                  <p className="roster-state-box__copy">
                    No students match your current search or section filter.
                  </p>
                  <div className="roster-state-box__actions">
                    <button
                      type="button"
                      className="btn btn-white btn-sm"
                      onClick={handleClearFilters}
                    >
                      Clear filters
                    </button>
                  </div>
                </div>
              ) : (
                <RosterTable students={filteredStudents} />
              )}
            </>
          )}
        </div>
      </section>

      {importModalNode}
    </>
  );
}
