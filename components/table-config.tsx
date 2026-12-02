"use client";

import * as React from "react";
import { saveTableConfig } from "@/app/actions";

/**
 * Every DataTable's saved layout, read once by the root layout so a table's first render is
 * already the saved one (no flash of the default). The map is kept current as tables save,
 * because the layout doesn't re-render on a client navigation and a table remounting on
 * its way back would otherwise start from the layout the page first loaded with.
 */
const TableConfigContext = React.createContext<Map<string, unknown> | null>(null);

export function TableConfigProvider({
  configs,
  children,
}: {
  configs: Record<string, unknown>;
  children: React.ReactNode;
}) {
  const [map] = React.useState(() => new Map(Object.entries(configs)));
  return <TableConfigContext.Provider value={map}>{children}</TableConfigContext.Provider>;
}

/** The saved layout for `key`, and a debounced save that writes it to the server. */
export function useTableConfig(key: string | undefined) {
  const map = React.useContext(TableConfigContext);
  const saved = key ? map?.get(key) : undefined;
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = React.useRef<(() => void) | undefined>(undefined);
  // Leaving the page inside the debounce still saves the change.
  React.useEffect(() => () => {
    clearTimeout(timer.current);
    flush.current?.();
  }, []);
  const save = React.useCallback(
    (config: object) => {
      if (!key) return;
      map?.set(key, config);
      clearTimeout(timer.current);
      flush.current = () => {
        flush.current = undefined;
        saveTableConfig(key, config).catch(() => {});
      };
      // A column resize fires on every pixel; only the width you let go at is worth a write.
      timer.current = setTimeout(() => flush.current?.(), 600);
    },
    [key, map],
  );
  return { saved, save };
}
