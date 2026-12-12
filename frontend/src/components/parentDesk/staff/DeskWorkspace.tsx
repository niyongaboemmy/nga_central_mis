/**
 * List + case side by side (one at a time on phones), the open case in the URL (?case=<id>),
 * refreshed every minute and when the tab comes back. Used by the school inbox and the console.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { MousePointerClick } from "lucide-react";
import { publicDesk, type CaseFilter, type CaseRowView, type DeskApi } from "../../../api/parentDesk";
import { CaseList } from "./CaseList";
import CaseDetail from "./CaseDetail";
import { card, cx } from "./deskUi";

const DeskWorkspace: React.FC<{
  desk: DeskApi;
  scope: "SCHOOL" | "PLATFORM";
  quick?: Array<{ key: keyof CaseFilter; value: string; label: string }>;
  schools?: Array<{ tid: number | null; name: string }>;
  initialFilter?: CaseFilter;
  onChanged?: () => void;
  filterKey?: string;
}> = ({ desk, scope, quick, schools, initialFilter, onChanged, filterKey }) => {
  const [params, setParams] = useSearchParams();
  const selected = Number(params.get("case")) || null;
  const [filter, setFilter] = useState<CaseFilter>(initialFilter ?? { status: "open" });
  const [cases, setCases] = useState<CaseRowView[] | null>(null);
  const [restricted, setRestricted] = useState(0);
  const [categories, setCategories] = useState<Array<{ key: string; label: string }>>();
  const seq = useRef(0);

  // A tile in the page header can set the filter from outside.
  useEffect(() => {
    if (initialFilter) setFilter(initialFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const out = await desk.cases(filter);
      if (n !== seq.current) return;
      setCases(out.cases);
      setRestricted(out.restricted);
    } catch {
      if (n === seq.current) setCases((c) => c ?? []);
    }
  }, [desk, filter]);

  useEffect(() => {
    setCases(null);
    const t = window.setTimeout(() => void load(), filter.q ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [load, filter.q]);

  useEffect(() => {
    const tick = window.setInterval(() => document.visibilityState === "visible" && void load(), 60_000);
    const back = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", back);
    return () => (window.clearInterval(tick), document.removeEventListener("visibilitychange", back));
  }, [load]);

  useEffect(() => {
    publicDesk
      .config()
      .then((c) => setCategories(c.categories.map(({ key, label }) => ({ key, label }))))
      .catch(() => undefined);
  }, []);

  const select = (id: number | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("case", String(id));
    else next.delete("case");
    setParams(next, { replace: !id });
  };
  const changed = () => {
    void load();
    onChanged?.();
  };

  return (
    <div className={cx(card, "grid h-[calc(100dvh-15rem)] min-h-[520px] overflow-hidden lg:grid-cols-[360px_minmax(0,1fr)]")}>
      <div className={cx("min-h-0 border-slate-100 dark:border-gray-700/40 lg:border-r", selected ? "hidden lg:block" : "block")}>
        <CaseList cases={cases} filter={filter} setFilter={setFilter} selected={selected} onSelect={select} scope={scope} restricted={restricted} quick={quick} schools={schools} />
      </div>
      <div className={cx("min-h-0", selected ? "block" : "hidden lg:block")}>
        {selected ? (
          <CaseDetail key={selected} desk={desk} scope={scope} id={selected} categories={categories} onBack={() => select(null)} onChanged={changed} onOpen={select} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500 dark:text-gray-400">
            <MousePointerClick className="h-8 w-8 text-slate-300 dark:text-gray-600" aria-hidden />
            Pick a case to read it and reply.
          </div>
        )}
      </div>
    </div>
  );
};

export default DeskWorkspace;
