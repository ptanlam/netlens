"use client";

import * as React from "react";
import {
  type Column as CoreColumn,
  type ColumnDef as CoreColumnDef,
  type ColumnOrderState,
  type ColumnPinningState,
  type ColumnSizingState,
  type PaginationState,
  type RowData,
  type RowSelectionState,
  type SortingState,
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createPaginatedRowModel,
  createSortedRowModel,
  flexRender,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { Menu } from "@animate-ui/react/primitives/base-ui/menu";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  ArrowUpDown,
  ArrowUpZA,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  EllipsisVertical,
  PinOff,
  PinIcon,
  X,
  type LucideIcon,
} from "lucide-react";
import { say } from "@/components/comic/say";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { useTableConfig } from "@/components/table-config";

type Align = "left" | "right";

/** Every table feature `DataTable` uses. Table v9 exposes only the APIs registered here. */
const features = tableFeatures({
  columnOrderingFeature,
  columnPinningFeature,
  columnSizingFeature,
  columnResizingFeature,
  columnVisibilityFeature,
  rowSelectionFeature,
  rowSortingFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  // Every built-in, so a column's "auto" sort still finds the right one.
  sortFns,
});

/** A column for `DataTable`: TanStack's ColumnDef, bound to the features above. */
export type ColumnDef<TData extends RowData, TValue = unknown> = CoreColumnDef<typeof features, TData, TValue>;
type Column<TData extends RowData> = CoreColumn<typeof features, TData>;

/** Layouts saved before Table v9 name the pinned sides left/right; v9 calls them start/end. */
function logicalPinning(saved: unknown): ColumnPinningState {
  const s = (saved ?? {}) as ColumnPinningState & { left?: string[]; right?: string[] };
  return { start: s.start ?? s.left ?? [], end: s.end ?? s.right ?? [] };
}

/**
 * Per-column `meta`. `phone` is how the column behaves below `sm`: `false` drops it, a number
 * replaces its width. A table is as wide as its columns and scrolls past that, so on a phone
 * the figure a row exists to show (an amount, what's owed) sat off the right edge behind a
 * swipe, under a header squeezed to "R..". A column that gives way usually has its gist moved
 * into the name cell's subline (`sm:hidden`) by the page that owns it.
 */
export type ColumnMeta = { align?: Align; phone?: false | number };

const PHONE_QUERY = "(max-width: 639.98px)";

function subscribePhone(onChange: () => void) {
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** False on the server and on the first client render, so hydration matches the desktop
 *  markup; a phone switches over right after, as the saved table state already does. */
function useIsPhone(): boolean {
  return React.useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}

function colId(c: unknown): string {
  const col = c as { id?: string; accessorKey?: string };
  return col.id ?? col.accessorKey ?? "";
}

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100];

export const MENU_POPUP =
  "floating-menu z-50 min-w-40 origin-(--transform-origin) rounded-lg p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none";

export const MENU_ITEM =
  "relative flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-body-sm outline-none select-none " +
  "focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:text-muted-foreground";

/** Id of the checkbox column `selection` prepends. It never sorts, resizes, drags or pins. */
const SELECT_COL = "__select";

/**
 * Opt-in row selection. A checkbox column leads the table, and while any row is ticked a bar
 * above it shows the count and whatever `actions` renders for those rows. `clear` empties the
 * selection — call it once an action has succeeded, so the rows it removed aren't still ticked.
 */
export type RowSelection<TData> = {
  /** A stable key per row (a database id), so a tick survives re-sorting and a refresh. */
  getRowId: (row: TData) => string;
  actions: (rows: TData[], clear: () => void) => React.ReactNode;
  /** What one row is called in the bar ("deposit" → "3 deposits selected"). */
  noun?: string;
};

/**
 * A button for the bulk bar. The bar lives in the header row's height, and on a phone that
 * row can't hold three labelled buttons, so below `sm` it is the icon alone — still named by
 * `label` for a screen reader and on hover.
 */
export function BulkButton({
  icon: Icon,
  label,
  variant = "outline",
  className,
  ...props
}: { icon: LucideIcon; label: string } & Omit<React.ComponentProps<typeof Button>, "children">) {
  return (
    <Button variant={variant} size="sm" aria-label={label} title={label} className={cn("max-sm:px-2.5", className)} {...props}>
      <Icon className="size-3.5" />
      <span className="max-sm:hidden">{label}</span>
    </Button>
  );
}

/** Runs one bulk action from a `selection.actions` bar: toasts its result and clears the
 *  ticks once it has worked, so rows it removed aren't left selected. */
export function useBulkAction(clear: () => void) {
  const [pending, startTransition] = React.useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) {
        toast.success(res.message);
        clear();
      } else toast.error(res.message);
    });
  return { pending, run };
}

function selectColumn<TData extends RowData>(): ColumnDef<TData, unknown> {
  return {
    id: SELECT_COL,
    size: 44,
    minSize: 36,
    // A phone has ~330px for the whole table; the box doesn't need the desktop's padding.
    meta: { phone: 36 } satisfies ColumnMeta,
    enableSorting: false,
    enableResizing: false,
    enablePinning: false,
    // The header box speaks for the page you can see; the bar offers the rest.
    header: ({ table }) => (
      <Checkbox
        aria-label="Select all rows on this page"
        checked={table.getIsAllPageRowsSelected()}
        indeterminate={!table.getIsAllPageRowsSelected() && table.getIsSomePageRowsSelected()}
        onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
      />
    ),
    cell: ({ row }) => (
      <Checkbox
        aria-label="Select row"
        checked={row.getIsSelected()}
        onCheckedChange={(v) => row.toggleSelected(!!v)}
      />
    ),
  };
}

/** Sticky offsets + edge shadow for a pinned column, keyed off TanStack's measured sizes. */
function pinStyles<TData extends RowData>(column: Column<TData>): React.CSSProperties {
  const pinned = column.getIsPinned();
  if (!pinned) return {};
  return {
    position: "sticky",
    insetInlineStart: pinned === "start" ? column.getStart("start") : undefined,
    insetInlineEnd: pinned === "end" ? column.getAfter("end") : undefined,
    zIndex: 2,
  };
}

/** Move `dragged` to sit where `target` is, working off the table's live column order. */
function reorder(order: string[], dragged: string, target: string): string[] {
  const next = [...order];
  const from = next.indexOf(dragged);
  const to = next.indexOf(target);
  if (from === -1 || to === -1) return order;
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

// useLayoutEffect on the client (no paint flicker for the FLIP), useEffect on the server
// (which never runs it) — sidesteps React's "useLayoutEffect does nothing on the server".
const useIsoLayoutEffect = typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

/** Where layouts lived before they moved to the server (`meta`), read once to migrate them. */
const LEGACY_PREFIX = "netlens:table:";

/** State saved per table on the server (`useTableConfig`). pageIndex is deliberately left
 *  out — a reload should land on the first page, not wherever you last paged to. */
type PersistedState = {
  sorting?: SortingState;
  columnOrder?: ColumnOrderState;
  columnPinning?: ColumnPinningState;
  columnSizing?: ColumnSizingState;
  pageSize?: number;
};

/** Keep a saved order usable after the columns change in code: drop ids that no longer
 *  exist, then append any new columns so nothing silently disappears. */
function sanitizeOrder(stored: string[], ids: string[]): string[] {
  const kept = stored.filter((id) => ids.includes(id));
  const missing = ids.filter((id) => !kept.includes(id));
  return [...kept, ...missing];
}

/**
 * Shared TanStack-powered table. Sortable headers, plus per-column pinning, resizing,
 * and drag-to-reorder from each header's menu / grip. Only the table body scrolls
 * horizontally — pagination controls live outside the scroll region. Pass `pageSize`
 * to paginate (with a page-size picker and first/last jumps).
 */
export function DataTable<TData extends RowData>({
  columns: propColumns,
  data,
  initialSorting = [],
  pageSize,
  emptyMessage = say("Nothing here yet.", "A blank page. For now."),
  storageKey,
  selection,
}: {
  columns: ColumnDef<TData>[];
  data: TData[];
  initialSorting?: SortingState;
  pageSize?: number;
  emptyMessage?: React.ReactNode;
  /** When set, sorting / order / pinning / sizing / page size are saved on the server, per
   *  key, for every device (`components/table-config.tsx`). */
  storageKey?: string;
  selection?: RowSelection<TData>;
}) {
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({});
  // Only whether selection is on matters here, not the object's identity.
  const hasSelection = !!selection;
  const columns = React.useMemo<ColumnDef<TData>[]>(
    () => (hasSelection ? [selectColumn<TData>(), ...propColumns] : propColumns),
    [propColumns, hasSelection],
  );
  const columnIds = React.useMemo(() => columns.map(colId).filter(Boolean), [columns]);
  const { saved, save } = useTableConfig(storageKey);
  // Read from the server-rendered config, so the first paint is already the saved layout.
  const [init] = React.useState(() => (saved ?? {}) as PersistedState);
  const [sorting, setSorting] = React.useState<SortingState>(init.sorting ?? initialSorting);
  const [columnOrder, setColumnOrder] = React.useState<ColumnOrderState>(() =>
    Array.isArray(init.columnOrder) ? sanitizeOrder(init.columnOrder, columnIds) : [],
  );
  const [columnPinning, setColumnPinning] = React.useState<ColumnPinningState>(() => logicalPinning(init.columnPinning));
  const [columnSizing, setColumnSizing] = React.useState<ColumnSizingState>(init.columnSizing ?? {});
  const [pagination, setPagination] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize: typeof init.pageSize === "number" ? init.pageSize : pageSize ?? 10,
  });
  const persisted: PersistedState = {
    sorting,
    columnOrder,
    columnPinning,
    columnSizing,
    pageSize: pagination.pageSize,
  };
  const persistedJson = JSON.stringify(persisted);
  // The layout as last saved (or the defaults); a render that matches it writes nothing.
  const lastSaved = React.useRef(persistedJson);

  // One-off: a layout this browser kept in localStorage before layouts moved to the server
  // is taken up the first time the server has none for this table, then dropped.
  React.useEffect(() => {
    if (!storageKey) return;
    try {
      const raw = localStorage.getItem(LEGACY_PREFIX + storageKey);
      localStorage.removeItem(LEGACY_PREFIX + storageKey);
      if (!raw || saved) return;
      const s = JSON.parse(raw) as PersistedState;
      // localStorage exists only after hydration, so this one-off read has to be an effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (s.sorting) setSorting(s.sorting);
      if (Array.isArray(s.columnOrder)) setColumnOrder(sanitizeOrder(s.columnOrder, columnIds));
      if (s.columnPinning) setColumnPinning(logicalPinning(s.columnPinning));
      if (s.columnSizing) setColumnSizing(s.columnSizing);
      if (typeof s.pageSize === "number") setPagination((p) => ({ ...p, pageSize: s.pageSize! }));
    } catch {
      // Corrupt or unavailable storage — nothing to migrate.
    }
    // Runs once per table; columnIds only sanitizes the result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  // Save on change (debounced in `save`). pageIndex isn't in the payload, so paging never writes.
  React.useEffect(() => {
    if (!storageKey || persistedJson === lastSaved.current) return;
    lastSaved.current = persistedJson;
    save(JSON.parse(persistedJson));
  }, [storageKey, persistedJson, save]);

  const phone = useIsPhone();
  // The phone layout is applied on top of the saved state rather than written into it:
  // hidden columns and narrower widths there must not become the desktop's next visit.
  const { shownColumns, columnVisibility } = React.useMemo(() => {
    if (!phone) return { shownColumns: columns, columnVisibility: {} };
    const visibility: Record<string, boolean> = {};
    const shown = columns.map((c) => {
      const p = (c.meta as ColumnMeta | undefined)?.phone;
      if (p === false) visibility[colId(c)] = false;
      return typeof p === "number" ? { ...c, size: p } : c;
    });
    return { shownColumns: shown, columnVisibility: visibility };
  }, [columns, phone]);

  // The checkbox column stays first, whatever order was saved or dragged.
  const shownOrder = selection && columnOrder.length
    ? [SELECT_COL, ...columnOrder.filter((id) => id !== SELECT_COL)]
    : columnOrder;

  // A new object every render (options change), so nothing compiled below reads a stale table.
  const table = useTable({
    features,
    data,
    columns: shownColumns,
    state: {
      sorting,
      columnOrder: shownOrder,
      // Pinning a column to the start would otherwise carry it in front of the checkboxes.
      columnPinning: selection && columnPinning.start?.length
        ? { ...columnPinning, start: [SELECT_COL, ...columnPinning.start.filter((id) => id !== SELECT_COL)] }
        : columnPinning,
      columnSizing: phone ? {} : columnSizing,
      columnVisibility,
      pagination,
      rowSelection,
    },
    enableRowSelection: !!selection,
    ...(selection ? { getRowId: (row: TData) => selection.getRowId(row) } : {}),
    onRowSelectionChange: setRowSelection,
    onSortingChange: setSorting,
    onColumnOrderChange: setColumnOrder,
    onColumnPinningChange: setColumnPinning,
    onColumnSizingChange: setColumnSizing,
    onPaginationChange: setPagination,
    columnResizeMode: "onChange",
    enableColumnResizing: true,
    defaultColumn: { minSize: 56, size: 150 },
    // Without a page size the table is one page: every row, never sliced.
    manualPagination: !pageSize,
  });

  const rows = table.getRowModel().rows;
  // Read through the row model, not `rowSelection`'s keys: a ticked row that's since been
  // deleted keeps its key there but is no longer a row, so it mustn't count or be acted on.
  const selectedRows = selection ? table.getSelectedRowModel().rows.map((r) => r.original) : [];
  const clearSelection = React.useCallback(() => setRowSelection({}), []);
  const totalRows = table.getCoreRowModel().rows.length;

  // The bulk bar covers the header row exactly, so it needs the row's real height — set by
  // the type scale and padding, and different on a phone.
  const theadRef = React.useRef<HTMLTableSectionElement>(null);
  const [headHeight, setHeadHeight] = React.useState(0);
  useIsoLayoutEffect(() => {
    const el = theadRef.current;
    if (!el || !selection) return;
    const measure = () => setHeadHeight(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!selection]);

  const containerRef = React.useRef<HTMLDivElement>(null);
  // Column left-edges captured the instant before a reorder, so the FLIP effect can slide
  // each column from where it was to where it lands.
  const flipRects = React.useRef<Map<string, number>>(new Map());
  // Live-drag bookkeeping. Refs (not state) so drag handlers read them synchronously; the
  // id is mirrored into state only to drive the dragged column's dimmed styling.
  const draggingRef = React.useRef<string | null>(null);
  const lastOverRef = React.useRef<string | null>(null);
  const [draggingId, setDraggingId] = React.useState<string | null>(null);

  const captureColumnRects = () => {
    const map = new Map<string, number>();
    containerRef.current
      ?.querySelectorAll<HTMLElement>("thead th[data-col-id]")
      .forEach((th) => map.set(th.dataset.colId!, th.getBoundingClientRect().left));
    flipRects.current = map;
  };

  const startDrag = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.effectAllowed = "move";
    draggingRef.current = id;
    lastOverRef.current = id;
    setDraggingId(id);
  };

  const endDrag = () => {
    draggingRef.current = null;
    lastOverRef.current = null;
    setDraggingId(null);
  };

  // Reorder live as the pointer crosses into a new column, so the others slide out of the
  // way (via the FLIP effect) while you're still dragging. The lastOver guard keeps a single
  // hover from swapping repeatedly once the columns have shifted under the cursor.
  const dragOverColumn = (e: React.DragEvent, overId: string) => {
    e.preventDefault();
    const dragged = draggingRef.current;
    if (!dragged || overId === lastOverRef.current) return;
    lastOverRef.current = overId;
    if (overId === dragged) return;
    captureColumnRects();
    const base = shownOrder.length ? shownOrder : table.getAllLeafColumns().map((c) => c.id);
    setColumnOrder(reorder(base, dragged, overId));
  };

  // FLIP: after the order changes, translate every cell from its old column position to the
  // new one, then release it to 0 with a transition so the columns visibly slide into place.
  useIsoLayoutEffect(() => {
    const prev = flipRects.current;
    const root = containerRef.current;
    if (!prev.size || !root) return;
    flipRects.current = new Map();

    const newLeft = new Map<string, number>();
    root
      .querySelectorAll<HTMLElement>("thead th[data-col-id]")
      .forEach((th) => newLeft.set(th.dataset.colId!, th.getBoundingClientRect().left));

    const moved: HTMLElement[] = [];
    root.querySelectorAll<HTMLElement>("[data-col-id]").forEach((cell) => {
      if (cell.style.position === "sticky") return; // pinned columns: leave them stuck
      // The dragged column tracks the cursor via the native drag image — don't also slide it.
      if (cell.dataset.colId === draggingRef.current) return;
      const from = prev.get(cell.dataset.colId!);
      const to = newLeft.get(cell.dataset.colId!);
      if (from == null || to == null || from === to) return;
      // Invert: jump each cell back to where its column just was, with no transition.
      cell.style.transition = "none";
      cell.style.transform = `translateX(${from - to}px)`;
      moved.push(cell);
    });
    if (!moved.length) return;

    // Commit the inverted transforms so the transition has a real starting point, then play
    // them back to 0 — the columns slide from their old positions into the new order.
    void root.offsetWidth;
    for (const cell of moved) {
      cell.style.transition = "transform 220ms cubic-bezier(0.2, 0, 0, 1)";
      cell.style.transform = "";
    }
  }, [columnOrder]);

  const sizeOptions = React.useMemo(() => {
    const set = new Set(PAGE_SIZE_OPTIONS);
    if (pageSize) set.add(pageSize);
    return [...set].sort((a, b) => a - b);
  }, [pageSize]);

  return (
    <div ref={containerRef} className="relative flex flex-col gap-4">
      {/* Laid over the header row rather than above the table, so ticking a row moves
          nothing: the header pill turns into the bar, the same size, and its checkbox sits
          exactly where the header's select-all box was. Over the scrolling region it stays
          put, so it never slides off with the columns on a phone. */}
      {selection && selectedRows.length > 0 && (
        <div
          role="toolbar"
          aria-label="Bulk actions"
          style={{ height: headHeight || undefined }}
          className="absolute inset-x-0 top-0 z-10 flex items-center gap-x-3 rounded-lg bg-pane pr-2 pl-3 text-body-sm sm:pl-4"
        >
          <Checkbox
            aria-label="Select all rows on this page"
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={!table.getIsAllPageRowsSelected() && table.getIsSomePageRowsSelected()}
            onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
          />
          <span className="font-semibold whitespace-nowrap tabular-nums">
            {selectedRows.length}
            <span className="max-sm:hidden"> {plural(selection.noun ?? "row", selectedRows.length)}</span> selected
          </span>
          {selectedRows.length < totalRows && (
            <Button variant="link" size="xs" className="px-0 max-sm:hidden" onClick={() => table.toggleAllRowsSelected(true)}>
              Select all {totalRows}
            </Button>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {selection.actions(selectedRows, clearSelection)}
            <Button variant="ghost" size="icon-sm" aria-label="Clear selection" onClick={clearSelection}>
              <X className="size-3.5" />
            </Button>
          </div>
        </div>
      )}
      {/* Fill the container, but never shrink below the columns' total — past that it scrolls.
          Fixed layout stretches the columns proportionally to soak up any extra width. */}
      <Table className="table-fixed" style={{ width: "100%", minWidth: table.getTotalSize() }}>
        <TableHeader ref={theadRef}>
          {table.getHeaderGroups().map((hg) => (
            <TableRow key={hg.id}>
              {hg.headers.map((header) => {
                const { column } = header;
                const canSort = column.getCanSort();
                const sorted = column.getIsSorted();
                const Icon = !sorted ? ArrowUpDown : sorted === "desc" ? ArrowDown : ArrowUp;
                const align = (column.columnDef.meta as { align?: Align } | undefined)?.align;
                const pinned = column.getIsPinned();
                const label = header.isPlaceholder
                  ? null
                  : flexRender(column.columnDef.header, header.getContext());
                if (column.id === SELECT_COL)
                  return (
                    <TableHead
                      key={header.id}
                      data-col-id={column.id}
                      style={{ width: header.getSize(), ...pinStyles(column) }}
                      className={cn(column.getIsPinned() && "bg-pane")}
                    >
                      <div className="flex items-center">{label}</div>
                    </TableHead>
                  );

                return (
                  <TableHead
                    key={header.id}
                    data-col-id={column.id}
                    style={{ width: header.getSize(), ...pinStyles(column) }}
                    onDragOver={(e) => dragOverColumn(e, column.id)}
                    onDrop={(e) => e.preventDefault()}
                    className={cn(
                      // The header bar is already opaque, so a pinned header only has to
                      // keep that fill while it floats over the scrolling columns.
                      "group/th relative transition-opacity",
                      pinned && "bg-pane",
                      draggingId === column.id && "opacity-40",
                      pinned === "start" && column.getIsLastColumn("start") && "shadow-[inset_-1px_0_0_var(--border)]",
                      pinned === "end" && column.getIsFirstColumn("end") && "shadow-[inset_1px_0_0_var(--border)]",
                    )}
                  >
                    <div className={cn("flex items-center gap-1", align === "right" && "flex-row-reverse")}>
                      {/* Drag handle = the label itself; a plain click still sorts. */}
                      <div
                        draggable
                        onDragStart={(e) => startDrag(e, column.id)}
                        onDragEnd={endDrag}
                        className={cn(
                          "flex min-w-0 cursor-grab items-center gap-1 active:cursor-grabbing",
                          align === "right" && "flex-row-reverse",
                        )}
                      >
                        {canSort ? (
                          <button
                            type="button"
                            onClick={column.getToggleSortingHandler()}
                            className={cn(
                              // `uppercase` again: the reset sets `text-transform: none` on
                              // buttons, so a sortable head lost the eyebrow case its
                              // unsortable neighbours keep.
                              "inline-flex items-center gap-1 truncate uppercase hover:text-foreground",
                              align === "right" && "flex-row-reverse",
                            )}
                          >
                            <span className="truncate">{label}</span>
                            <Icon className={cn("size-3.5 shrink-0", !sorted && "opacity-40")} />
                          </button>
                        ) : (
                          <span className="truncate">{label}</span>
                        )}
                      </div>

                      <ColumnMenu column={column} pinned={pinned} canSort={canSort} align={align} />
                    </div>

                    {column.getCanResize() && (
                      <div
                        onMouseDown={header.getResizeHandler()}
                        onTouchStart={header.getResizeHandler()}
                        onDoubleClick={() => column.resetSize()}
                        className={cn(
                          "absolute top-0 right-0 h-full w-1.5 cursor-col-resize touch-none select-none",
                          "opacity-0 transition-opacity hover:opacity-100 group-hover/th:opacity-100",
                          column.getIsResizing() ? "bg-ring opacity-100" : "bg-border",
                        )}
                      />
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {/* Air between the header pill and the first row: a table body takes no margin,
              and spacing every row apart would break the row dividers. A plain row, so it
              never hovers or selects, and outside the first row TanStack lays out. */}
          <tr aria-hidden className="border-0">
            <td colSpan={table.getVisibleLeafColumns().length} className="h-2 p-0" />
          </tr>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={table.getVisibleLeafColumns().length} className="h-20 text-center text-muted-foreground">
                {emptyMessage}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow key={row.id} className="group/row" data-state={row.getIsSelected() ? "selected" : undefined}>
                {row.getVisibleCells().map((cell) => {
                  const { column } = cell;
                  const align = (column.columnDef.meta as { align?: Align } | undefined)?.align;
                  const pinned = column.getIsPinned();
                  return (
                    <TableCell
                      key={cell.id}
                      data-col-id={column.id}
                      style={{ width: column.getSize(), ...pinStyles(column) }}
                      className={cn(
                        "overflow-hidden text-ellipsis transition-opacity",
                        align === "right" && "text-right",
                        draggingId === column.id && "opacity-40",
                        // Pinned cells need to mask the rows scrolling under them.
                        pinned && "pinned-mask group-hover/row:bg-muted/50 group-data-[state=selected]/row:bg-accent",
                        pinned === "start" && column.getIsLastColumn("start") && "shadow-[inset_-1px_0_0_var(--border)]",
                        pinned === "end" && column.getIsFirstColumn("end") && "shadow-[inset_1px_0_0_var(--border)]",
                      )}
                    >
                      {flexRender(column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-body-sm text-muted-foreground">
          <div className="flex items-center gap-2">
            <span className="whitespace-nowrap">Rows per page</span>
            <Select
              value={String(pagination.pageSize)}
              onValueChange={(v) => v != null && table.setPageSize(Number(v))}
            >
              <SelectTrigger size="sm" className="w-[4.75rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sizeOptions.map((n) => (
                  <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <span className="tabular-nums">
            Page {pagination.pageIndex + 1} of {Math.max(1, table.getPageCount())} ·{" "}
            {table.getRowCount()} rows
          </span>

          <div className="flex gap-1">
            <Button
              variant="outline" size="icon-sm" aria-label="First page"
              onClick={() => table.firstPage()} disabled={!table.getCanPreviousPage()}
            >
              <ChevronFirst className="size-3.5" />
            </Button>
            <Button
              variant="outline" size="icon-sm" aria-label="Previous page"
              onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}
            >
              <ChevronLeft className="size-3.5" />
            </Button>
            <Button
              variant="outline" size="icon-sm" aria-label="Next page"
              onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}
            >
              <ChevronRight className="size-3.5" />
            </Button>
            <Button
              variant="outline" size="icon-sm" aria-label="Last page"
              onClick={() => table.lastPage()} disabled={!table.getCanNextPage()}
            >
              <ChevronLast className="size-3.5" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Per-column header menu: sort direction + pin left/right/unpin. */
function ColumnMenu<TData extends RowData>({
  column,
  pinned,
  canSort,
  align,
}: {
  column: Column<TData>;
  /** Passed in, not read here: `column` can keep its identity while its pin changes, and a
   *  compiler-memoised menu would then show the old side. */
  pinned: ReturnType<Column<TData>["getIsPinned"]>;
  canSort: boolean;
  align?: Align;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Column options"
            className={cn(
              // Floated over the header's edge rather than laid out beside the label: in the
              // flow, its 24px was taken from every header even while invisible, cutting
              // "Rate" to "R…". Over the cell's padding it costs the label nothing, and the
              // pane fill hides whatever of a long label it covers while it's shown.
              "absolute top-1/2 -translate-y-1/2 bg-pane hover:bg-pane-2 aria-expanded:bg-pane-2",
              // Gone on a phone: it only shows on hover, which touch doesn't have.
              "opacity-0 transition-opacity group-hover/th:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 max-sm:hidden",
              // The far side from the label, clear of the resize grip on the right edge.
              align === "right" ? "left-1" : "right-2",
            )}
          />
        }
      >
        <EllipsisVertical className="size-3.5" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} align="start" className="isolate z-50">
          <Menu.Popup className={MENU_POPUP}>
            {canSort && (
              <>
                <Menu.Item className={MENU_ITEM} onClick={() => column.toggleSorting(false)}>
                  <ArrowDownAZ /> Sort ascending
                </Menu.Item>
                <Menu.Item className={MENU_ITEM} onClick={() => column.toggleSorting(true)}>
                  <ArrowUpZA /> Sort descending
                </Menu.Item>
                <Menu.Separator className="-mx-1 my-1 h-px bg-border" />
              </>
            )}
            <Menu.Item
              className={MENU_ITEM}
              disabled={pinned === "start"}
              onClick={() => column.pin("start")}
            >
              <PinIcon /> Pin left
            </Menu.Item>
            <Menu.Item
              className={MENU_ITEM}
              disabled={pinned === "end"}
              onClick={() => column.pin("end")}
            >
              <PinIcon className="scale-x-[-1]" /> Pin right
            </Menu.Item>
            {pinned && (
              <Menu.Item className={MENU_ITEM} onClick={() => column.pin(false)}>
                <PinOff /> Unpin
              </Menu.Item>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function plural(noun: string, n: number): string {
  return n === 1 ? noun : `${noun}s`;
}
