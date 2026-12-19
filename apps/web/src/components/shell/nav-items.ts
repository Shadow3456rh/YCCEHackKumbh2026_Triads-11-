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

export const NASA_NAV_ITEMS: readonly NavItem[] = [
  {
    id: "overview",
    label: "Overview",
    href: "/nasa" as NavItem["href"],
    subtitle: "NASA EMIT 285-band hyperspectral health map",
  },
  {
    id: "explorer",
    label: "Data Explorer",
    href: "/nasa/explorer" as NavItem["href"],
    subtitle: "Search NASA Earthdata CMR & compare granules",
  },
  {
    id: "microscope",
    label: "Spectral Microscope",
    href: "/nasa/microscope" as NavItem["href"],
    subtitle: "Full 285-band reflectance curve (381–2493 nm)",
  },
  {
    id: "reports",
    label: "District Reports",
    href: "/nasa/reports" as NavItem["href"],
    subtitle: "Hyperspectral area summary, print & export",
  },
] as const;

export function getNavItemByPathname(pathname: string): NavItem {
  if (pathname.startsWith("/nasa")) {
    if (pathname === "/nasa") return NASA_NAV_ITEMS[0];
    const nasaMatch = NASA_NAV_ITEMS.find(
      (item) => (item.href as string) !== "/nasa" && pathname.startsWith(item.href),
    );
    return nasaMatch ?? NASA_NAV_ITEMS[0];
  }
  if (pathname === "/") {
    return ATLAS_NAV_ITEMS[0];
  }
  const match = ATLAS_NAV_ITEMS.find(
    (item) => item.href !== "/" && pathname.startsWith(item.href),
  );
  return match ?? ATLAS_NAV_ITEMS[0];
}
