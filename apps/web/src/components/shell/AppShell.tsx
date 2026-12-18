"use client";

import type { ReactNode } from "react";
import { AtlasProvider } from "@/lib/state/atlas-context";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <AtlasProvider>
      <div className="flex min-h-screen w-full overflow-x-hidden bg-atlas-bg text-atlas-text">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Header />
          <main className="flex-1 p-4 sm:p-5 lg:p-6">{children}</main>
        </div>
      </div>
    </AtlasProvider>
  );
}
