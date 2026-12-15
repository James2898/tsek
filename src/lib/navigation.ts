import type { DeviceMode } from "@/lib/deviceMode";

export type PrimaryNavId = "exams" | "students" | "review" | "exam";
export type UtilityNavId = "settings";
export type NavItemId = PrimaryNavId | UtilityNavId;

export interface NavItemConfig {
  id: NavItemId;
  label: string;
  desktopOnly: boolean;
  section: "primary" | "utility";
}

export const PRIMARY_NAV_ITEMS: readonly NavItemConfig[] = Object.freeze([
  {
    id: "exams",
    label: "Exams Dashboard",
    desktopOnly: false,
    section: "primary",
  },
  {
    id: "students",
    label: "Student Roster",
    desktopOnly: false,
    section: "primary",
  },
  {
    id: "review",
    label: "Review Queue",
    desktopOnly: true,
    section: "primary",
  },
  {
    id: "exam",
    label: "Active Exam Workspace",
    desktopOnly: false,
    section: "primary",
  },
]);

export const UTILITY_NAV_ITEMS: readonly NavItemConfig[] = Object.freeze([
  {
    id: "settings",
    label: "Settings & Storage",
    desktopOnly: false,
    section: "utility",
  },
]);

const NAV_ITEM_MAP = new Map<string, NavItemConfig>([
  ...PRIMARY_NAV_ITEMS.map((item): [string, NavItemConfig] => [item.id, item]),
  ...UTILITY_NAV_ITEMS.map((item): [string, NavItemConfig] => [item.id, item]),
]);

export function getNavItem(id: string): NavItemConfig | undefined {
  return NAV_ITEM_MAP.get(id);
}

export function getVisiblePrimaryNavItems(
  mode: DeviceMode,
): readonly NavItemConfig[] {
  if (mode === "desktop") {
    return PRIMARY_NAV_ITEMS;
  }
  return PRIMARY_NAV_ITEMS.filter((item) => !item.desktopOnly);
}
