export interface NavItem {
  id: "overview" | "explorer" | "microscope" | "reports";
  label: string;
  href: "/" | "/explorer" | "/microscope" | "/reports";
  subtitle: string;
}

export const ATLAS_NAV_ITEMS: readonly NavItem[] = [
  {
    id: "overview",
    label: "Overview",
    href: "/",
    subtitle: "Regional agricultural status, observation coverage, and verified summary",
  },
  {
    id: "explorer",
    label: "Data Explorer",
    href: "/explorer",
    subtitle: "Live satellite catalog search and local dataset import",
  },
  {
    id: "microscope",
    label: "Spectral Microscope",
    href: "/microscope",
    subtitle: "Measured pixel reflectance curve, quality masks, and temporal history",
  },
  {
    id: "reports",
    label: "District Reports",
    href: "/reports",
    subtitle: "Zonal stress totals, inspection priorities, and CSV/PDF export",
  },
] as const;

export function getNavItemByPathname(pathname: string): NavItem {
  if (pathname === "/") {
    return ATLAS_NAV_ITEMS[0];
  }
  const match = ATLAS_NAV_ITEMS.find(
    (item) => item.href !== "/" && pathname.startsWith(item.href),
  );
  return match ?? ATLAS_NAV_ITEMS[0];
}
