export function encodeGitSyncQrPayload(config, includeToken = true) {
  const payload = {
    v: 1,
    t: "leahe_git",
    r: (config?.git_remote_url || "").trim(),
    b: (config?.git_branch || "main").trim() || "main",
    u: (config?.git_username || "").trim(),
    k: includeToken ? (config?.git_token || "").trim() : "",
    n: (config?.git_author_name || "").trim(),
    e: (config?.git_author_email || "").trim(),
  };
  return JSON.stringify(payload);
}

export function decodeGitSyncQrPayload(rawText) {
  if (!rawText || typeof rawText !== "string") return null;
  try {
    const parsed = JSON.parse(rawText.trim());
    if (!parsed || typeof parsed !== "object" || parsed.t !== "leahe_git") {
      return null;
    }
    const remoteUrl = typeof parsed.r === "string" ? parsed.r.trim() : "";
    if (!remoteUrl) return null;
    return {
      remote_url: remoteUrl,
      branch: (typeof parsed.b === "string" ? parsed.b.trim() : "") || "main",
      username: typeof parsed.u === "string" ? parsed.u.trim() : "",
      token: typeof parsed.k === "string" ? parsed.k.trim() : "",
      author_name: typeof parsed.n === "string" ? parsed.n.trim() : "",
      author_email: typeof parsed.e === "string" ? parsed.e.trim() : "",
    };
  } catch {
    return null;
  }
}
