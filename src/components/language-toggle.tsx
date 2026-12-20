import { LANGUAGES, useI18n, type Language } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface Props {
  /** Called after the language changes, e.g. to save it on the employee's profile. */
  onChange?: (lang: Language) => void;
  className?: string;
}

export function LanguageToggle({ onChange, className }: Props) {
  const { lang, setLang, t } = useI18n();
  return (
    <div
      role="group"
      aria-label={t("common.language")}
      className={cn("inline-flex shrink-0 rounded-md border border-border bg-card p-0.5", className)}
    >
      {LANGUAGES.map((code) => (
        <button
          key={code}
          type="button"
          aria-pressed={lang === code}
          onClick={() => {
            if (code === lang) return;
            setLang(code);
            onChange?.(code);
          }}
          className={cn(
            "rounded-sm px-2.5 py-1 text-xs font-semibold uppercase tracking-wide transition-colors",
            lang === code
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {code}
        </button>
      ))}
    </div>
  );
}
