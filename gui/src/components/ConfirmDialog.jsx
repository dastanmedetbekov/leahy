import React, { useEffect } from "react";
import { AlertTriangle, HelpCircle, X } from "lucide-react";
import { useI18n } from "../i18n";

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  variant = "danger", // danger | primary
  alertOnly = false,
  onConfirm,
  onCancel,
}) {
  const { t } = useI18n();

  const isDanger = variant === "danger";

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        onCancel?.();
      } else if (e.key === "Enter" && !isDanger && document.activeElement?.tagName !== "BUTTON") {
        onConfirm?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, isDanger, onConfirm, onCancel]);

  if (!open) return null;
  const resolvedTitle = title || t("dialog.confirmTitle");
  const resolvedMessage = message || t("dialog.confirmMessage");
  const resolvedConfirm = confirmLabel || t("common.confirm");
  const resolvedCancel = cancelLabel || t("common.cancel");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-fade-in"
      style={{ backgroundColor: "var(--leahe-scrim)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={() => onCancel?.()}
    >
      <div
        className="w-full max-w-md leahe-card-elevated p-5 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
              style={{
                backgroundColor: isDanger ? "var(--leahe-warm-soft)" : "var(--leahe-accent-soft)",
                color: isDanger ? "var(--leahe-warm)" : "var(--leahe-accent)",
              }}
            >
              {isDanger ? <AlertTriangle className="w-5 h-5" /> : <HelpCircle className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h3 id="confirm-dialog-title" className="text-sm font-bold leahe-text truncate">
                {resolvedTitle}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onCancel?.()}
            aria-label={t("dialog.closeDialog")}
            className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 p-2 rounded-xl leahe-muted hover:opacity-80 transition flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed leahe-muted">{resolvedMessage}</p>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
          {!alertOnly && (
            <button
              type="button"
              onClick={() => onCancel?.()}
              className="min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-xl text-xs font-medium leahe-btn-secondary"
            >
              {resolvedCancel}
            </button>
          )}
          <button
            type="button"
            onClick={() => onConfirm?.()}
            className={`min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold ${
              isDanger ? "leahe-btn-warm" : "leahe-btn-primary"
            }`}
          >
            {resolvedConfirm}
          </button>
        </div>
      </div>
    </div>
  );
}
