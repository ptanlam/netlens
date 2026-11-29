"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        data-slot="table"
        // 12.5px body type, per the design — a table is dense by nature, and the app's
        // 14px default made rows read as prose next to the 11px column heads.
        className={cn("w-full caption-bottom text-body-sm", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      // The design's column strip: the in-panel surface on the 12px corner, rounded at both
      // ends, with no divider under it — the bar itself is the separation, so a hairline as
      // well would read as an empty first row. The bar is composed across two elements (the
      // surface lives on the row, the letterspaced type on <TableHead>), which is why there
      // is no single utility for it.
      className={cn(
        "[&_tr]:border-b-0 [&_tr]:bg-pane [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg",
        className
      )}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-semibold [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      // A highlighted row is the header's pill shape: the fill sits on the cells, not the row,
      // because a row's own background can't be rounded but its end cells can. A selected
      // row takes the pale green, not the header's grey — in grey it ran into the header and
      // swallowed the grey tags inside it — and drops its divider, so it reads as one pill.
      className={cn(
        "border-b border-divider transition-colors",
        "[&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg",
        "hover:[&>td]:bg-pane/60 has-aria-expanded:[&>td]:bg-pane/60",
        "data-[state=selected]:border-transparent data-[state=selected]:[&>td]:bg-accent/70",
        "data-[state=selected]:hover:[&>td]:bg-accent",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "px-3 py-3 text-left sm:px-4 align-middle text-caption font-semibold tracking-[0.04em] whitespace-nowrap text-muted-foreground uppercase [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "px-3 py-3.5 align-middle sm:px-4 whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-body-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
