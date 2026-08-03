import type { ReactNode } from "react";
import { SiteBrand } from "@/components/site-brand";
import { GlobalControls } from "@/components/global-controls";

/**
 * Top bar for ordinary scrolling pages (/learn, /teach's form phases).
 * Full-height pages that own their own header row embed SiteBrand and
 * GlobalControls directly instead — stacking a bar above an h-dvh child
 * would overflow the viewport by the bar's height.
 */
export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-border bg-background/95 px-4 py-2.5 backdrop-blur sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <SiteBrand />
        {children && <div className="hidden min-w-0 sm:block">{children}</div>}
      </div>
      <GlobalControls compact />
    </header>
  );
}
