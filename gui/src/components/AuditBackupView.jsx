import React, { useState, useEffect } from "react";
import { ShieldCheck, Download, Upload, Trash2, FileText } from "lucide-react";
import { fetchVerifyAudit, fetchBackup, fetchMarkdownExport, restoreBackup } from "../api";
import { useI18n } from "../i18n";

function triggerDownload(filename, mimeType, content) {
  if (typeof window !== "undefined" && typeof window.LeaheAndroid?.exportFile === "function") {
    window.LeaheAndroid.exportFile(filename, mimeType, content);
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AuditBackupView({
  showNotification,
  onConfirm,
  refreshKey = 0,
  onRefresh,
  onClearAllData,
  onSelectEntry,
  embedded = false,
}) {
  const { t, translateEmotion, formatApiError } = useI18n();
  const [audit, setAudit] = useState(null);
  const [selectedAuditTab, setSelectedAuditTab] = useState("overview");

  useEffect(() => {
    fetchVerifyAudit().then(setAudit).catch(() => {});
  }, [refreshKey]);

  const handleDownloadBackup = async () => {
    try {
      const data = await fetchBackup();
      const filename = `leahe-backup-${new Date().toISOString().slice(0, 10)}.json`;
      triggerDownload(filename, "application/json", JSON.stringify(data, null, 2));
      showNotification(t("audit.backupDownloaded"));
    } catch (err) {
      showNotification(`${t("audit.backupFailed")}: ${formatApiError(err)}`, "error");
    }
  };

  const handleExportMarkdown = async () => {
    try {
      const md = await fetchMarkdownExport();
      const filename = `leahe-cbt-report-${new Date().toISOString().slice(0, 10)}.md`;
      triggerDownload(filename, "text/markdown; charset=utf-8", md);
      showNotification(t("audit.markdownExported"));
    } catch (err) {
      showNotification(`${t("audit.exportFailed")}: ${formatApiError(err)}`, "error");
    }
  };

  const handleRestoreFile = async (e) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const json = JSON.parse(ev.target.result);
        const totalCount =
          (Array.isArray(json?.entries) ? json.entries.length : 0) +
          (Array.isArray(json?.experiments) ? json.experiments.length : 0) +
          (Array.isArray(json?.tasks) ? json.tasks.length : 0) +
          (Array.isArray(json?.ladders) ? json.ladders.length : 0) +
          (Array.isArray(json?.actions) ? json.actions.length : 0) +
          (Array.isArray(json?.das_assessments) ? json.das_assessments.length : 0);
        const runRestore = async () => {
          try {
            await restoreBackup(json);
            showNotification(t("audit.restoredSuccess"));
            onRefresh();
            fetchVerifyAudit().then(setAudit).catch(() => {});
          } catch (err) {
            showNotification(`${t("audit.restoreFailed")}: ${formatApiError(err)}`, "error");
          }
        };
        if (onConfirm) {
          onConfirm({
            title: t("audit.restoreConfirmTitle"),
            message: t("audit.restoreConfirmMessage", { count: totalCount }),
            confirmLabel: t("audit.restoreConfirmBtn"),
            variant: "primary",
            onConfirm: runRestore,
          });
        } else {
          await runRestore();
        }
      } catch (err) {
        showNotification(`${t("audit.restoreFailed")}: ${formatApiError(err)}`, "error");
      } finally {
        inputEl.value = "";
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className={embedded ? "space-y-5 min-w-0" : "max-w-4xl mx-auto space-y-5 min-w-0"}>
      {/* Pattern Audit Card */}
      <div className="leahe-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-xs sm:text-sm font-bold leahe-text flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 leahe-sage-text shrink-0" />
            {t("audit.title")}
          </h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedAuditTab("overview")}
              className={`min-h-[44px] md:min-h-[34px] px-3.5 py-1 rounded-xl text-xs font-semibold ${
                selectedAuditTab === "overview" ? "leahe-btn-primary" : "leahe-btn-secondary"
              }`}
            >
              {t("audit.overview")}
            </button>
            <button
              type="button"
              onClick={() => setSelectedAuditTab("unresolved")}
              className={`min-h-[44px] md:min-h-[34px] px-3.5 py-1 rounded-xl text-xs font-semibold ${
                selectedAuditTab === "unresolved" ? "leahe-btn-warm" : "leahe-btn-secondary"
              }`}
            >
              {t("audit.unresolved", { count: audit?.unresolved_count || 0 })}
            </button>
            <button
              type="button"
              onClick={() => setSelectedAuditTab("severe")}
              className={`min-h-[44px] md:min-h-[34px] px-3.5 py-1 rounded-xl text-xs font-semibold ${
                selectedAuditTab === "severe" ? "leahe-btn-warm" : "leahe-btn-secondary"
              }`}
            >
              {t("audit.severe", { count: audit?.severe_count || 0 })}
            </button>
          </div>
        </div>

        {selectedAuditTab === "overview" &&
          (audit ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 leahe-card-recessed">
                <span className="leahe-muted">{t("audit.totalEntries")}</span>
                <div className="text-lg font-bold leahe-text mt-1">{audit.total_entries}</div>
              </div>
              <div className="p-3.5 leahe-card-recessed">
                <span className="leahe-muted">{t("audit.cbtRecords")}</span>
                <div className="text-lg font-bold leahe-sage-text mt-1">{audit.cbt_count}</div>
              </div>
              <div className="p-3.5 leahe-card-recessed">
                <span className="leahe-muted">{t("audit.unresolvedMood")}</span>
                <div className="text-lg font-bold leahe-warm-text mt-1">{audit.unresolved_count}</div>
              </div>
              <div className="p-3.5 leahe-card-recessed">
                <span className="leahe-muted">{t("audit.severeEpisodes")}</span>
                <div className="text-lg font-bold leahe-warm-text mt-1">{audit.severe_count}</div>
              </div>
            </div>
          ) : (
            <p className="text-xs leahe-muted">{t("audit.loadingAudit")}</p>
          ))}

        {selectedAuditTab === "unresolved" && (
          <div className="space-y-2">
            {!audit?.unresolved || audit.unresolved.length === 0 ? (
              <p className="text-xs leahe-sage-text italic">{t("audit.noUnresolved")}</p>
            ) : (
              audit.unresolved.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onSelectEntry(entry)}
                  style={{ borderColor: "var(--leahe-warm-border)" }}
                  className="w-full text-left p-3.5 rounded-2xl leahe-recessed border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:opacity-95 transition"
                >
                  <div className="min-w-0">
                    <div className="font-semibold leahe-text truncate">
                      "{entry.automatic_thought || entry.situation}"
                    </div>
                    <div className="text-[11px] leahe-muted mt-0.5">
                      {t("audit.moodStayedAt", {
                        initial: entry.initial_mood,
                        final: entry.final_mood ?? t("common.na"),
                      })}
                    </div>
                  </div>
                  <span className="text-[11px] leahe-warm-text font-medium shrink-0">
                    {t("audit.reviewReframe")}
                  </span>
                </button>
              ))
            )}
          </div>
        )}

        {selectedAuditTab === "severe" && (
          <div className="space-y-2">
            {!audit?.severe_entries || audit.severe_entries.length === 0 ? (
              <p className="text-xs leahe-sage-text italic">{t("audit.noSevere")}</p>
            ) : (
              audit.severe_entries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onSelectEntry(entry)}
                  style={{ borderColor: "var(--leahe-warm-border)" }}
                  className="w-full text-left p-3.5 rounded-2xl leahe-recessed border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:opacity-95 transition"
                >
                  <div className="min-w-0">
                    <div className="font-semibold leahe-text truncate">
                      "{entry.automatic_thought || entry.situation}"
                    </div>
                    <div className="text-[11px] leahe-muted mt-0.5">
                      {t("audit.initialDistress", {
                        mood: entry.initial_mood,
                        emotion: translateEmotion(entry.primary_emotion),
                      })}
                    </div>
                  </div>
                  <span className="text-[11px] leahe-warm-text font-medium shrink-0">
                    {t("audit.inspect")}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Backup & Restore */}
      <div className="leahe-card p-5 sm:p-6 space-y-4">
        <h3 className="text-xs sm:text-sm font-bold leahe-text flex items-center gap-2">
          <Download className="w-4 h-4 leahe-sage-text shrink-0" />
          {t("audit.backupTitle")}
        </h3>
        <p className="text-xs leahe-muted leading-relaxed">{t("audit.backupDesc")}</p>

        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="min-h-[44px] md:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-xl leahe-btn-primary flex items-center gap-2"
          >
            <Download className="w-3.5 h-3.5" />
            {t("audit.downloadBackup")}
          </button>

          <button
            type="button"
            onClick={handleExportMarkdown}
            className="min-h-[44px] md:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-xl leahe-btn-secondary flex items-center gap-2"
          >
            <FileText className="w-3.5 h-3.5 leahe-sage-text" />
            {t("audit.exportMarkdown")}
          </button>

          <label className="min-h-[44px] md:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-xl leahe-btn-secondary flex items-center gap-2 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{t("audit.restoreFile")}</span>
            <input type="file" accept=".json" onChange={handleRestoreFile} className="hidden" />
          </label>

          <button
            type="button"
            onClick={onClearAllData}
            className="min-h-[44px] md:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-xl leahe-pill-warm hover:opacity-90 transition flex items-center gap-2 sm:ml-auto"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t("audit.resetAllData")}
          </button>
        </div>
      </div>
    </div>
  );
}
