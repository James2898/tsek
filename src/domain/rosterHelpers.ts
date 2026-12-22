import type { StudentRow } from "@/services/database.types";

export const EMPTY_STUDENTS: readonly StudentRow[] = [];
export const ALL_SECTIONS_VALUE = "" as const;

function compareCodePointAsc(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

export function compareStudents(a: StudentRow, b: StudentRow): number {
  const sectionCmp = compareCodePointAsc(a.section, b.section);
  if (sectionCmp !== 0) {
    return sectionCmp;
  }
  const nameCmp = compareCodePointAsc(a.name, b.name);
  if (nameCmp !== 0) {
    return nameCmp;
  }
  return compareCodePointAsc(a.id, b.id);
}

export function sortStudents(students: readonly StudentRow[]): StudentRow[] {
  return [...students].sort(compareStudents);
}

export function extractSortedSections(students: readonly StudentRow[]): string[] {
  const uniqueSections = new Set<string>();
  for (const student of students) {
    uniqueSections.add(student.section);
  }
  return [...uniqueSections].sort(compareCodePointAsc);
}

export function filterStudents(
  students: readonly StudentRow[],
  searchQuery: string,
  selectedSection: string,
): readonly StudentRow[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const hasQuery = normalizedQuery.length > 0;
  const hasSection = selectedSection !== ALL_SECTIONS_VALUE;

  if (!hasQuery && !hasSection) {
    return students;
  }

  return students.filter((student) => {
    if (hasSection && student.section !== selectedSection) {
      return false;
    }
    if (!hasQuery) {
      return true;
    }
    return (
      student.name.toLowerCase().includes(normalizedQuery) ||
      student.section.toLowerCase().includes(normalizedQuery) ||
      student.qr_value.toLowerCase().includes(normalizedQuery)
    );
  });
}

export function formatStudentCountSummary(
  filteredCount: number,
  totalCount: number,
  isFiltered: boolean,
): string {
  if (isFiltered) {
    const noun = totalCount === 1 ? "student" : "students";
    return `${filteredCount} of ${totalCount} ${noun}`;
  }
  const noun = totalCount === 1 ? "student" : "students";
  return `${totalCount} ${noun}`;
}

export function mergeStudentsIntoRoster(
  existing: readonly StudentRow[],
  upserted: readonly StudentRow[],
): StudentRow[] {
  const byId = new Map<string, StudentRow>();
  for (const student of existing) {
    byId.set(student.id, student);
  }
  for (const student of upserted) {
    byId.set(student.id, student);
  }
  return sortStudents([...byId.values()]);
}
