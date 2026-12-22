interface PendingScanDrop {
  readonly examId: string;
  readonly files: readonly File[];
}

let pendingDrop: PendingScanDrop | null = null;

/**
 * Stores dropped files from the /exams Dashboard Quick-Start strip for single
 * consumption when /exams/:id?tab=scan mounts.
 */
export function setPendingScanFiles(
  examId: string,
  files: readonly File[],
): void {
  if (files.length === 0) {
    pendingDrop = null;
    return;
  }
  pendingDrop = { examId, files: [...files] };
}

export function consumePendingScanFiles(examId: string): readonly File[] {
  if (!pendingDrop || pendingDrop.examId !== examId) {
    return [];
  }
  const files = pendingDrop.files;
  pendingDrop = null;
  return files;
}
