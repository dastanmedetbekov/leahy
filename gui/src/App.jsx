import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  fetchStatus,
  fetchEntries,
  deleteEntry,
  fetchStats,
  fetchDistortions,
  fetchEmotions,
  fetchExperiments,
  fetchTasks,
  fetchLadders,
  fetchActions,
  toggleAction,
  fetchMethods,
  clearAllData,
  fetchLocalSettings,
  saveLocalSettings,
} from "./api";
import { LanguageProvider, useI18n } from "./i18n";
import ConfirmDialog from "./components/ConfirmDialog";
import ToastBanner from "./components/ToastBanner";
import { DesktopSidebar, TopBar, MobileBottomNav, MoreSheet } from "./components/Navigation";
import JournalView from "./components/JournalView";
import JournalHistoryView from "./components/JournalHistoryView";
import EntryDetailDrawer from "./components/EntryDetailDrawer";
import CognitiveStudiosView from "./components/CognitiveStudiosView";
import BehavioralLabView from "./components/BehavioralLabView";
import StatsDashboardView from "./components/StatsDashboardView";
import GroundingView from "./components/GroundingView";
import DasView from "./components/DasView";
import ReferenceGuidesView from "./components/ReferenceGuidesView";
import NotesView from "./components/NotesView";
import SettingsView from "./components/SettingsView";
import ToolsHubView from "./components/ToolsHubView";

function resolveRoute(rawView, rawSub, rawMore) {
  const v = (rawView || "journal").toString().trim().toLowerCase();
  const s = (rawSub || "").toString().trim().toLowerCase();
  const forceMore = rawMore === true || rawMore === "1" || rawMore === "true";

  let tab = "journal";
  let studioSub = null;
  let behavioralSub = null;
  let guidesSub = null;
  let settingsSub = null;
  let moreOpen = forceMore;

  if (v === "mobile_more_sheet" || v === "more") {
    tab = "journal";
    moreOpen = true;
  } else if (v === "journal" || v === "mobile_journal" || v === "today") {
    tab = "journal";
  } else if (v === "history" || v === "archive") {
    tab = "history";
  } else if (
    v === "studios" ||
    v === "studios_5step" ||
    v === "mobile_5step" ||
    v === "5step" ||
    v === "5col" ||
    v === "checkin"
  ) {
    tab = "studios";
    if (s === "3step" || s === "3col") studioSub = "3col";
    else if (s === "decat") studioSub = "decat";
    else if (s === "wins") studioSub = "wins";
    else studioSub = "5col";
  } else if (v === "behavioral" || v === "lab" || v === "behavioral_ladders" || v === "ladders") {
    tab = "behavioral";
    if (v === "behavioral_ladders" || v === "ladders" || s === "ladders") {
      behavioralSub = "ladders";
    } else if (s === "procrastination" || s === "pleasure") {
      behavioralSub = "procrastination";
    } else if (s === "actions") {
      behavioralSub = "actions";
    } else if (s === "experiments") {
      behavioralSub = "experiments";
    } else {
      behavioralSub = "experiments";
    }
  } else if (v === "toolkit" || v === "hub") {
    tab = "toolkit";
  } else if (v === "stats" || v === "analytics" || v === "mobile_stats") {
    tab = "stats";
  } else if (v === "tools" || v === "sos" || v === "sos_breathing" || v === "grounding") {
    tab = "tools";
  } else if (v === "notes") {
    tab = "notes";
  } else if (v === "das") {
    tab = "das";
  } else if (v === "guides" || v === "reference" || v === "distortions" || v === "methods") {
    tab = "guides";
    guidesSub = s === "methods" || v === "methods" ? "methods" : "distortions";
  } else if (v === "settings") {
    tab = "settings";
    if (s === "sync" || s === "sync_center") settingsSub = "sync";
    else if (s === "audit" || s === "backup") settingsSub = "audit";
    else settingsSub = "general";
  } else if (v === "audit" || v === "backup") {
    tab = "settings";
    settingsSub = "audit";
  } else if (v === "sync" || v === "sync_center" || v === "mobile_sync") {
    tab = "settings";
    settingsSub = "sync";
  }

  return {
    viewId: rawView || tab,
    tab,
    studioSub,
    behavioralSub,
    guidesSub,
    settingsSub,
    moreOpen,
  };
}

function getInitialQueryRoute() {
  try {
    const params = new URLSearchParams(window.location.search);
    const hashParams = window.location.hash.startsWith("#")
      ? new URLSearchParams(window.location.hash.slice(1).replace(/^\?/, ""))
      : null;
    const view = params.get("view") || hashParams?.get("view") || "journal";
    const sub = params.get("sub") || hashParams?.get("sub") || "";
    const more = params.get("more") || hashParams?.get("more") || "";
    return resolveRoute(view, sub, more);
  } catch {
    return resolveRoute("journal", "", "");
  }
}

function AppShell() {
  const { t, setLang, formatApiError } = useI18n();
  const initialRoute = useRef(getInitialQueryRoute());

  // Theme (default remains "dark" when unset)
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("leahe_theme") === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "light") {
      root.classList.remove("dark");
      root.classList.add("light");
    } else {
      root.classList.remove("light");
      root.classList.add("dark");
    }
  }, [theme]);

  const handleChangeTheme = useCallback((nextTheme) => {
    const normalized = nextTheme === "light" ? "light" : "dark";
    setTheme(normalized);
    try {
      localStorage.setItem("leahe_theme", normalized);
    } catch {}
    saveLocalSettings({ ui: { theme: normalized } }).catch(() => {});
  }, []);

  // Hydrate language & theme from SQLite local settings if localStorage is unset (e.g. Android ephemeral port)
  useEffect(() => {
    let active = true;
    fetchLocalSettings()
      .then((res) => {
        if (!active || !res?.ui) return;
        let storedLang = null;
        let storedTheme = null;
        try {
          storedLang = localStorage.getItem("leahe_lang");
          storedTheme = localStorage.getItem("leahe_theme");
        } catch {}
        if (!storedLang && (res.ui.language === "ru" || res.ui.language === "en")) {
          setLang(res.ui.language, { persistRemote: false });
        }
        if (!storedTheme && (res.ui.theme === "light" || res.ui.theme === "dark")) {
          setTheme(res.ui.theme);
          try {
            localStorage.setItem("leahe_theme", res.ui.theme);
          } catch {}
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [setLang]);

  // Navigation State
  const [activeTab, setActiveTab] = useState(initialRoute.current.tab);
  const [studioSubTab, setStudioSubTab] = useState(initialRoute.current.studioSub || "5col");
  const [behavioralSubTab, setBehavioralSubTab] = useState(
    initialRoute.current.behavioralSub || "experiments"
  );
  const [guidesSubTab, setGuidesSubTab] = useState(
    initialRoute.current.guidesSub || "distortions"
  );
  const [settingsSubTab, setSettingsSubTab] = useState(
    initialRoute.current.settingsSub || "general"
  );
  const [moreOpen, setMoreOpen] = useState(initialRoute.current.moreOpen);
  const [activeViewTag, setActiveViewTag] = useState(initialRoute.current.viewId);

  // Core Data State
  const [hydrated, setHydrated] = useState(false);
  const [status, setStatus] = useState(null);
  const [stats, setStats] = useState(null);
  const [entries, setEntries] = useState([]);
  const [historyEntries, setHistoryEntries] = useState([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLimit, setHistoryLimit] = useState(50);
  const [auditRefreshKey, setAuditRefreshKey] = useState(0);
  const [distortionsCatalog, setDistortionsCatalog] = useState([]);
  const [emotionsList, setEmotionsList] = useState([]);
  const [methodsList, setMethodsList] = useState([]);
  const [experiments, setExperiments] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [ladders, setLadders] = useState([]);
  const [actions, setActions] = useState([]);

  // Filters & Drawers
  const [searchQuery, setSearchQuery] = useState("");
  const [distortionFilter, setDistortionFilter] = useState("");
  const [selectedEntry, setSelectedEntry] = useState(null);
  const [reflectDraft, setReflectDraft] = useState(null);
  const [notification, setNotification] = useState(null);
  const [confirmState, setConfirmState] = useState({ open: false });

  const toastTimerRef = useRef(null);
  const searchQueryRef = useRef(searchQuery);
  const distortionFilterRef = useRef(distortionFilter);
  const historyLimitRef = useRef(historyLimit);
  const initialHistorySkipRef = useRef(true);

  useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);
  useEffect(() => {
    distortionFilterRef.current = distortionFilter;
  }, [distortionFilter]);
  useEffect(() => {
    historyLimitRef.current = historyLimit;
  }, [historyLimit]);

  const showNotification = useCallback((message, tone = "success") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setNotification({ message, tone });
    toastTimerRef.current = setTimeout(() => setNotification(null), 4000);
  }, []);

  const openConfirm = useCallback(
    (cfg) => {
      setConfirmState({
        open: true,
        title: cfg.title || t("dialog.confirmTitle"),
        message: cfg.message || t("dialog.confirmMessage"),
        confirmLabel: cfg.confirmLabel || t("common.confirm"),
        cancelLabel: cfg.cancelLabel || t("common.cancel"),
        variant: cfg.variant || "danger",
        alertOnly: Boolean(cfg.alertOnly),
        onConfirm: async () => {
          setConfirmState({ open: false });
          await cfg.onConfirm?.();
        },
        onCancel: () => setConfirmState({ open: false }),
      });
    },
    [t]
  );

  const navigate = useCallback((view, sub = "", openMore = undefined) => {
    const resolved = resolveRoute(view, sub, openMore);
    setActiveTab(resolved.tab);
    if (resolved.studioSub) setStudioSubTab(resolved.studioSub);
    if (resolved.behavioralSub) setBehavioralSubTab(resolved.behavioralSub);
    if (resolved.guidesSub) setGuidesSubTab(resolved.guidesSub);
    if (resolved.settingsSub) setSettingsSubTab(resolved.settingsSub);
    setMoreOpen(openMore === undefined ? resolved.moreOpen : Boolean(openMore));
    setSelectedEntry(null);
    setActiveViewTag(
      resolved.moreOpen && (view === "mobile_more_sheet" || view === "more")
        ? "mobile_more_sheet"
        : view || resolved.tab
    );
  }, []);

  // Data Hydration & Reload (decoupled from History search keystrokes)
  const reloadData = useCallback(async () => {
    try {
      const q = searchQueryRef.current;
      const dist = distortionFilterRef.current;
      const lim = historyLimitRef.current;
      const hasFilter = Boolean(q || dist);
      const [st, entAll, entHist, sts, distCat, emo, meth, exp, tsk, lad, act] = await Promise.all([
        fetchStatus().catch(() => null),
        fetchEntries({ limit: 200 }).catch(() => ({ entries: [], total: 0 })),
        hasFilter
          ? fetchEntries({ q, distortion: dist, limit: lim }).catch(() => ({ entries: [], total: 0 }))
          : Promise.resolve(null),
        fetchStats().catch(() => null),
        fetchDistortions().catch(() => []),
        fetchEmotions().catch(() => []),
        fetchMethods().catch(() => []),
        fetchExperiments().catch(() => []),
        fetchTasks().catch(() => []),
        fetchLadders().catch(() => []),
        fetchActions().catch(() => []),
      ]);
      if (st) setStatus(st);
      if (entAll?.entries) {
        setEntries(entAll.entries);
        if (!hasFilter) {
          setHistoryEntries(entAll.entries.slice(0, lim));
          setHistoryTotal(entAll.total ?? entAll.entries.length);
        }
      }
      if (entHist?.entries) {
        setHistoryEntries(entHist.entries);
        setHistoryTotal(entHist.total ?? entHist.entries.length);
      }
      if (sts) setStats(sts);
      if (Array.isArray(distCat)) setDistortionsCatalog(distCat);
      if (emo) setEmotionsList(emo);
      if (Array.isArray(meth)) setMethodsList(meth);
      if (Array.isArray(exp)) setExperiments(exp);
      if (Array.isArray(tsk)) setTasks(tsk);
      if (Array.isArray(lad)) setLadders(lad);
      if (Array.isArray(act)) setActions(act);
      setAuditRefreshKey((k) => k + 1);
    } catch (err) {
      console.error("Failed to load Leahe data", err);
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    window.__LEAHE_READY__ = false;
    reloadData();
  }, [reloadData]);

  // Debounced History-only filtering & pagination (never resets __LEAHE_READY__ or reloads all endpoints)
  useEffect(() => {
    if (initialHistorySkipRef.current) {
      initialHistorySkipRef.current = false;
      return undefined;
    }
    let active = true;
    const timer = setTimeout(() => {
      fetchEntries({ q: searchQuery, distortion: distortionFilter, limit: historyLimit })
        .then((res) => {
          if (!active || !res) return;
          setHistoryEntries(res.entries || []);
          setHistoryTotal(res.total ?? (res.entries || []).length);
        })
        .catch(() => {});
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchQuery, distortionFilter, historyLimit]);

  // Deterministic render-ready & global view-switch hooks for screenshot capture
  useEffect(() => {
    window.__leaheNavigate = (view, sub, openMore) => {
      navigate(view, sub, openMore);
    };
    window.__LEAHE_SET_VIEW__ = (viewId, sub, openMore) => {
      navigate(viewId, sub, openMore);
    };
    return () => {
      delete window.__leaheNavigate;
      delete window.__LEAHE_SET_VIEW__;
    };
  }, [navigate]);

  // Android hardware Back button bridge
  useEffect(() => {
    window.__LEAHE_ON_BACK__ = () => {
      if (confirmState.open) {
        setConfirmState({ open: false });
        return true;
      }
      if (selectedEntry) {
        setSelectedEntry(null);
        return true;
      }
      if (moreOpen) {
        setMoreOpen(false);
        setActiveViewTag(activeTab);
        return true;
      }
      if (activeTab !== "journal") {
        navigate("journal", "", false);
        return true;
      }
      return false;
    };
    return () => {
      delete window.__LEAHE_ON_BACK__;
    };
  }, [confirmState.open, selectedEntry, moreOpen, activeTab, navigate]);

  useEffect(() => {
    if (!hydrated) return undefined;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        window.__LEAHE_ACTIVE_VIEW__ = moreOpen ? "mobile_more_sheet" : activeViewTag || activeTab;
        window.__LEAHE_READY__ = true;
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [
    hydrated,
    activeTab,
    studioSubTab,
    behavioralSubTab,
    guidesSubTab,
    settingsSubTab,
    moreOpen,
    activeViewTag,
  ]);

  const handleClearAllData = () => {
    openConfirm({
      title: t("dialog.clearAllTitle"),
      message: t("dialog.clearAllMessage"),
      confirmLabel: t("dialog.clearAllConfirm"),
      variant: "danger",
      onConfirm: async () => {
        try {
          await clearAllData();
          setSelectedEntry(null);
          showNotification(t("toast.allDataCleared"));
          reloadData();
        } catch (err) {
          showNotification(`${t("toast.clearDataFailed")}: ${formatApiError(err)}`, "error");
        }
      },
    });
  };

  const handleDeleteEntry = (entry) => {
    openConfirm({
      title: t("dialog.deleteEntryTitle"),
      message: t("dialog.deleteEntryMessage"),
      confirmLabel: t("dialog.deleteEntryConfirm"),
      variant: "danger",
      onConfirm: async () => {
        try {
          await deleteEntry(entry.id);
          if (selectedEntry?.id === entry.id) setSelectedEntry(null);
          showNotification(t("toast.entryDeleted"));
          reloadData();
        } catch (err) {
          showNotification(`${t("toast.deleteFailed")}: ${formatApiError(err)}`, "error");
        }
      },
    });
  };

  const handleTogglePendingAction = useCallback(
    async (action) => {
      try {
        await toggleAction(action.id, !action.is_done);
        showNotification(t("journal.actionCompletedToast"));
        reloadData();
      } catch (err) {
        showNotification(`${t("journal.actionToggleFailed")}: ${formatApiError(err)}`, "error");
      }
    },
    [reloadData, showNotification, t, formatApiError]
  );

  const totalEntriesCount = status?.entries_count ?? stats?.total_entries ?? entries.length;
  const pendingActions = actions.filter((a) => !a.is_done);

  return (
    <div className="flex h-screen h-dvh w-screen overflow-hidden leahe-canvas font-sans">
      <ToastBanner notification={notification} onDismiss={() => setNotification(null)} />

      <ConfirmDialog {...confirmState} />

      <DesktopSidebar
        activeTab={activeTab}
        onNavigate={(tab, sub) => navigate(tab, sub, false)}
        entriesCount={totalEntriesCount}
      />

      <main className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        <TopBar
          activeTab={activeTab}
          onNewThoughtRecord={() => {
            setReflectDraft(null);
            navigate("studios", "5col", false);
          }}
        />

        <div className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-8 sm:py-8 leahe-main-scroll min-w-0">
          {activeTab === "journal" && (
            <JournalView
              entriesCount={totalEntriesCount}
              emotions={emotionsList}
              pendingActions={pendingActions}
              onToggleAction={handleTogglePendingAction}
              onOpenActions={() => navigate("behavioral", "actions", false)}
              onUnpackThought={(draft) => {
                setReflectDraft(draft || null);
                navigate("studios", "5col", false);
              }}
              onQuickCheckinSaved={() => {
                showNotification(t("toast.quickCheckinSaved"));
                reloadData();
              }}
              onOpenHistory={() => navigate("history", "", false)}
            />
          )}

          {activeTab === "history" && (
            <JournalHistoryView
              entries={historyEntries}
              totalEntries={historyTotal}
              hasMore={historyEntries.length < historyTotal}
              onLoadMore={() => setHistoryLimit((n) => n + 50)}
              distortions={distortionsCatalog}
              searchQuery={searchQuery}
              setSearchQuery={(v) => {
                setSearchQuery(v);
                setHistoryLimit(50);
              }}
              distortionFilter={distortionFilter}
              setDistortionFilter={(v) => {
                setDistortionFilter(v);
                setHistoryLimit(50);
              }}
              onSelectEntry={(entry) => setSelectedEntry(entry)}
              onRequestDeleteEntry={handleDeleteEntry}
              onWriteFirst={() => navigate("journal", "", false)}
            />
          )}

          {activeTab === "studios" && (
            <CognitiveStudiosView
              subTab={studioSubTab}
              setSubTab={setStudioSubTab}
              distortions={distortionsCatalog}
              emotions={emotionsList}
              entries={entries}
              methods={methodsList}
              initialDraft={reflectDraft}
              onClearDraft={() => setReflectDraft(null)}
              showNotification={showNotification}
              onRecordSaved={(msg) => {
                setReflectDraft(null);
                showNotification(msg || t("toast.recordSaved"));
                reloadData();
                navigate("history", "", false);
              }}
            />
          )}

          {activeTab === "toolkit" && (
            <ToolsHubView onNavigate={(tab, sub) => navigate(tab, sub, false)} />
          )}

          {activeTab === "behavioral" && (
            <BehavioralLabView
              subTab={behavioralSubTab}
              setSubTab={setBehavioralSubTab}
              experiments={experiments}
              tasks={tasks}
              ladders={ladders}
              actions={actions}
              onRefresh={reloadData}
              showNotification={showNotification}
              onConfirm={openConfirm}
            />
          )}

          {activeTab === "stats" && (
            <StatsDashboardView
              stats={stats}
              entries={entries}
              experiments={experiments}
              ladders={ladders}
            />
          )}

          {activeTab === "tools" && (
            <GroundingView
              onUnpackThought={() => {
                setReflectDraft(null);
                navigate("studios", "5col", false);
              }}
            />
          )}

          {activeTab === "notes" && (
            <NotesView
              showNotification={showNotification}
              onConfirm={openConfirm}
              onRefreshData={reloadData}
              emotions={emotionsList}
              distortions={distortionsCatalog}
            />
          )}

          {activeTab === "das" && <DasView showNotification={showNotification} />}

          {activeTab === "guides" && (
            <ReferenceGuidesView
              subTab={guidesSubTab}
              setSubTab={setGuidesSubTab}
              distortions={distortionsCatalog}
              methods={methodsList}
            />
          )}

          {activeTab === "settings" && (
            <SettingsView
              subTab={settingsSubTab}
              setSubTab={(sub) => {
                setSettingsSubTab(sub);
                setActiveViewTag(sub === "sync" ? "sync_center" : "settings");
              }}
              theme={theme}
              onChangeTheme={handleChangeTheme}
              status={status}
              showNotification={showNotification}
              onConfirm={openConfirm}
              auditRefreshKey={auditRefreshKey}
              onRefreshData={reloadData}
              onClearAllData={handleClearAllData}
              onSelectEntry={(entry) => setSelectedEntry(entry)}
            />
          )}
        </div>

        <MobileBottomNav
          activeTab={activeTab}
          moreOpen={moreOpen}
          onNavigate={(tab) => navigate(tab, "", false)}
          onOpenMore={() => {
            setMoreOpen(true);
            setActiveViewTag("mobile_more_sheet");
          }}
        />

        <MoreSheet
          open={moreOpen}
          activeTab={activeTab}
          onClose={() => {
            setMoreOpen(false);
            setActiveViewTag(activeTab);
          }}
          onSelectView={(viewId) => navigate(viewId, "", false)}
        />

        {selectedEntry && (
          <EntryDetailDrawer
            entry={selectedEntry}
            distortionsCatalog={distortionsCatalog}
            emotions={emotionsList}
            showNotification={showNotification}
            onClose={() => setSelectedEntry(null)}
            onUpdated={() => {
              showNotification(t("toast.recordUpdated"));
              reloadData();
              setSelectedEntry(null);
            }}
            onRequestDelete={handleDeleteEntry}
          />
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <AppShell />
    </LanguageProvider>
  );
}
