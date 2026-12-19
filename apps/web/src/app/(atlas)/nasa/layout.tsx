import type { ReactNode } from "react";
import { NasaAtlasProvider } from "@/features/nasa/nasa-context";

export default function NasaLayout({ children }: { children: ReactNode }) {
  return <NasaAtlasProvider>{children}</NasaAtlasProvider>;
}
