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
    subtitle: "Field map and crop health",
  },
  {
    id: "explorer",
    label: "Data Explorer",
    href: "/explorer",
    subtitle: "Plot area and search satellite images",
  },
  {
    id: "microscope",
    label: "Spectral Microscope",
    href: "/microscope",
    subtitle: "Check crop health at any spot",
  },
  {
    id: "reports",
    label: "District Reports",
    href: "/reports",
    subtitle: "Area summary and report download",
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
