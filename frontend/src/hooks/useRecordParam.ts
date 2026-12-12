import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * A record named in the URL (`/users?user=42`), the way universal search and
 * shared links open one item on a list page. Returns its id (or null) and a
 * function that drops the parameter again -- call it when the item closes,
 * so going back or reloading does not reopen it.
 */
export function useRecordParam(name: string): [number | null, () => void] {
  const [params, setParams] = useSearchParams();
  const raw = Number(params.get(name));
  const id = Number.isInteger(raw) && raw > 0 ? raw : null;
  const clear = useCallback(() => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(name);
        return next;
      },
      { replace: true },
    );
  }, [name, setParams]);
  return [id, clear];
}

/** A plain text parameter (`?q=`, `?tab=`), read once by the page as its starting value. */
export function useTextParam(name: string): string {
  const [params] = useSearchParams();
  return params.get(name) ?? "";
}
