import React from "react";
import { Settings, Globe, Sun, Moon, FolderSync, ShieldCheck, Check } from "lucide-react";
import { useI18n } from "../i18n";
import SyncCenterView from "./SyncCenterView";
import AuditBackupView from "./AuditBackupView";

export default function SettingsView({
  subTab = "general",
  setSubTab,
  theme,
  onChangeTheme,
  status,
  showNotification,
  onConfirm,
  auditRefreshKey = 0,
  onRefreshData,
  onClearAllData,
  onSelectEntry,
}) {
  const { lang, setLang, t } = useI18n();
  const activeSub = ["general", "sync", "audit"].includes(subTab) ? subTab : "general";

  const tabs = [
    { id: "general", label: t("settings.tabs.general"), icon: Settings },
    { id: "sync", label: t("settings.tabs.sync"), icon: FolderSync },
    { id: "audit", label: t("settings.tabs.audit"), icon: ShieldCheck },
  ];

  const handleLanguageSelect = (nextLang) => {
    setLang(nextLang);
    showNotification(
      nextLang === "ru" ? "Настройки сохранены." : "Preferences saved."
    );
  };

  const handleThemeSelect = (nextTheme) => {
    onChangeTheme?.(nextTheme);
    showNotification(t("settings.general.preferencesSaved"));
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5 min-w-0">
      {/* Settings Header & Sub-Tabs */}
      <div className="leahe-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold leahe-text flex items-center gap-2">
              <Settings className="w-4 h-4 leahe-sage-text shrink-0" />
              {t("settings.title")}
            </h2>
            <p className="text-xs leahe-muted mt-0.5">{t("settings.subtitle")}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-1 border-t leahe-border">
          {tabs.map((tabItem) => {
            const Icon = tabItem.icon;
            const active = activeSub === tabItem.id;
            return (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => setSubTab?.(tabItem.id)}
                className={`min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                  active ? "leahe-btn-primary" : "leahe-btn-secondary"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tabItem.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Sub-Tab 1: General (Language, Theme & About) */}
      {activeSub === "general" && (
        <div className="space-y-5 min-w-0">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 min-w-0">
          {/* Language Switcher */}
          <section className="leahe-card p-5 sm:p-6 space-y-4 min-w-0">
            <div>
              <h3 className="text-sm font-bold leahe-text flex items-center gap-2">
                <Globe className="w-4 h-4 leahe-sage-text shrink-0" />
                {t("settings.general.languageTitle")}
              </h3>
              <p className="text-xs leahe-muted mt-1 leading-relaxed">
                {t("settings.general.languageDesc")}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                data-testid="lang-option-en"
                onClick={() => handleLanguageSelect("en")}
                style={
                  lang === "en"
                    ? {
                        backgroundColor: "var(--leahe-accent-soft)",
                        border: "1px solid var(--leahe-accent-border)",
                      }
                    : undefined
                }
                className={`min-h-[56px] p-3.5 rounded-2xl text-left flex items-center justify-between gap-2 transition ${
                  lang === "en" ? "" : "leahe-card-recessed hover:opacity-95"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold leahe-text">{t("settings.general.english")}</div>
                  <div className="text-[11px] leahe-muted truncate">
                    {t("settings.general.englishSub")}
                  </div>
                </div>
                {lang === "en" && <Check className="w-4 h-4 leahe-sage-text shrink-0" />}
              </button>

              <button
                type="button"
                data-testid="lang-option-ru"
                onClick={() => handleLanguageSelect("ru")}
                style={
                  lang === "ru"
                    ? {
                        backgroundColor: "var(--leahe-accent-soft)",
                        border: "1px solid var(--leahe-accent-border)",
                      }
                    : undefined
                }
                className={`min-h-[56px] p-3.5 rounded-2xl text-left flex items-center justify-between gap-2 transition ${
                  lang === "ru" ? "" : "leahe-card-recessed hover:opacity-95"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold leahe-text">{t("settings.general.russian")}</div>
                  <div className="text-[11px] leahe-muted truncate">
                    {t("settings.general.russianSub")}
                  </div>
                </div>
                {lang === "ru" && <Check className="w-4 h-4 leahe-sage-text shrink-0" />}
              </button>
            </div>
          </section>

          {/* Theme Switcher */}
          <section className="leahe-card p-5 sm:p-6 space-y-4 min-w-0">
            <div>
              <h3 className="text-sm font-bold leahe-text flex items-center gap-2">
                {theme === "light" ? (
                  <Sun className="w-4 h-4 leahe-warm-text shrink-0" />
                ) : (
                  <Moon className="w-4 h-4 leahe-sage-text shrink-0" />
                )}
                {t("settings.general.themeTitle")}
              </h3>
              <p className="text-xs leahe-muted mt-1 leading-relaxed">
                {t("settings.general.themeDesc")}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                data-testid="theme-option-light"
                onClick={() => handleThemeSelect("light")}
                style={
                  theme === "light"
                    ? {
                        backgroundColor: "var(--leahe-warm-soft)",
                        border: "1px solid var(--leahe-warm-border)",
                      }
                    : undefined
                }
                className={`min-h-[56px] p-3.5 rounded-2xl text-left flex items-center justify-between gap-2 transition ${
                  theme === "light" ? "" : "leahe-card-recessed hover:opacity-95"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold leahe-text flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5 leahe-warm-text shrink-0" />
                    <span className="truncate">{t("settings.general.lightLabel")}</span>
                  </div>
                  <div className="text-[11px] leahe-muted line-clamp-2 mt-0.5">
                    {t("settings.general.lightDesc")}
                  </div>
                </div>
                {theme === "light" && <Check className="w-4 h-4 leahe-warm-text shrink-0" />}
              </button>

              <button
                type="button"
                data-testid="theme-option-dark"
                onClick={() => handleThemeSelect("dark")}
                style={
                  theme === "dark"
                    ? {
                        backgroundColor: "var(--leahe-accent-soft)",
                        border: "1px solid var(--leahe-accent-border)",
                      }
                    : undefined
                }
                className={`min-h-[56px] p-3.5 rounded-2xl text-left flex items-center justify-between gap-2 transition ${
                  theme === "dark" ? "" : "leahe-card-recessed hover:opacity-95"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold leahe-text flex items-center gap-1.5">
                    <Moon className="w-3.5 h-3.5 leahe-sage-text shrink-0" />
                    <span className="truncate">{t("settings.general.darkLabel")}</span>
                  </div>
                  <div className="text-[11px] leahe-muted line-clamp-2 mt-0.5">
                    {t("settings.general.darkDesc")}
                  </div>
                </div>
                {theme === "dark" && <Check className="w-4 h-4 leahe-sage-text shrink-0" />}
              </button>
            </div>
          </section>
          </div>

          {/* About / Version Strip */}
          <section className="leahe-card p-5 space-y-3 min-w-0">
            <h3 className="text-xs font-bold uppercase tracking-wider leahe-subtle">
              {t("settings.general.aboutTitle")}
            </h3>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="p-3 leahe-card-recessed min-w-0">
                <div className="text-[11px] leahe-muted">{t("settings.general.versionLabel")}</div>
                <div className="font-mono font-semibold leahe-sage-text mt-0.5 truncate">
                  v{status?.version || "1.0.5"}
                </div>
              </div>
              <div className="p-3 leahe-card-recessed min-w-0">
                <div className="text-[11px] leahe-muted">{t("settings.general.platformLabel")}</div>
                <div className="font-mono font-semibold leahe-text mt-0.5 truncate">
                  {status?.platform || "local"}
                </div>
              </div>
              <div className="p-3 leahe-card-recessed min-w-0">
                <div className="text-[11px] leahe-muted">{t("settings.general.entriesStoredLabel")}</div>
                <div className="font-mono font-semibold leahe-text mt-0.5 truncate">
                  {status?.entries_count ?? 0}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Sub-Tab 2: Git & Sync */}
      {activeSub === "sync" && (
        <SyncCenterView
          embedded
          status={status}
          showNotification={showNotification}
          onRefreshData={onRefreshData}
        />
      )}

      {/* Sub-Tab 3: Audit & Backup */}
      {activeSub === "audit" && (
        <AuditBackupView
          embedded
          showNotification={showNotification}
          onConfirm={onConfirm}
          refreshKey={auditRefreshKey}
          onRefresh={onRefreshData}
          onClearAllData={onClearAllData}
          onSelectEntry={onSelectEntry}
        />
      )}
    </div>
  );
}
