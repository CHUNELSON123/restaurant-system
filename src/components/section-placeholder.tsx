import { PageHeader } from "@/components/page-header";
import { useI18n, type MessageKey } from "@/lib/i18n";

export function SectionPlaceholder({
  titleKey,
  descriptionKey,
}: {
  titleKey: MessageKey;
  descriptionKey: MessageKey;
}) {
  const { t } = useI18n();
  return (
    <>
      <PageHeader title={t(titleKey)} description={t(descriptionKey)} />
      <div className="rounded-lg border border-dashed border-border bg-card p-8 text-sm text-muted-foreground">
        {t("section.notBuilt")}
      </div>
    </>
  );
}
