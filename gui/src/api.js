const API_BASE = window.location.port === "1420" ? "http://127.0.0.1:14200" : "";

async function requestJson(url, options = {}) {
  const res = await fetch(`${API_BASE}${url}`, options);
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  if (!res.ok) {
    const msg = data?.error || data?.detail || data?.message || `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

export function fetchStatus() {
  return requestJson("/api/status");
}

// Entries
export function fetchEntries(params = {}) {
  const cleaned = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")
  );
  const query = new URLSearchParams(cleaned).toString();
  return requestJson(`/api/entries${query ? `?${query}` : ""}`);
}

export function fetchEntry(id) {
  return requestJson(`/api/entries/${id}`);
}

export function createEntry(entry) {
  return requestJson("/api/entries", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entry),
  });
}

export function updateEntry(id, entry) {
  return requestJson(`/api/entries/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entry),
  });
}

export function deleteEntry(id) {
  return requestJson(`/api/entries/${id}`, {
    method: "DELETE",
  });
}

export function fetchStats() {
  return requestJson("/api/stats");
}

export function fetchDistortions() {
  return requestJson("/api/distortions");
}

export function fetchEmotions() {
  return requestJson("/api/emotions");
}

// Behavioral Experiments
export function fetchExperiments() {
  return requestJson("/api/experiments");
}

export function createExperiment(exp) {
  return requestJson("/api/experiments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(exp),
  });
}

export function completeExperiment(id, data) {
  return requestJson(`/api/experiments/${id}/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteExperiment(id) {
  return requestJson(`/api/experiments/${id}`, {
    method: "DELETE",
  });
}

// Anti-Procrastination / Pleasure-Predicting Tasks
export function fetchTasks() {
  return requestJson("/api/tasks");
}

export function createTask(task) {
  return requestJson("/api/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(task),
  });
}

export function completeTask(id, data) {
  return requestJson(`/api/tasks/${id}/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteTask(id) {
  return requestJson(`/api/tasks/${id}`, {
    method: "DELETE",
  });
}

// Exposure Ladders & Desensitization
export function fetchLadders() {
  return requestJson("/api/ladders");
}

export function createLadder(data) {
  return requestJson("/api/ladders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function buildLadder(data) {
  return requestJson("/api/ladders/build", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function addLadderStep(ladderId, data) {
  return requestJson(`/api/ladders/${ladderId}/steps`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function practiceLadderStep(stepId, data) {
  return requestJson(`/api/exposure-steps/${stepId}/practice`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteLadder(ladderId) {
  return requestJson(`/api/ladders/${ladderId}`, {
    method: "DELETE",
  });
}

export function deleteExposureStep(stepId) {
  return requestJson(`/api/exposure-steps/${stepId}`, {
    method: "DELETE",
  });
}

// Action Items
export function fetchActions(isDone = null) {
  const url = isDone !== null ? `/api/actions?is_done=${isDone}` : "/api/actions";
  return requestJson(url);
}

export function createAction(data) {
  return requestJson("/api/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function toggleAction(id, done) {
  return requestJson(`/api/actions/${id}/toggle`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ done }),
  });
}

export function deleteAction(id) {
  return requestJson(`/api/actions/${id}`, {
    method: "DELETE",
  });
}

// Burns DAS Assessment
export function fetchDasQuestions() {
  return requestJson("/api/das/questions");
}

export function fetchDasHistory() {
  return requestJson("/api/das");
}

export function submitDas(data) {
  return requestJson("/api/das", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

// Burns 10 Techniques Catalog
export function fetchMethods() {
  return requestJson("/api/methods");
}

// Clinical Audit / Verification
export function fetchVerifyAudit() {
  return requestJson("/api/verify");
}

// Thought Quality Evaluation (David Burns' Refutation Checker)
export function evaluateThought(data) {
  return requestJson("/api/evaluate-thought", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

// Backup, Restore & Reset
export function fetchBackup() {
  return requestJson("/api/backup");
}

export async function fetchMarkdownExport() {
  const res = await fetch(`${API_BASE}/api/export/markdown`);
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`);
  }
  return res.text();
}

export function restoreBackup(data) {
  return requestJson("/api/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function triggerSync() {
  return requestJson("/api/sync", { method: "POST" });
}

export function clearAllData() {
  return requestJson("/api/demo/clear", { method: "POST" });
}

// Local Preferences & Persistent Git Credentials
export function fetchLocalSettings() {
  return requestJson("/api/settings/local");
}

export function saveLocalSettings(payload) {
  return requestJson("/api/settings/local", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
}

// Markdown Notes Browser & Structured Data Editor
export function fetchNotes() {
  return requestJson("/api/notes");
}

export function fetchNote(filename) {
  return requestJson(`/api/notes/${encodeURIComponent(filename)}`);
}

export function saveNote(filename, contentOrPayload) {
  const body =
    typeof contentOrPayload === "string"
      ? { content: contentOrPayload, filename }
      : { ...(contentOrPayload || {}), filename };
  return requestJson(`/api/notes/${encodeURIComponent(filename)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function createNote(data) {
  return requestJson("/api/notes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteNote(filename) {
  return requestJson(`/api/notes/${encodeURIComponent(filename)}`, {
    method: "DELETE",
  });
}

// Multi-Method Sync (Config, Git, External Folder, LAN Peer Sync)
export function fetchSyncConfig() {
  return requestJson("/api/sync/config");
}

export function updateSyncConfig(config) {
  return requestJson("/api/sync/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
}

export function fetchSyncStatus() {
  return requestJson("/api/sync/status");
}

export function runGitSync(data = {}) {
  return requestJson("/api/sync/git", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function runExternalSync(data = {}) {
  return requestJson("/api/sync/external", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function fetchLanStatus() {
  return requestJson("/api/sync/lan/status");
}

export function fetchLanPeers() {
  return requestJson("/api/sync/lan/peers");
}

export function toggleLanServer(enabled, port, token) {
  return requestJson("/api/sync/lan/server", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled, port, token }),
  });
}

export function syncLanPeer(data) {
  return requestJson("/api/sync/lan/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}
