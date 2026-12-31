import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * The row every page opens with, from the design: a heavy display-face title at 40px on the
 * display's very tight leading, a single line of secondary ink under it, and the page's own
 * actions pushed to the right edge.
 *
 * One component rather than a hand-rolled block per page — when they were hand-rolled the
 * five drifted (26px here, 24px there, and the subtitle capped at a different measure on
 * each). The actions slot is what pulls the primary button up out of the panels below,
 * which is where the design puts it.
 */
export function PageHeader({
  title,
  children,
  actions,
  className,
}: {
  title: React.ReactNode;
  /** The subtitle. Capped at ~76 characters' worth of measure — past that a single line of
   *  secondary ink stops being scannable and starts being a paragraph. */
  children?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        // Actions align to the *top*, not the bottom: the description is one line on most
        // pages but runs to three on /goals, and bottom-alignment dropped the button a
        // whole paragraph below the title it belongs to.
        "flex flex-wrap items-start justify-between gap-x-5 gap-y-4 pt-1 sm:pt-3",
        className,
      )}
    >
      {/* `basis-[min(100%,32rem)]` is what makes the row responsive without a breakpoint:
          the title claims a full line as soon as the two blocks can't share one, which
          drops the actions onto their own row instead of squeezing them off the edge. */}
      <div className="min-w-0 flex-1 basis-[min(100%,32rem)]">
        <h1 className="font-display text-[28px] leading-[0.9] font-black tracking-[-0.01em] sm:text-[40px]">
          {title}
        </h1>
        {children && (
          <div data-page-intro className="mt-3 max-w-[760px] text-body-sm text-muted-foreground">
            {children}
          </div>
        )}
      </div>
      {/* `ml-auto` and not just `justify-between`: once the actions drop to their own line
          space-between alone would strand them at the left margin under the title. No
          `shrink-0` — that would pin the group at max-content and push the last button off
          a phone rather than letting this row's own `flex-wrap` break it. */}
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}
