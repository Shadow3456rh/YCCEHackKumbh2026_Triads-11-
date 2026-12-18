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
    subtitle: "Regional crop health and coverage",
  },
  {
    id: "explorer",
    label: "Data Explorer",
    href: "/explorer",
    subtitle: "Live search and local dataset import",
  },
  {
    id: "microscope",
    label: "Spectral Microscope",
    href: "/microscope",
    subtitle: "Pixel reflectance curve and history",
  },
  {
    id: "reports",
    label: "District Reports",
    href: "/reports",
    subtitle: "Area totals, priority zones, and export",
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
