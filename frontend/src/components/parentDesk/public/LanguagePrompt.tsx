/**
 * First visit: ask the parent which language to use, in both languages, so
 * nobody has to find the small EN | RW switch. Shown once per device; closing
 * it keeps the language we guessed and does not ask again.
 */
import React, { useRef } from "react";
import { Check } from "lucide-react";
import Sheet from "./Sheet";
import { cx } from "./ui";
import { TEXT, useDeskText, type Lang } from "./i18n";

const OPTIONS: { lang: Lang; hint: string }[] = [
  { lang: "rw", hint: "Komeza mu Kinyarwanda" },
  { lang: "en", hint: "Continue in English" },
];

const LanguagePrompt: React.FC = () => {
  const { lang, setLang, chosen } = useDeskText();
  const current = useRef<HTMLButtonElement>(null);
  return (
    <Sheet
      open={!chosen}
      onClose={() => setLang(lang)}
      title="Hitamo ururimi · Choose your language"
      subtitle="Ushobora kuruhindura igihe cyose · You can change it any time"
      closeLabel={lang === "rw" ? "Funga" : "Close"}
      initialFocus={current}
    >
      <div role="radiogroup" aria-label="Hitamo ururimi · Choose your language" className="grid gap-3 pb-1 sm:grid-cols-2">
        {OPTIONS.map((o) => {
          const on = o.lang === lang;
          return (
            <button
              key={o.lang}
              type="button"
              role="radio"
              aria-checked={on}
              lang={o.lang}
              ref={on ? current : undefined}
              onClick={() => setLang(o.lang)}
              className={cx(
                "flex min-h-[64px] items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                on
                  ? "border-blue-600 bg-blue-50 dark:border-blue-500 dark:bg-blue-500/10"
                  : "border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 dark:border-gray-700 dark:hover:bg-gray-800",
              )}
            >
              <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-bold", on ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700 dark:bg-gray-800 dark:text-gray-200")}>
                {TEXT[o.lang].langShort}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-slate-900 dark:text-white">{TEXT[o.lang].lang}</span>
                <span className="block text-sm text-slate-500 dark:text-gray-400">{o.hint}</span>
              </span>
              {on && <Check className="h-5 w-5 shrink-0 text-blue-600" aria-hidden />}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
};

export default LanguagePrompt;
