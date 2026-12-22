import React from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import { useI18n } from "../i18n";

export default function ToastBanner({ notification, onDismiss }) {
  const { t } = useI18n();
  if (!notification) return null;

  const text = typeof notification === "string" ? notification : notification.message;
  const tone = typeof notification === "string" ? "success" : notification.tone || "success";

  const isError = tone === "error";
  const Icon = isError ? AlertCircle : tone === "info" ? Info : CheckCircle2;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        top: "calc(1rem + var(--leahe-inset-top, env(safe-area-inset-top, 0px)))",
        backgroundColor: "var(--leahe-surface)",
        borderColor: isError ? "var(--leahe-warm-border)" : "var(--leahe-accent-border)",
        boxShadow: "var(--leahe-shadow-elevated)",
        color: "var(--leahe-text)",
      }}
      className="fixed right-4 left-4 sm:left-auto sm:max-w-md z-50 flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border backdrop-blur-md animate-fade-in"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
          style={{
            backgroundColor: isError ? "var(--leahe-warm-soft)" : "var(--leahe-accent-soft)",
            color: isError ? "var(--leahe-warm)" : "var(--leahe-accent)",
          }}
        >
          <Icon className="w-4 h-4" />
        </span>
        <span className="text-xs font-medium leading-snug break-words">{text}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t("toast.dismiss")}
        className="p-1.5 rounded-lg leahe-muted hover:opacity-80 transition shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
