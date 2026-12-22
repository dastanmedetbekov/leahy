import React, { useEffect } from "react";
import {
  FileText,
  BookMarked,
  Compass,
  Grid,
  BarChart3,
  Wind,
  Settings,
  MoreHorizontal,
  X,
  NotebookPen,
  Target,
  ClipboardCheck,
  BookOpen,
  Feather,
} from "lucide-react";
import { useI18n } from "../i18n";

function NavItem({ active, onClick, icon, label, badge }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={
        active
          ? {
              backgroundColor: "var(--leahe-accent-soft)",
              color: "var(--leahe-accent)",
            }
          : undefined
      }
      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-left transition min-w-0 ${
        active ? "font-semibold" : "leahe-muted hover:bg-[var(--leahe-recessed)]"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className="shrink-0"
          style={active ? { color: "var(--leahe-accent)" } : undefined}
        >
          {icon}
        </span>
        <span className={`text-[13px] truncate ${active ? "" : "leahe-text"}`}>{label}</span>
      </div>
      {badge !== null && badge !== undefined && (
        <span className="text-[11px] leahe-subtle font-mono shrink-0">{badge}</span>
      )}
    </button>
  );
}

export function DesktopSidebar({ activeTab, onNavigate, entriesCount }) {
  const { t } = useI18n();

  const isToolsActive = ["toolkit", "behavioral", "das", "guides", "notes"].includes(activeTab);

  return (
    <aside className="hidden lg:flex w-56 border-r leahe-canvas leahe-border flex-col justify-between shrink-0 select-none">
      <div className="flex flex-col min-h-0 flex-1">
        {/* Quiet Serif Wordmark */}
        <div className="px-5 pt-6 pb-5 flex items-center gap-2.5 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: "var(--leahe-accent)" }}
          />
          <h1 className="leahe-serif font-semibold text-xl tracking-tight leahe-text truncate">
            {t("common.appName")}
          </h1>
        </div>

        {/* 5 Quiet Primary Links */}
        <nav className="px-3 space-y-1 overflow-y-auto flex-1">
          <NavItem
            active={activeTab === "journal"}
            onClick={() => onNavigate("journal")}
            icon={<FileText className="w-4 h-4" />}
            label={t("nav.today")}
          />
          <NavItem
            active={activeTab === "history"}
            onClick={() => onNavigate("history")}
            icon={<BookMarked className="w-4 h-4" />}
            label={t("nav.journal")}
            badge={entriesCount > 0 ? entriesCount : null}
          />
          <NavItem
            active={activeTab === "studios"}
            onClick={() => onNavigate("studios", "5col")}
            icon={<Feather className="w-4 h-4" />}
            label={t("nav.studios")}
          />
          <NavItem
            active={isToolsActive}
            onClick={() => onNavigate("toolkit")}
            icon={<Grid className="w-4 h-4" />}
            label={t("nav.toolkit")}
          />
          <NavItem
            active={activeTab === "stats"}
            onClick={() => onNavigate("stats")}
            icon={<BarChart3 className="w-4 h-4" />}
            label={t("nav.stats")}
          />
        </nav>
      </div>

      {/* Quiet Utility Footer (SOS + Settings) */}
      <div className="px-3 py-4 border-t leahe-border space-y-1">
        <button
          type="button"
          onClick={() => onNavigate("tools")}
          style={
            activeTab === "tools"
              ? {
                  backgroundColor: "var(--leahe-warm-soft)",
                  color: "var(--leahe-warm)",
                }
              : undefined
          }
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left transition min-w-0 ${
            activeTab === "tools"
              ? "font-semibold"
              : "leahe-muted hover:bg-[var(--leahe-recessed)]"
          }`}
        >
          <Wind
            className="w-4 h-4 shrink-0"
            style={{ color: activeTab === "tools" ? "var(--leahe-warm)" : undefined }}
          />
          <span className="text-[13px] truncate">{t("nav.tools")}</span>
        </button>

        <NavItem
          active={activeTab === "settings"}
          onClick={() => onNavigate("settings", "general")}
          icon={<Settings className="w-4 h-4" />}
          label={t("nav.settings")}
        />
      </div>
    </aside>
  );
}

export function TopBar({ activeTab, onNewThoughtRecord }) {
  const { t } = useI18n();

  const mobileTitle = t(`topBar.mobileTitles.${activeTab}`, t("common.appName"));
  const desktopTitle = t(`topBar.titles.${activeTab}`, t("common.appName"));

  return (
    <header className="leahe-safe-top border-b leahe-canvas leahe-border shrink-0 z-20">
      <div className="h-12 px-4 sm:px-6 flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="lg:hidden w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: "var(--leahe-accent)" }}
          />
          <span className="lg:hidden leahe-serif text-base font-semibold leahe-text truncate">
            {mobileTitle}
          </span>
          <span className="hidden lg:inline text-[13px] font-medium leahe-muted truncate">
            {desktopTitle}
          </span>
        </div>

        {activeTab !== "studios" && (
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onNewThoughtRecord}
              className="min-h-[38px] md:min-h-[32px] px-3 py-1 text-xs font-medium rounded-lg leahe-btn-secondary flex items-center gap-1.5 shrink-0"
            >
              <Feather className="w-3.5 h-3.5 shrink-0 leahe-sage-text" />
              <span className="whitespace-nowrap">{t("topBar.newCheckinCta")}</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

export function MobileBottomNav({ activeTab, moreOpen, onNavigate, onOpenMore }) {
  const { t } = useI18n();

  const isMoreTabActive =
    moreOpen || ["toolkit", "notes", "behavioral", "stats", "tools", "das", "guides"].includes(activeTab);

  const items = [
    {
      id: "journal",
      label: t("mobileNav.today"),
      icon: FileText,
      active: !moreOpen && activeTab === "journal",
    },
    {
      id: "history",
      label: t("mobileNav.history"),
      icon: BookMarked,
      active: !moreOpen && activeTab === "history",
    },
    {
      id: "studios",
      label: t("mobileNav.checkin"),
      icon: Feather,
      active: !moreOpen && activeTab === "studios",
    },
    {
      id: "settings",
      label: t("mobileNav.settings"),
      icon: Settings,
      active: !moreOpen && activeTab === "settings",
    },
  ];

  return (
    <nav
      aria-label={t("mobileNav.ariaLabel")}
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t leahe-surface leahe-border leahe-safe-bottom backdrop-blur-md"
    >
      <div className="grid grid-cols-5 gap-1 px-1.5 py-1">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              style={
                item.active
                  ? {
                      backgroundColor: "var(--leahe-accent-soft)",
                      color: "var(--leahe-accent)",
                    }
                  : undefined
              }
              className={`min-h-[44px] py-1.5 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition min-w-0 ${
                item.active ? "font-semibold" : "leahe-muted"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-full leading-tight">{item.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={onOpenMore}
          aria-expanded={moreOpen}
          style={
            isMoreTabActive
              ? {
                  backgroundColor: "var(--leahe-accent-soft)",
                  color: "var(--leahe-accent)",
                }
              : undefined
          }
          className={`min-h-[44px] py-1.5 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition min-w-0 ${
            isMoreTabActive ? "font-semibold" : "leahe-muted"
          }`}
        >
          <MoreHorizontal className="w-4 h-4 shrink-0" />
          <span className="truncate max-w-full leading-tight">{t("mobileNav.more")}</span>
        </button>
      </div>
    </nav>
  );
}

export function MoreSheet({ open, activeTab, onClose, onSelectView }) {
  const { t } = useI18n();

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const menuItems = [
    {
      id: "toolkit",
      label: t("moreSheet.toolkitTitle"),
      desc: t("moreSheet.toolkitDesc"),
      icon: Compass,
      tone: "sage",
    },
    {
      id: "notes",
      label: t("moreSheet.notesTitle"),
      desc: t("moreSheet.notesDesc"),
      icon: NotebookPen,
      tone: "sage",
    },
    {
      id: "behavioral",
      label: t("moreSheet.behavioralTitle"),
      desc: t("moreSheet.behavioralDesc"),
      icon: Target,
      tone: "warm",
    },
    {
      id: "stats",
      label: t("moreSheet.statsTitle"),
      desc: t("moreSheet.statsDesc"),
      icon: BarChart3,
      tone: "sage",
    },
    {
      id: "tools",
      label: t("moreSheet.toolsTitle"),
      desc: t("moreSheet.toolsDesc"),
      icon: Wind,
      tone: "warm",
    },
    {
      id: "das",
      label: t("moreSheet.dasTitle"),
      desc: t("moreSheet.dasDesc"),
      icon: ClipboardCheck,
      tone: "warm",
    },
    {
      id: "guides",
      label: t("moreSheet.guidesTitle"),
      desc: t("moreSheet.guidesDesc"),
      icon: BookOpen,
      tone: "sage",
    },
  ];

  return (
    <div
      className="lg:hidden fixed inset-0 z-40 backdrop-blur-xs flex items-end"
      style={{ backgroundColor: "var(--leahe-scrim)" }}
      role="dialog"
      aria-modal="true"
      aria-label={t("moreSheet.title")}
      onClick={onClose}
    >
      <div
        className="w-full rounded-t-3xl leahe-surface p-4 leahe-safe-sheet-bottom space-y-4 animate-slide-up max-h-[85vh] overflow-y-auto"
        style={{ boxShadow: "var(--leahe-shadow-elevated)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-2.5 border-b leahe-border">
          <div className="min-w-0">
            <h2 className="leahe-serif text-base font-semibold leahe-text truncate">
              {t("moreSheet.title")}
            </h2>
            <p className="text-xs leahe-muted truncate">{t("moreSheet.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("moreSheet.closeLabel")}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center leahe-muted hover:opacity-80 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const isWarm = item.tone === "warm";
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectView(item.id);
                }}
                style={
                  isActive
                    ? {
                        backgroundColor: "var(--leahe-accent-soft)",
                        border: "1px solid var(--leahe-accent-border)",
                      }
                    : undefined
                }
                className={`min-h-[56px] p-3.5 rounded-xl text-left flex items-center gap-3 transition min-w-0 ${
                  isActive ? "" : "leahe-card-recessed hover:opacity-95"
                }`}
              >
                <div
                  className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: isWarm ? "var(--leahe-warm-soft)" : "var(--leahe-accent-soft)",
                    color: isWarm ? "var(--leahe-warm)" : "var(--leahe-accent)",
                  }}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold leahe-text truncate">{item.label}</div>
                  <div className="text-[11px] leahe-muted truncate">{item.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
