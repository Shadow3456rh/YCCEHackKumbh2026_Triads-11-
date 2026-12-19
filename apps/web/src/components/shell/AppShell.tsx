"use client";

import type { ReactNode } from "react";
import { NoDataModal } from "@/components/feedback/NoDataModal";
import { AtlasProvider } from "@/lib/state/atlas-context";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <AtlasProvider>
      <div className="flex h-screen w-full overflow-hidden bg-atlas-bg text-atlas-text print:block print:h-auto print:overflow-visible print:bg-white">
        <div className="print:hidden">
          <Sidebar />
        </div>
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden print:block print:overflow-visible">
          <Header />
          <main className="flex-1 overflow-y-auto p-4 sm:p-5 lg:p-6 print:overflow-visible print:p-0">{children}</main>
        </div>
      </div>
      <NoDataModal />
    </AtlasProvider>
  );
}
