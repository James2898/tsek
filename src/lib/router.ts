import type { NavItemId } from "@/lib/navigation";

export const LOGIN_ROUTE = "/login" as const;
export const DEFAULT_AUTHENTICATED_ROUTE = "/exams" as const;

export type ExamRouteView = "list" | "new" | "detail" | "keys";

export type RouteLocationTarget =
  | {
      readonly kind: "login";
      readonly pathname: typeof LOGIN_ROUTE;
      readonly redirectTo: string;
    }
  | {
      readonly kind: "workspace";
      readonly pathname: string;
      readonly navId: NavItemId;
      readonly examId: string | null;
      readonly examView: ExamRouteView | null;
      readonly tab: string | null;
      readonly needsCanonicalReplace: boolean;
    };

const SYNTHETIC_ORIGIN = "https://tsek.invalid";
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const EXAM_NEW_ROUTE = "/exams/new";
const EXAM_KEYS_ROUTE_REGEX = /^\/exams\/([^/]+)\/keys$/;
const DYNAMIC_EXAM_ROUTE_REGEX = /^\/exams\/([^/]+)$/;

const NAV_TO_PATH_MAP: ReadonlyMap<NavItemId, string> = new Map<
  NavItemId,
  string
>([
  ["exams", "/exams"],
  ["students", "/students"],
  ["review", "/review"],
  ["exam", "/exam"],
  ["settings", "/settings"],
]);

const PATH_TO_NAV_MAP: ReadonlyMap<string, NavItemId> = new Map<
  string,
  NavItemId
>([
  ["/exams", "exams"],
  ["/students", "students"],
  ["/review", "review"],
  ["/exam", "exam"],
  ["/settings", "settings"],
]);

const navigationListeners = new Set<() => void>();

function normalizePathname(rawPathname: string): string {
  const trimmed = rawPathname.trim();
  if (trimmed.length === 0 || trimmed === "/") {
    return "/";
  }
  const stripped = trimmed.replace(/\/+$/, "");
  return stripped.length === 0 ? "/" : stripped;
}

export function validateRedirectTo(
  raw: string | null | undefined,
  fallback: string = DEFAULT_AUTHENTICATED_ROUTE,
): string {
  if (typeof raw !== "string") {
    return fallback;
  }

  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    CONTROL_CHAR_REGEX.test(trimmed)
  ) {
    return fallback;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, SYNTHETIC_ORIGIN);
  } catch {
    return fallback;
  }

  if (parsed.origin !== SYNTHETIC_ORIGIN) {
    return fallback;
  }

  const normalizedPathname = normalizePathname(parsed.pathname);
  if (
    !parsed.pathname.startsWith("/") ||
    parsed.pathname.startsWith("//") ||
    normalizedPathname.startsWith("//") ||
    normalizedPathname === LOGIN_ROUTE ||
    normalizedPathname.startsWith(`${LOGIN_ROUTE}/`)
  ) {
    return fallback;
  }

  return `${normalizedPathname}${parsed.search}${parsed.hash}`;
}

export function buildLoginUrl(targetPathWithSearch?: string): string {
  if (!targetPathWithSearch) {
    return LOGIN_ROUTE;
  }

  const validated = validateRedirectTo(
    targetPathWithSearch,
    DEFAULT_AUTHENTICATED_ROUTE,
  );
  if (validated === DEFAULT_AUTHENTICATED_ROUTE) {
    return LOGIN_ROUTE;
  }

  return `${LOGIN_ROUTE}?redirectTo=${encodeURIComponent(validated)}`;
}

export function getRoutePathForNav(navId: NavItemId): string {
  return NAV_TO_PATH_MAP.get(navId) ?? DEFAULT_AUTHENTICATED_ROUTE;
}

export function parseLocationRoute(
  pathname: string,
  search = "",
): RouteLocationTarget {
  const normalized = normalizePathname(pathname);

  // 1. /login
  if (normalized === LOGIN_ROUTE) {
    const params = new URLSearchParams(search);
    const redirectTo = validateRedirectTo(
      params.get("redirectTo"),
      DEFAULT_AUTHENTICATED_ROUTE,
    );
    return {
      kind: "login",
      pathname: LOGIN_ROUTE,
      redirectTo,
    };
  }

  // 2. Static routes
  const staticNav = PATH_TO_NAV_MAP.get(normalized);
  if (staticNav !== undefined) {
    return {
      kind: "workspace",
      pathname: normalized,
      navId: staticNav,
      examId: null,
      examView: staticNav === "exams" ? "list" : null,
      tab: null,
      needsCanonicalReplace: pathname !== normalized,
    };
  }

  // 3. /exams/new
  if (normalized === EXAM_NEW_ROUTE) {
    return {
      kind: "workspace",
      pathname: normalized,
      navId: "exams",
      examId: null,
      examView: "new",
      tab: null,
      needsCanonicalReplace: pathname !== normalized,
    };
  }

  // 4. /exams/:id/keys
  const keysMatch = EXAM_KEYS_ROUTE_REGEX.exec(normalized);
  if (keysMatch && keysMatch[1]) {
    return {
      kind: "workspace",
      pathname: normalized,
      navId: "exam",
      examId: keysMatch[1],
      examView: "keys",
      tab: null,
      needsCanonicalReplace: pathname !== normalized,
    };
  }

  // 5. /exams/:id (optional ?tab=)
  const examMatch = DYNAMIC_EXAM_ROUTE_REGEX.exec(normalized);
  if (examMatch && examMatch[1]) {
    const params = new URLSearchParams(search);
    const rawTab = params.get("tab")?.trim() ?? "";
    return {
      kind: "workspace",
      pathname: normalized,
      navId: "exam",
      examId: examMatch[1],
      examView: "detail",
      tab: rawTab.length > 0 ? rawTab : null,
      needsCanonicalReplace: pathname !== normalized,
    };
  }

  // 6. Fallback -> /exams
  return {
    kind: "workspace",
    pathname: DEFAULT_AUTHENTICATED_ROUTE,
    navId: "exams",
    examId: null,
    examView: "list",
    tab: null,
    needsCanonicalReplace: true,
  };
}

export function readCurrentLocation(): {
  readonly pathname: string;
  readonly search: string;
} {
  if (typeof window === "undefined") {
    return { pathname: DEFAULT_AUTHENTICATED_ROUTE, search: "" };
  }
  return {
    pathname: window.location.pathname || "/",
    search: window.location.search || "",
  };
}

function notifyNavigationListeners(): void {
  for (const listener of navigationListeners) {
    listener();
  }
}

export function navigateTo(
  path: string,
  options?: { readonly replace?: boolean },
): void {
  if (typeof window === "undefined") {
    return;
  }

  const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (currentFull === path) {
    return;
  }

  if (options?.replace) {
    window.history.replaceState(null, "", path);
  } else {
    window.history.pushState(null, "", path);
  }

  notifyNavigationListeners();
}

export function subscribeNavigation(listener: () => void): () => void {
  navigationListeners.add(listener);

  if (typeof window === "undefined") {
    return () => {
      navigationListeners.delete(listener);
    };
  }

  const handlePopState = () => {
    listener();
  };

  window.addEventListener("popstate", handlePopState);
  return () => {
    navigationListeners.delete(listener);
    window.removeEventListener("popstate", handlePopState);
  };
}
