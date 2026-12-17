// Minimal GitHub REST client for storing the Fern sync file in a repository.
// Uses fern.http.fetch; the Authorization header keeps the PAT as a host-side
// `${secret:token}` placeholder so the raw token never reaches plugin JavaScript.

import { base64DecodeText, base64EncodeText } from "./base64.js";

export const GITHUB_API_BASE = "https://api.github.com";
export const AUTH_HEADER_VALUE = "Bearer ${secret:token}";
const API_VERSION = "2022-11-28";

export class GitHubApiError extends Error {
  constructor(message, options = {}) {
    super(message || "GitHub API error");
    this.name = "GitHubApiError";
    this.status = Number(options.status || 0);
    this.code = options.code || "http";
    this.detail = options.detail || "";
    this.retryAfterSec = Number(options.retryAfterSec || 0);
  }
}

export class GitHubConflictError extends GitHubApiError {
  constructor(message, options = {}) {
    super(message || "GitHub file conflict", { ...options, code: "conflict" });
    this.name = "GitHubConflictError";
    this.conflict = true;
  }
}

export class GitHubValidationError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "GitHubValidationError";
    this.code = code || "validation";
  }
}

/**
 * @param {string} repo
 * @returns {{ owner: string, name: string, slug: string }}
 */
export function parseRepoSlug(repo) {
  const raw = String(repo ?? "").trim();
  const match = /^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/([A-Za-z0-9._-]+)$/.exec(raw);
  if (!match) {
    throw new GitHubValidationError("Repository must be in owner/repo format", "invalid_repo");
  }
  const owner = match[1];
  const name = match[2];
  if (name === "." || name === "..") {
    throw new GitHubValidationError("Repository name is invalid", "invalid_repo");
  }
  return { owner, name, slug: `${owner}/${name}` };
}

/**
 * @param {string} branch
 * @returns {string}
 */
export function normalizeBranchSetting(branch) {
  return String(branch ?? "").trim();
}

/**
 * @param {string} branch
 * @returns {string}
 */
export function validateBranchName(branch) {
  const value = normalizeBranchSetting(branch);
  if (!value) return "";
  if (value.length > 200) {
    throw new GitHubValidationError("Branch name is too long", "invalid_branch");
  }
  if (
    value.startsWith("/") ||
    value.endsWith("/") ||
    value.includes("//") ||
    value.includes("\\") ||
    /\s/.test(value) ||
    value.includes("..") ||
    /[\x00-\x1f\x7f~^:?*[\]@{}]/.test(value) ||
    value.endsWith(".lock") ||
    value.endsWith(".")
  ) {
    throw new GitHubValidationError("Branch name is not valid for Git", "invalid_branch");
  }
  return value;
}

/**
 * @param {string} path
 * @returns {string}
 */
export function validateSyncPath(path) {
  const raw = String(path ?? ".fern/sync.json").trim();
  if (!raw) {
    throw new GitHubValidationError("Sync file path is empty", "invalid_path");
  }
  if (raw.startsWith("/") || raw.endsWith("/") || raw.includes("\\") || raw.length > 400) {
    throw new GitHubValidationError("Sync file path must be a relative POSIX file path", "invalid_path");
  }
  const parts = raw.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === ".." || /[\x00-\x1f\x7f]/.test(part)) {
      throw new GitHubValidationError("Sync file path contains an invalid segment", "invalid_path");
    }
  }
  return parts.join("/");
}

function encodePath(path) {
  return path.split("/").map((part) => encodeURIComponent(part)).join("/");
}

function encodeBranchPath(branch) {
  return branch.split("/").map((part) => encodeURIComponent(part)).join("/");
}

function looksLikeConflict(response, data) {
  if (response.status === 409) return true;
  if (response.status !== 422) return false;
  const message = String(data?.message || response.text || "").toLowerCase();
  return (
    message.includes("sha") ||
    message.includes("already exists") ||
    message.includes("does not match") ||
    message.includes("not match")
  );
}

function classifyHttpError(response, data) {
  const status = response.status;
  const message = String(data?.message || response.text || `HTTP ${status}`).trim();
  const headers = response.headers || {};
  if (status === 401) {
    return new GitHubApiError(message, { status, code: "auth" });
  }
  if (status === 403 || status === 429) {
    const remaining = String(headers["x-ratelimit-remaining"] ?? "");
    const retryAfter = Number(headers["retry-after"] || 0);
    if (status === 429 || remaining === "0" || /rate limit/i.test(message)) {
      const reset = Number(headers["x-ratelimit-reset"] || 0);
      const resetIn = reset > 0 ? Math.max(0, reset - Math.floor(Date.now() / 1000)) : 0;
      return new GitHubApiError(message, {
        status,
        code: "rate_limit",
        retryAfterSec: retryAfter || resetIn,
      });
    }
    return new GitHubApiError(message, { status, code: "forbidden" });
  }
  if (status === 404) {
    return new GitHubApiError(message, { status, code: "not_found" });
  }
  if (status === 422) {
    const lower = message.toLowerCase();
    if (lower.includes("branch") && lower.includes("not found")) {
      return new GitHubApiError(message, { status, code: "branch_not_found" });
    }
    if (lower.includes("sha")) {
      return new GitHubConflictError(message, { status });
    }
  }
  return new GitHubApiError(message, { status, code: "http" });
}

/**
 * @param {{ http: { fetch: (url: string, options?: object) => Promise<any> }, authHeader?: string, apiBase?: string }} deps
 */
export function createGitHubRepoClient(deps) {
  const http = deps.http;
  if (!http || typeof http.fetch !== "function") {
    throw new Error("createGitHubRepoClient requires an http.fetch function");
  }
  const authHeader = deps.authHeader || AUTH_HEADER_VALUE;
  const apiBase = String(deps.apiBase || GITHUB_API_BASE).replace(/\/+$/, "");

  async function rawRequest(method, apiPath, options = {}) {
    const headers = {
      Accept: options.accept || "application/vnd.github+json",
      "X-GitHub-Api-Version": API_VERSION,
      Authorization: authHeader,
    };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const url = `${apiBase}${apiPath}${options.query ? `?${options.query}` : ""}`;
    const response = await http.fetch(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      timeoutMs: 20000,
    });
    const text = typeof response.text === "function"
      ? response.text()
      : String(response.body ?? "");
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    return {
      ok: Boolean(response.ok),
      status: Number(response.status || 0),
      headers: response.headers || {},
      text,
      data,
    };
  }

  function repoPath(owner, name) {
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  }

  async function getRepoInfo({ repo }) {
    const { owner, name } = parseRepoSlug(repo);
    const response = await rawRequest("GET", repoPath(owner, name));
    if (!response.ok) {
      throw classifyHttpError(response, response.data);
    }
    const defaultBranch = String(response.data?.default_branch || "main");
    return {
      defaultBranch,
      isPrivate: Boolean(response.data?.private),
      permissions: response.data?.permissions || null,
    };
  }

  async function getBranchRefSha({ owner, name, branch }) {
    const apiPath = `${repoPath(owner, name)}/git/ref/heads/${encodeBranchPath(branch)}`;
    const response = await rawRequest("GET", apiPath);
    if (response.ok) {
      return { exists: true, sha: String(response.data?.object?.sha || "") };
    }
    if (response.status === 404) {
      return { exists: false, sha: "" };
    }
    if (response.status === 409) {
      throw new GitHubApiError("Repository is empty", { status: 409, code: "empty_repo" });
    }
    throw classifyHttpError(response, response.data);
  }

  async function ensureBranch({ repo, branch }) {
    const { owner, name } = parseRepoSlug(repo);
    const normalized = validateBranchName(branch);
    const repoInfo = await getRepoInfo({ repo });
    const targetBranch = normalized || repoInfo.defaultBranch;
    if (!normalized) {
      return { branch: targetBranch, created: false };
    }
    const existing = await getBranchRefSha({ owner, name, branch: targetBranch });
    if (existing.exists) {
      return { branch: targetBranch, created: false };
    }
    const defaultRef = await getBranchRefSha({ owner, name, branch: repoInfo.defaultBranch });
    if (!defaultRef.exists || !defaultRef.sha) {
      throw new GitHubApiError("Repository is empty", { status: 409, code: "empty_repo" });
    }
    const response = await rawRequest("POST", `${repoPath(owner, name)}/git/refs`, {
      body: { ref: `refs/heads/${targetBranch}`, sha: defaultRef.sha },
    });
    if (response.ok) {
      return { branch: targetBranch, created: true };
    }
    // Another device may have created the branch between our GET and POST.
    if (response.status === 422) {
      const verify = await getBranchRefSha({ owner, name, branch: targetBranch });
      if (verify.exists) {
        return { branch: targetBranch, created: false };
      }
    }
    throw classifyHttpError(response, response.data);
  }

  async function getFile({ repo, branch, path }) {
    const { owner, name } = parseRepoSlug(repo);
    const safePath = validateSyncPath(path);
    const safeBranch = validateBranchName(branch);
    const query = safeBranch ? `ref=${encodeURIComponent(safeBranch)}` : "";
    const apiPath = `${repoPath(owner, name)}/contents/${encodePath(safePath)}`;
    const response = await rawRequest("GET", apiPath, { query });
    if (response.status === 404) {
      return { exists: false, sha: null, content: "", size: 0 };
    }
    if (!response.ok) {
      throw classifyHttpError(response, response.data);
    }
    const data = response.data || {};
    const sha = String(data.sha || "");
    let content = "";
    if (typeof data.content === "string" && data.encoding === "base64" && data.content.length > 0) {
      try {
        content = base64DecodeText(data.content);
      } catch (error) {
        throw new GitHubApiError(`Invalid base64 content: ${error.message}`, { code: "remote_format" });
      }
    } else {
      // GitHub omits base64 content for files over 1 MiB; request the raw media type.
      const rawResponse = await rawRequest("GET", apiPath, {
        query,
        accept: "application/vnd.github.raw+json",
      });
      if (!rawResponse.ok) {
        if (rawResponse.status === 404) {
          return { exists: false, sha: null, content: "", size: 0 };
        }
        throw classifyHttpError(rawResponse, rawResponse.data);
      }
      content = rawResponse.text;
    }
    return {
      exists: true,
      sha: sha || null,
      content,
      size: Number(data.size || 0),
    };
  }

  async function putFile({ repo, branch, path, content, sha, message }) {
    const { owner, name } = parseRepoSlug(repo);
    const safePath = validateSyncPath(path);
    const safeBranch = validateBranchName(branch);
    const body = {
      message: String(message || "fern-sync: update [skip ci]"),
      content: base64EncodeText(String(content ?? "")),
    };
    if (safeBranch) body.branch = safeBranch;
    if (sha) body.sha = sha;
    const response = await rawRequest("PUT", `${repoPath(owner, name)}/contents/${encodePath(safePath)}`, {
      body,
    });
    if (response.ok) {
      return {
        sha: String(response.data?.content?.sha || ""),
        commitSha: String(response.data?.commit?.sha || ""),
      };
    }
    if (looksLikeConflict(response, response.data)) {
      throw new GitHubConflictError(String(response.data?.message || "File changed on GitHub"), {
        status: response.status,
      });
    }
    throw classifyHttpError(response, response.data);
  }

  /**
   * Reads the sync file and makes sure the configured branch exists when the file is still missing.
   */
  async function readSyncFile({ repo, branch, path }) {
    const normalized = validateBranchName(branch);
    const safePath = validateSyncPath(path);
    let resolvedBranch = normalized;
    if (!resolvedBranch) {
      const info = await getRepoInfo({ repo });
      resolvedBranch = info.defaultBranch;
    }
    let file = await getFile({ repo, branch: resolvedBranch, path: safePath });
    if (!file.exists) {
      const ensured = await ensureBranch({ repo, branch: normalized });
      resolvedBranch = ensured.branch;
      // The configured branch may differ from the resolved default branch; the file
      // cannot exist yet on a branch we just created.
      file = await getFile({ repo, branch: resolvedBranch, path: safePath });
    }
    return { file, branch: resolvedBranch };
  }

  return {
    getRepoInfo,
    ensureBranch,
    getFile,
    putFile,
    readSyncFile,
  };
}

/**
 * @param {{ tasks?: number, lists?: number, deviceId?: string }} counts
 * @returns {string}
 */
export function buildCommitMessage(counts = {}) {
  const parts = [];
  if (counts.tasks) parts.push(`${counts.tasks} task${counts.tasks === 1 ? "" : "s"}`);
  if (counts.lists) parts.push(`${counts.lists} list${counts.lists === 1 ? "" : "s"}`);
  const suffix = parts.length ? ` (${parts.join(", ")})` : "";
  return `fern-sync: update${suffix} [skip ci]`;
}
