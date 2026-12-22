import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  FolderSync,
  GitBranch,
  FolderOpen,
  Wifi,
  RefreshCw,
  CheckCircle2,
  Server,
  Smartphone,
  Save,
  Send,
  X,
  QrCode,
  Camera,
} from "lucide-react";
import QRCode from "qrcode";
import { encodeGitSyncQrPayload, decodeGitSyncQrPayload } from "../utils/syncQr";
import {
  fetchSyncConfig,
  updateSyncConfig,
  fetchSyncStatus,
  triggerSync,
  runGitSync,
  runExternalSync,
  fetchLanStatus,
  fetchLanPeers,
  toggleLanServer,
  syncLanPeer,
  fetchLocalSettings,
  saveLocalSettings,
} from "../api";
import { useI18n } from "../i18n";

const GIT_STORAGE_KEY = "leahe_git_settings_v1";

function readGitLocalStorage() {
  try {
    const raw = localStorage.getItem(GIT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeGitLocalStorage(gitFields) {
  try {
    localStorage.setItem(
      GIT_STORAGE_KEY,
      JSON.stringify({
        repo_dir: gitFields.git_repo_dir || "",
        remote_url: gitFields.git_remote_url || "",
        branch: gitFields.git_branch || "main",
        username: gitFields.git_username || "",
        author_name: gitFields.git_author_name || "",
        author_email: gitFields.git_author_email || "",
        token: gitFields.git_token || "",
      })
    );
  } catch {}
}

export default function SyncCenterView({ showNotification, onRefreshData, embedded = false }) {
  const { t, formatApiError } = useI18n();

  const [config, setConfig] = useState(() => {
    const cached = readGitLocalStorage();
    return {
      device_id: "",
      device_name: "",
      git_repo_dir: cached?.repo_dir || "",
      git_remote_url: cached?.remote_url || "",
      git_branch: cached?.branch || "main",
      git_username: cached?.username || "",
      git_author_name: cached?.author_name || "",
      git_author_email: cached?.author_email || "",
      git_token: cached?.token || "",
      git_has_token: Boolean(cached?.token),
      external_sync_dir: "",
      external_saf_uri: "",
      lan_port: 14201,
      lan_token: "",
      lan_has_token: false,
    };
  });

  const [syncStatus, setSyncStatus] = useState(null);
  const [lanStatus, setLanStatus] = useState({ running: false, port: 14201 });
  const [lanPeers, setLanPeers] = useState([]);
  const [manualPeerUrl, setManualPeerUrl] = useState("");
  const [manualPeerToken, setManualPeerToken] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [lastResult, setLastResult] = useState(null);

  const isAndroid =
    typeof window !== "undefined" && window.LeaheAndroid?.getPlatform?.() === "android";
  const hasAndroidQrScanner =
    typeof window !== "undefined" && typeof window.LeaheAndroid?.scanSyncQr === "function";

  const [showQrPanel, setShowQrPanel] = useState(false);
  const [qrIncludeToken, setQrIncludeToken] = useState(true);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [showExternalCard, setShowExternalCard] = useState(!isAndroid);

  const hydratedFromServerRef = useRef(false);
  const userDirtyRef = useRef(false);
  const tokenClearedRef = useRef(false);
  const debounceTimerRef = useRef(null);

  const formatLastSync = (lastSyncObj) => {
    if (!lastSyncObj) return t("common.ready");
    if (typeof lastSyncObj === "string") return lastSyncObj.slice(0, 16).replace("T", " ");
    const timestamps = [
      lastSyncObj.git ? `Git ${String(lastSyncObj.git).slice(0, 16).replace("T", " ")}` : null,
      lastSyncObj.external
        ? `${t("sync.methodExternal")} ${String(lastSyncObj.external).slice(0, 16).replace("T", " ")}`
        : null,
      lastSyncObj.lan ? `LAN ${String(lastSyncObj.lan).slice(0, 16).replace("T", " ")}` : null,
    ].filter(Boolean);
    return timestamps.length > 0 ? timestamps.join(" | ") : t("common.ready");
  };

  const applyServerConfig = useCallback((cfg, localSettings) => {
    setConfig((prev) => {
      const gitCfg = (cfg && cfg.git) || {};
      const gitLocal = (localSettings && localSettings.git) || {};
      const ext = (cfg && cfg.external) || {};
      const lan = (cfg && cfg.lan) || {};

      // Non-empty backend values fill in even if localStorage was empty (fresh port/origin)
      const pick = (localVal, cfgVal, prevVal, fallback = "") => {
        if (localVal !== undefined && localVal !== null && localVal !== "") return localVal;
        if (cfgVal !== undefined && cfgVal !== null && cfgVal !== "") return cfgVal;
        if (prevVal !== undefined && prevVal !== null && prevVal !== "") return prevVal;
        return fallback;
      };

      const nextToken =
        gitLocal.token !== undefined && gitLocal.token !== null && gitLocal.token !== ""
          ? gitLocal.token
          : prev.git_token || "";

      const next = {
        ...prev,
        device_id: (cfg && cfg.device_id) || prev.device_id,
        device_name: (cfg && cfg.device_name) ?? prev.device_name,
        git_repo_dir: pick(gitLocal.repo_dir, gitCfg.repo_dir, prev.git_repo_dir, ""),
        git_remote_url: pick(gitLocal.remote_url, gitCfg.remote_url, prev.git_remote_url, ""),
        git_branch: pick(gitLocal.branch, gitCfg.branch, prev.git_branch, "main"),
        git_username: pick(gitLocal.username, gitCfg.username, prev.git_username, ""),
        git_author_name: pick(gitLocal.author_name, gitCfg.author_name, prev.git_author_name, ""),
        git_author_email: pick(gitLocal.author_email, gitCfg.author_email, prev.git_author_email, ""),
        git_token: nextToken,
        git_has_token: Boolean(
          gitLocal.has_token ?? gitCfg.has_token ?? (nextToken ? true : prev.git_has_token)
        ),
        external_sync_dir: ext.sync_dir ?? prev.external_sync_dir,
        external_saf_uri: ext.saf_uri ?? prev.external_saf_uri,
        lan_port: lan.port || prev.lan_port || 14201,
        lan_has_token: Boolean(lan.has_token ?? prev.lan_has_token),
      };

      if (
        next.git_repo_dir ||
        next.git_remote_url ||
        next.git_author_name ||
        next.git_author_email ||
        next.git_username ||
        next.git_token
      ) {
        writeGitLocalStorage(next);
      }

      return next;
    });
  }, []);

  const loadSyncData = useCallback(
    async ({ includeLocalSettings = false } = {}) => {
      const [cfg, localRes, st, lanSt, peers] = await Promise.all([
        fetchSyncConfig().catch(() => null),
        includeLocalSettings ? fetchLocalSettings().catch(() => null) : Promise.resolve(null),
        fetchSyncStatus().catch(() => null),
        fetchLanStatus().catch(() => null),
        fetchLanPeers().catch(() => null),
      ]);
      if (cfg || localRes) {
        applyServerConfig(cfg, localRes);
      }
      if (includeLocalSettings) {
        hydratedFromServerRef.current = true;
      }
      if (st) {
        setSyncStatus(st);
        if (st.lan_server) setLanStatus(st.lan_server);
      }
      if (lanSt) setLanStatus(lanSt);
      if (peers) {
        setLanPeers(Array.isArray(peers) ? peers : peers.peers || []);
      }
    },
    [applyServerConfig]
  );

  useEffect(() => {
    loadSyncData({ includeLocalSettings: true });
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [loadSyncData]);

  const buildGitPersistPayload = useCallback((cfgState, forceTokenField = false) => {
    const gitPayload = {
      repo_dir: cfgState.git_repo_dir || "",
      remote_url: cfgState.git_remote_url || "",
      branch: cfgState.git_branch || "main",
      username: cfgState.git_username || "",
      author_name: cfgState.git_author_name || "",
      author_email: cfgState.git_author_email || "",
    };
    if (cfgState.git_token) {
      gitPayload.token = cfgState.git_token;
    } else if (tokenClearedRef.current || forceTokenField) {
      gitPayload.token = "";
    }
    return gitPayload;
  }, []);

  // Debounced auto-save strictly guarded by hydratedFromServer && userDirty
  useEffect(() => {
    if (!hydratedFromServerRef.current || !userDirtyRef.current) return undefined;

    const snapshot = {
      git_repo_dir: config.git_repo_dir,
      git_remote_url: config.git_remote_url,
      git_branch: config.git_branch,
      git_username: config.git_username,
      git_author_name: config.git_author_name,
      git_author_email: config.git_author_email,
      git_token: config.git_token,
    };
    writeGitLocalStorage(snapshot);

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      if (!hydratedFromServerRef.current || !userDirtyRef.current) return;
      const gitPayload = buildGitPersistPayload(snapshot, tokenClearedRef.current);
      saveLocalSettings({ git: gitPayload })
        .then((res) => {
          userDirtyRef.current = false;
          if (res?.git) {
            setConfig((prev) => ({
              ...prev,
              git_has_token: Boolean(res.git.has_token),
            }));
          }
        })
        .catch(() => {});
    }, 400);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [
    config.git_repo_dir,
    config.git_remote_url,
    config.git_branch,
    config.git_username,
    config.git_author_name,
    config.git_author_email,
    config.git_token,
    buildGitPersistPayload,
  ]);

  const updateGitField = (field, value) => {
    userDirtyRef.current = true;
    if (field === "git_token") {
      tokenClearedRef.current = value === "";
    }
    setConfig((prev) => ({
      ...prev,
      [field]: value,
      ...(field === "git_token" ? { git_has_token: Boolean(value) } : {}),
    }));
  };

  useEffect(() => {
    const onSafSelected = (e) => {
      const detail = e?.detail;
      const uri = typeof detail === "string" ? detail : detail?.saf_uri || detail?.uri || "";
      if (uri) {
        setConfig((prev) => ({ ...prev, external_saf_uri: uri }));
      }
      loadSyncData();
      showNotification(
        uri ? `${t("sync.notifications.safSelected")} ${uri}` : t("sync.notifications.safSelected")
      );
    };
    window.addEventListener("leahe-saf-selected", onSafSelected);
    return () => window.removeEventListener("leahe-saf-selected", onSafSelected);
  }, [showNotification, loadSyncData, t]);

  const hasAndroidSafPicker =
    typeof window !== "undefined" && typeof window.LeaheAndroid?.pickSyncDirectory === "function";

  useEffect(() => {
    if (!showQrPanel || !(config.git_remote_url || "").trim()) {
      setQrDataUrl("");
      return;
    }
    let active = true;
    const payload = encodeGitSyncQrPayload(
      {
        git_remote_url: config.git_remote_url,
        git_branch: config.git_branch,
        git_username: config.git_username,
        git_token: config.git_token,
        git_author_name: config.git_author_name,
        git_author_email: config.git_author_email,
      },
      qrIncludeToken
    );
    QRCode.toDataURL(payload, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [
    showQrPanel,
    qrIncludeToken,
    config.git_remote_url,
    config.git_branch,
    config.git_username,
    config.git_token,
    config.git_author_name,
    config.git_author_email,
  ]);

  useEffect(() => {
    const onQrScanned = async (e) => {
      const raw = e?.detail?.raw;
      const decoded = decodeGitSyncQrPayload(raw);
      if (!decoded) {
        showNotification(t("sync.qrInvalid"), "error");
        return;
      }

      const merged = {
        ...config,
        git_repo_dir: "",
        git_remote_url: decoded.remote_url,
        git_branch: decoded.branch || "main",
        git_username: decoded.username || "",
        git_author_name: decoded.author_name || "",
        git_author_email: decoded.author_email || "",
        git_token: decoded.token || config.git_token || "",
        git_has_token: Boolean(decoded.token || config.git_token || config.git_has_token),
      };

      userDirtyRef.current = false;
      tokenClearedRef.current = false;
      setConfig(merged);
      writeGitLocalStorage(merged);

      try {
        const gitPayload = buildGitPersistPayload(merged, false);
        await saveLocalSettings({ git: gitPayload });
        await updateSyncConfig({
          git: {
            repo_dir: "",
            remote_url: merged.git_remote_url,
            branch: merged.git_branch || "main",
            username: merged.git_username,
            author_name: merged.git_author_name,
            author_email: merged.git_author_email,
            ...(merged.git_token ? { token: merged.git_token } : {}),
          },
        });
        showNotification(t("sync.qrImported"));
        loadSyncData();
      } catch (err) {
        showNotification(`${t("sync.notifications.configSaveFailed")}: ${formatApiError(err)}`, "error");
      }
    };

    window.addEventListener("leahe-qr-scanned", onQrScanned);
    return () => window.removeEventListener("leahe-qr-scanned", onQrScanned);
  }, [config, buildGitPersistPayload, showNotification, loadSyncData, t, formatApiError]);

  const handleSaveConfig = async () => {
    setBusyAction("save_config");
    try {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      const gitPayload = buildGitPersistPayload(config, tokenClearedRef.current);
      await saveLocalSettings({ git: gitPayload });
      writeGitLocalStorage(config);

      const syncPayload = {
        device_name: config.device_name,
        git: {
          repo_dir: config.git_repo_dir,
          remote_url: config.git_remote_url,
          branch: config.git_branch || "main",
          username: config.git_username,
          author_name: config.git_author_name,
          author_email: config.git_author_email,
          ...(config.git_token
            ? { token: config.git_token }
            : tokenClearedRef.current
            ? { clear_token: true }
            : {}),
        },
        external: {
          sync_dir: config.external_sync_dir,
        },
        lan: {
          port: Number(config.lan_port) || 14201,
          ...(config.lan_token ? { token: config.lan_token } : {}),
        },
      };
      const saved = await updateSyncConfig(syncPayload);
      userDirtyRef.current = false;
      if (saved) applyServerConfig(saved, { git: gitPayload });
      showNotification(t("sync.notifications.configSaved"));
      loadSyncData();
    } catch (err) {
      showNotification(`${t("sync.notifications.configSaveFailed")}: ${formatApiError(err)}`, "error");
    } finally {
      setBusyAction("");
    }
  };

  const handleLocalMarkdownSync = async () => {
    setBusyAction("local_sync");
    try {
      const res = await triggerSync();
      const s = res?.stats || {};
      setLastResult({
        method: t("sync.methodLocal"),
        detail: t("sync.resultDetail", {
          exported: s.exported || 0,
          imported: s.imported || 0,
          updated: s.updated || 0,
        }),
      });
      showNotification(t("sync.notifications.localSynced"));
      onRefreshData?.();
      loadSyncData();
    } catch (err) {
      showNotification(`${t("sync.notifications.localSyncFailed")}: ${formatApiError(err)}`, "error");
    } finally {
      setBusyAction("");
    }
  };

  const handleGitSync = async () => {
    setBusyAction("git");
    try {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      const gitPayload = buildGitPersistPayload(config, tokenClearedRef.current);
      await saveLocalSettings({ git: gitPayload });
      writeGitLocalStorage(config);
      userDirtyRef.current = false;

      const res = await runGitSync({
        repo_dir: config.git_repo_dir,
        remote_url: config.git_remote_url,
        branch: config.git_branch || "main",
        username: config.git_username,
        author_name: config.git_author_name,
        author_email: config.git_author_email,
        token: config.git_token || undefined,
      });
      setLastResult({
        method: t("sync.methodGit"),
        detail:
          t("sync.gitResultDetail", {
            exported: res?.exported || 0,
            imported: res?.imported || 0,
          }) + (res?.pushed ? t("sync.pushedSuffix") : ""),
      });
      showNotification(t("sync.notifications.gitSynced"));
      onRefreshData?.();
      loadSyncData();
    } catch (err) {
      showNotification(`${t("sync.notifications.gitSyncFailed")}: ${formatApiError(err)}`, "error");
    } finally {
      setBusyAction("");
    }
  };

  const handleExternalSync = async () => {
    setBusyAction("external");
    try {
      const res = await runExternalSync({
        sync_dir: config.external_sync_dir,
      });
      setLastResult({
        method: t("sync.methodExternal"),
        detail: t("sync.resultDetail", {
          exported: res?.exported || 0,
          imported: res?.imported || 0,
          updated: res?.updated || 0,
        }),
      });
      showNotification(t("sync.notifications.externalSynced"));
      onRefreshData?.();
      loadSyncData();
    } catch (err) {
      showNotification(
        `${t("sync.notifications.externalSyncFailed")}: ${formatApiError(err)}`,
        "error"
      );
    } finally {
      setBusyAction("");
    }
  };

  const handleToggleLan = async () => {
    setBusyAction("lan_toggle");
    try {
      const nextEnabled = !(lanStatus?.running || lanStatus?.enabled);
      const res = await toggleLanServer(
        nextEnabled,
        Number(config.lan_port) || 14201,
        config.lan_token || undefined
      );
      setLanStatus(res || { running: nextEnabled, port: Number(config.lan_port) || 14201 });
      showNotification(
        nextEnabled ? t("sync.notifications.lanStarted") : t("sync.notifications.lanStopped")
      );
      loadSyncData();
    } catch (err) {
      showNotification(
        `${t("sync.notifications.lanToggleFailed")}: ${formatApiError(err)}`,
        "error"
      );
    } finally {
      setBusyAction("");
    }
  };

  const handleSyncPeer = async (peerUrl, token) => {
    if (!peerUrl) return;
    setBusyAction("lan_sync");
    try {
      const res = await syncLanPeer({
        peer_url: peerUrl,
        token: token || config.lan_token || undefined,
      });
      if (res?.status === "error") {
        throw new Error(res.error || "Sync failed");
      }
      const detail =
        res?.pulled !== undefined || res?.pushed !== undefined
          ? `${peerUrl}: ${t("sync.lanResultDetail", { pulled: res.pulled || 0, pushed: res.pushed || 0 })}`
          : `${peerUrl}: ${res?.status || "ok"}`;
      setLastResult({
        method: t("sync.methodLan"),
        detail,
      });
      showNotification(t("sync.notifications.peerSynced", { url: peerUrl }));
      onRefreshData?.();
      loadSyncData();
    } catch (err) {
      showNotification(`${t("sync.notifications.peerSyncFailed")}: ${formatApiError(err)}`, "error");
    } finally {
      setBusyAction("");
    }
  };

  const lanActive = Boolean(lanStatus?.running || lanStatus?.enabled);

  return (
    <div className={embedded ? "space-y-5 min-w-0" : "max-w-5xl mx-auto space-y-5 min-w-0"}>
      {/* Device Identity & Local Notes Vault */}
      <section className="leahe-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold leahe-text flex items-center gap-2">
              <FolderSync className="w-4 h-4 leahe-sage-text shrink-0" />
              {t("sync.title")}
            </h2>
            <p className="text-xs leahe-muted mt-0.5 leading-relaxed">{t("sync.subtitle")}</p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={handleLocalMarkdownSync}
              disabled={busyAction === "local_sync"}
              className="min-h-[44px] md:min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-medium leahe-btn-secondary flex items-center gap-1.5"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${busyAction === "local_sync" ? "animate-spin leahe-sage-text" : ""}`}
              />
              <span>{t("sync.syncVaultNotes")}</span>
            </button>
            <button
              type="button"
              onClick={handleSaveConfig}
              disabled={busyAction === "save_config"}
              className="min-h-[44px] md:min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t("sync.saveConfig")}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 leahe-card-recessed min-w-0">
            <span className="text-[11px] leahe-muted">{t("sync.deviceId")}</span>
            <div className="font-mono font-semibold leahe-text truncate mt-0.5">
              {config.device_id || syncStatus?.device_id || "local-device"}
            </div>
          </div>
          <div className="p-3.5 leahe-card-recessed min-w-0">
            <label htmlFor="leahe-device-label" className="text-[11px] leahe-muted block">
              {t("sync.deviceLabel")}
            </label>
            <input
              id="leahe-device-label"
              type="text"
              value={config.device_name || ""}
              onChange={(e) => setConfig({ ...config, device_name: e.target.value })}
              placeholder={t("sync.devicePlaceholder")}
              className="w-full mt-0.5 bg-transparent font-semibold leahe-text focus:outline-none"
            />
          </div>
          <div className="p-3.5 leahe-card-recessed min-w-0">
            <span className="text-[11px] leahe-muted">{t("sync.lastSyncStatus")}</span>
            <div className="font-medium leahe-sage-text truncate mt-0.5 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {lastResult
                  ? `${lastResult.method}: ${lastResult.detail}`
                  : formatLastSync(syncStatus?.last_sync)}
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 min-w-0">
        {/* Git Sync Card */}
        <section className="leahe-card p-5 sm:p-6 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold leahe-text flex items-center gap-2">
              <GitBranch className="w-4 h-4 leahe-sage-text shrink-0" />
              {t("sync.gitTitle")}
            </h3>
            <div className="flex items-center gap-2 shrink-0">
              {!isAndroid && (
                <button
                  type="button"
                  data-testid="show-git-qr-btn"
                  onClick={() => setShowQrPanel((v) => !v)}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 transition ${
                    showQrPanel ? "leahe-pill-sage" : "leahe-btn-secondary leahe-muted"
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5 shrink-0" />
                  <span>{showQrPanel ? t("sync.hideQrButton") : t("sync.showQrButton")}</span>
                </button>
              )}
              <span className="text-[10px] px-2.5 py-0.5 rounded-full leahe-pill-sage font-mono">
                {t("sync.mergeSafe")}
              </span>
            </div>
          </div>

          {isAndroid && hasAndroidQrScanner && (
            <button
              type="button"
              onClick={() => window.LeaheAndroid?.scanSyncQr?.()}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl text-xs font-semibold leahe-pill-sage flex items-center justify-center gap-2 transition hover:opacity-90"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>{t("sync.scanQrButton")}</span>
            </button>
          )}

          {!isAndroid && showQrPanel && (
            <div className="leahe-card-recessed p-4 space-y-3 animate-fade-in">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold leahe-text">{t("sync.qrTitle")}</div>
                <p className="text-[11px] leahe-muted">{t("sync.qrSubtitle")}</p>
              </div>

              {(config.git_remote_url || "").trim() ? (
                <div className="flex flex-col items-center gap-3 pt-1">
                  {qrDataUrl && (
                    <div
                      className="p-3 rounded-xl inline-block"
                      style={{ backgroundColor: "#FFFFFF" }}
                    >
                      <img
                        src={qrDataUrl}
                        alt="Leahe Git Sync QR"
                        className="w-48 h-48 block"
                      />
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs leahe-text cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={qrIncludeToken}
                      onChange={(e) => setQrIncludeToken(e.target.checked)}
                      className="w-4 h-4 leahe-checkbox-sage"
                    />
                    <span>{t("sync.qrIncludeToken")}</span>
                  </label>

                  {qrIncludeToken && config.git_token && (
                    <p className="text-[11px] leahe-warm-text text-center">
                      {t("sync.qrTokenWarning")}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs leahe-warm-text">{t("sync.qrNeedRemote")}</p>
              )}
            </div>
          )}

          <div className="space-y-3 text-xs">
            {isAndroid ? (
              <p className="text-[11px] leahe-muted leahe-card-recessed px-3 py-2.5">
                {t("sync.androidInternalStorageNote")}
              </p>
            ) : (
              <div>
                <label htmlFor="git-repo-dir" className="block text-[11px] leahe-muted mb-1">
                  {t("sync.localGitDir")}
                </label>
                <input
                  id="git-repo-dir"
                  name="repo_dir"
                  type="text"
                  value={config.git_repo_dir || ""}
                  onChange={(e) => updateGitField("git_repo_dir", e.target.value)}
                  placeholder={t("sync.localGitDirPlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3 font-mono"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label htmlFor="git-remote-url" className="block text-[11px] leahe-muted mb-1">
                  {t("sync.remoteUrl")}
                </label>
                <input
                  id="git-remote-url"
                  name="remote_url"
                  type="text"
                  value={config.git_remote_url || ""}
                  onChange={(e) => updateGitField("git_remote_url", e.target.value)}
                  placeholder={t("sync.remoteUrlPlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3 font-mono"
                />
              </div>
              <div>
                <label htmlFor="git-branch" className="block text-[11px] leahe-muted mb-1">
                  {t("sync.branch")}
                </label>
                <input
                  id="git-branch"
                  name="branch"
                  type="text"
                  value={config.git_branch ?? ""}
                  onChange={(e) => updateGitField("git_branch", e.target.value)}
                  placeholder={t("sync.branchPlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="git-author-name" className="block text-[11px] leahe-muted mb-1">
                  {t("sync.authorName")}
                </label>
                <input
                  id="git-author-name"
                  name="author_name"
                  type="text"
                  value={config.git_author_name || ""}
                  onChange={(e) => updateGitField("git_author_name", e.target.value)}
                  placeholder={t("sync.authorNamePlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3"
                />
              </div>
              <div>
                <label htmlFor="git-author-email" className="block text-[11px] leahe-muted mb-1">
                  {t("sync.authorEmail")}
                </label>
                <input
                  id="git-author-email"
                  name="author_email"
                  type="email"
                  value={config.git_author_email || ""}
                  onChange={(e) => updateGitField("git_author_email", e.target.value)}
                  placeholder={t("sync.authorEmailPlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="git-username" className="block text-[11px] leahe-muted mb-1">
                  {t("sync.username")}
                </label>
                <input
                  id="git-username"
                  name="username"
                  type="text"
                  value={config.git_username || ""}
                  onChange={(e) => updateGitField("git_username", e.target.value)}
                  placeholder={t("sync.usernamePlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="git-token" className="block text-[11px] leahe-muted">
                    {t("sync.accessToken")}{" "}
                    {config.git_has_token ? `(${t("sync.tokenSavedBadge")})` : `(${t("common.optional")})`}
                  </label>
                  {(config.git_token || config.git_has_token) && (
                    <button
                      type="button"
                      onClick={() => updateGitField("git_token", "")}
                      className="text-[10px] leahe-warm-text hover:underline flex items-center gap-0.5"
                    >
                      <X className="w-3 h-3" />
                      {t("sync.clearToken")}
                    </button>
                  )}
                </div>
                <input
                  id="git-token"
                  name="token"
                  type="password"
                  value={config.git_token || ""}
                  onChange={(e) => updateGitField("git_token", e.target.value)}
                  placeholder={t("sync.tokenPlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3"
                />
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleGitSync}
            disabled={busyAction === "git"}
            className="w-full min-h-[44px] md:min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === "git" ? "animate-spin" : ""}`} />
            <span>{busyAction === "git" ? t("sync.runningGitSync") : t("sync.runGitSync")}</span>
          </button>
        </section>

        {/* External Folder Sync Card (Collapsed behind toggle on Android) */}
        {isAndroid && !showExternalCard ? (
          <div className="flex items-start">
            <button
              type="button"
              onClick={() => setShowExternalCard(true)}
              className="w-full min-h-[44px] px-4 py-3 rounded-xl text-xs font-medium leahe-btn-secondary leahe-muted flex items-center justify-center gap-2"
            >
              <FolderOpen className="w-4 h-4 shrink-0" />
              <span>{t("sync.advancedExternalToggle")}</span>
            </button>
          </div>
        ) : (
          <section className="leahe-card p-5 sm:p-6 space-y-4 min-w-0 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold leahe-text flex items-center gap-2">
                <FolderOpen className="w-4 h-4 leahe-warm-text shrink-0" />
                {t("sync.externalTitle")}
              </h3>
              <span className="text-[10px] px-2.5 py-0.5 rounded-full leahe-pill-warm">
                {t("sync.externalBadge")}
              </span>
            </div>

            <p className="text-xs leahe-muted leading-relaxed">{t("sync.externalDesc")}</p>

            <div className="text-xs space-y-2.5">
              <div>
                <label htmlFor="ext-sync-dir" className="block text-[11px] leahe-muted mb-1">
                  {t("sync.externalDirLabel")}
                </label>
                <input
                  id="ext-sync-dir"
                  type="text"
                  value={config.external_sync_dir || ""}
                  onChange={(e) => setConfig({ ...config, external_sync_dir: e.target.value })}
                  placeholder={t("sync.externalDirPlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3 font-mono"
                />
              </div>

              {hasAndroidSafPicker && (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => window.LeaheAndroid?.pickSyncDirectory?.()}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold leahe-pill-warm hover:opacity-90 transition flex items-center justify-center gap-2"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>{t("sync.pickAndroidFolder")}</span>
                  </button>
                  {config.external_saf_uri && (
                    <div className="p-2.5 rounded-xl leahe-recessed text-[11px] font-mono leahe-muted break-all">
                      SAF URI: {config.external_saf_uri}
                    </div>
                  )}
                </div>
              )}
              {!hasAndroidSafPicker && config.external_saf_uri && (
                <div className="p-2.5 rounded-xl leahe-recessed text-[11px] font-mono leahe-muted break-all">
                  SAF URI: {config.external_saf_uri}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleExternalSync}
            disabled={busyAction === "external"}
            className="w-full min-h-[44px] md:min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold leahe-btn-warm flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <FolderSync className={`w-3.5 h-3.5 ${busyAction === "external" ? "animate-spin" : ""}`} />
            <span>
              {busyAction === "external" ? t("sync.runningExternalSync") : t("sync.runExternalSync")}
            </span>
          </button>
        </section>
        )}
      </div>

      {/* LAN Peer-to-Peer Sync Card */}
      <section className="leahe-card p-5 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b leahe-border">
          <div>
            <h3 className="text-sm font-bold leahe-text flex items-center gap-2">
              <Wifi className="w-4 h-4 leahe-sage-text shrink-0" />
              {t("sync.lanTitle")}
            </h3>
            <p className="text-xs leahe-muted mt-0.5">{t("sync.lanDesc")}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <span
              className={`text-[11px] px-2.5 py-1 rounded-xl font-semibold flex items-center gap-1.5 ${
                lanActive ? "leahe-pill-sage" : "leahe-recessed leahe-muted"
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              {lanActive
                ? t("sync.lanListening", { port: lanStatus.port || config.lan_port || 14201 })
                : t("sync.lanStopped")}
            </span>
            <button
              type="button"
              onClick={handleToggleLan}
              disabled={busyAction === "lan_toggle"}
              className={`min-h-[44px] md:min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-semibold ${
                lanActive ? "leahe-btn-warm" : "leahe-btn-primary"
              }`}
            >
              {lanActive ? t("sync.stopLan") : t("sync.startLan")}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label htmlFor="lan-port" className="block text-[11px] leahe-muted mb-1">
              {t("sync.lanPort")}
            </label>
            <input
              id="lan-port"
              type="number"
              value={config.lan_port}
              onChange={(e) => setConfig({ ...config, lan_port: e.target.value })}
              className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3 font-mono"
            />
          </div>
          <div>
            <label htmlFor="lan-token" className="block text-[11px] leahe-muted mb-1">
              {t("sync.lanPairingToken")}{" "}
              {config.lan_has_token ? `(${t("sync.tokenSavedBadge")})` : `(${t("common.optional")})`}
            </label>
            <input
              id="lan-token"
              type="password"
              value={config.lan_token || ""}
              onChange={(e) => setConfig({ ...config, lan_token: e.target.value })}
              placeholder={
                config.lan_has_token
                  ? t("sync.lanPairingPlaceholderSaved")
                  : t("sync.lanPairingPlaceholder")
              }
              className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Discovered Peers */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold leahe-text">
                {t("sync.discoveredPeers", { count: lanPeers.length })}
              </span>
              <button
                type="button"
                onClick={() => loadSyncData()}
                className="min-h-[34px] px-2.5 py-1 rounded-xl leahe-btn-secondary text-[11px] flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> {t("common.refresh")}
              </button>
            </div>

            {lanPeers.length === 0 ? (
              <div className="p-4 leahe-card-recessed border border-dashed leahe-border leahe-muted text-[11px] leading-relaxed">
                {t("sync.noPeers")}
              </div>
            ) : (
              <div className="space-y-2">
                {lanPeers.map((peer, idx) => {
                  const peerUrl = peer.url || peer.peer_url || `http://${peer.ip}:${peer.port}`;
                  return (
                    <div
                      key={peer.device_id || peerUrl || idx}
                      className="p-3 leahe-card-recessed flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Smartphone className="w-4 h-4 leahe-sage-text shrink-0" />
                        <div className="min-w-0">
                          <div className="font-semibold leahe-text truncate">
                            {peer.device_name || peer.name || "Leahe Peer"}
                          </div>
                          <div className="text-[10px] leahe-muted font-mono truncate">{peerUrl}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSyncPeer(peerUrl, peer.token)}
                        disabled={busyAction === "lan_sync"}
                        className="min-h-[36px] px-3 py-1 rounded-xl leahe-btn-primary text-[11px] font-semibold shrink-0"
                      >
                        {t("sync.syncNow")}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Manual Peer Connect */}
          <div className="space-y-2.5">
            <span className="block font-semibold leahe-text">{t("sync.manualPeerConnect")}</span>
            <div className="space-y-2.5 p-3.5 leahe-card-recessed">
              <input
                type="text"
                value={manualPeerUrl}
                onChange={(e) => setManualPeerUrl(e.target.value)}
                placeholder={t("sync.peerUrlPlaceholder")}
                className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3 font-mono"
              />
              <input
                type="password"
                value={manualPeerToken}
                onChange={(e) => setManualPeerToken(e.target.value)}
                placeholder={t("sync.peerTokenPlaceholder")}
                className="w-full min-h-[44px] md:min-h-[38px] leahe-input px-3"
              />
              <button
                type="button"
                onClick={() => handleSyncPeer(manualPeerUrl, manualPeerToken)}
                disabled={!manualPeerUrl || busyAction === "lan_sync"}
                className="w-full min-h-[44px] md:min-h-[38px] px-4 py-1.5 rounded-xl leahe-btn-primary font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t("sync.connectAndSync")}</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
