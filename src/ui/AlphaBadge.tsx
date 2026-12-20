import { useT } from "@/i18n";

/** Marks a feature still in alpha: new, and may change. */
export function AlphaBadge({ testId }: { testId?: string }) {
  const t = useT();
  return (
    <span
      className="badge badge-xs badge-warning"
      title={t("Alpha: new, and may change")}
      data-testid={testId}
    >
      α
    </span>
  );
}
