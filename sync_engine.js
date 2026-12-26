// Orchestrates Fern host API calls and the pure merge logic for GitHub repo sync.

import {
  cloneJson,
  createEmptyState,
  isPlainObject,
  listRecordsEqualForRemote,
  newId,
  normalizeChecklistItems,
  parseRemoteSyncText,
  planSync,
  serializeRemoteSyncFile,
  taskRemoteEqual,
  TASK_DRAFT_FIELDS,
} from "./sync_core.js";
import {
  buildCommitMessage,
  parseRepoSlug,
  validateBranchName,
  validateSyncPath,
} from "./github_api.js";
import { utf8ByteLength } from "./base64.js";

export const STATE_STORAGE_KEY = "gh_repo_sync_state_v1";
export const MAX_REMOTE_JSON_BYTES = 3 * 1024 * 1024;
export const MAX_STATE_JSON_BYTES = 4500 * 1024;
const MAX_CONFLICT_RETRIES = 4;

export class SyncEngineError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = "SyncEngineError";
    this.code = code || "sync_error";
    Object.assign(this, extra);
  }
}

function readBool(value, fallback) {
  if (value === true || value === "true" || value === 1 || value === "1") return true;
  if (value === false || value === "false" || value === 0 || value === "0") return false;
  return fallback;
}

export function readPluginConfig(host) {
  const settings = host.settings;
  const rawRepo = settings.get("repo");
  const rawBranch = settings.get("branch");
  const rawPath = settings.get("path");
  const repo = rawRepo === null || rawRepo === undefined ? "" : String(rawRepo).trim();
  const branch =
    rawBranch === null || rawBranch === undefined ? "fern-sync" : String(rawBranch).trim();
  const path =
    rawPath === null || rawPath === undefined ? ".fern/sync.json" : String(rawPath).trim();
  const autoSync = readBool(settings.get("auto_sync"), true);
  let intervalMin = Number(settings.get("interval_min"));
  if (!Number.isFinite(intervalMin)) intervalMin = 5;
  intervalMin = Math.min(1440, Math.max(1, Math.round(intervalMin)));
  let hasToken = false;
  try {
    hasToken = Boolean(typeof settings.hasSecret === "function" && settings.hasSecret("token"));
  } catch {
    hasToken = false;
  }

  let issue = null;
  let repoSlug = null;
  let normalizedBranch = branch;
  let normalizedPath = path;
  if (!repo) {
    issue = { code: "invalid_repo", message: "GitHub repository is not configured" };
  } else {
    try {
      repoSlug = parseRepoSlug(repo);
    } catch (error) {
      issue = { code: error.code || "invalid_repo", message: error.message };
    }
  }
  if (!issue) {
    try {
      normalizedBranch = validateBranchName(branch);
      normalizedPath = validateSyncPath(path);
    } catch (error) {
      issue = { code: error.code || "invalid_config", message: error.message };
    }
  }
  if (!issue && !hasToken) {
    issue = { code: "missing_token", message: "Personal Access Token is not set" };
  }

  return {
    repo,
    repoSlug,
    branch,
    resolvedBranchSetting: normalizedBranch,
    path: normalizedPath,
    autoSync,
    intervalMin,
    hasToken,
    issue,
    configured: !issue,
  };
}

export function shouldResetStateForLocation(state, config) {
  if (!state.target || typeof state.target !== "object") return false;
  return (
    state.target.repo !== config.repoSlug.slug ||
    state.target.branch !== config.resolvedBranchSetting ||
    state.target.path !== config.path
  );
}

function normalizeLoadedState(raw) {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }
  if (!isPlainObject(value) || value.version !== 1) {
    return createEmptyState();
  }
  return {
    ...createEmptyState(),
    ...value,
    reverse: {
      lists: isPlainObject(value.reverse?.lists) ? { ...value.reverse.lists } : {},
      tasks: isPlainObject(value.reverse?.tasks) ? { ...value.reverse.tasks } : {},
    },
    base: {
      lists: isPlainObject(value.base?.lists) ? { ...value.base.lists } : {},
      tasks: isPlainObject(value.base?.tasks) ? { ...value.base.tasks } : {},
    },
  };
}

export function remoteMapsEqual(a, b) {
  const aLists = a?.lists || {};
  const bLists = b?.lists || {};
  const aTasks = a?.tasks || {};
  const bTasks = b?.tasks || {};
  const aListKeys = Object.keys(aLists).sort();
  const bListKeys = Object.keys(bLists).sort();
  if (aListKeys.length !== bListKeys.length) return false;
  for (let i = 0; i < aListKeys.length; i += 1) {
    if (aListKeys[i] !== bListKeys[i]) return false;
    if (!listRecordsEqualForRemote(aLists[aListKeys[i]], bLists[bListKeys[i]])) return false;
  }
  const aTaskKeys = Object.keys(aTasks).sort();
  const bTaskKeys = Object.keys(bTasks).sort();
  if (aTaskKeys.length !== bTaskKeys.length) return false;
  for (let i = 0; i < aTaskKeys.length; i += 1) {
    if (aTaskKeys[i] !== bTaskKeys[i]) return false;
    if (!taskRemoteEqual(aTasks[aTaskKeys[i]], bTasks[bTaskKeys[i]])) return false;
  }
  return true;
}

function makeListDraft(record) {
  const draft = { name: record.name };
  if (record.color) draft.color = record.color;
  if (record.icon) draft.icon = record.icon;
  if (record.kind) draft.kind = record.kind;
  if (record.notes) draft.notes = record.notes;
  if (record.deadline) draft.deadline = record.deadline;
  return draft;
}

function makeTaskDraft(record, localListId, localParentId, options = {}) {
  const draft = {};
  for (const field of TASK_DRAFT_FIELDS) {
    draft[field] = record[field];
  }
  draft.listId = record.listId ? localListId : null;
  draft.parentId = record.parentId ? localParentId : null;
  draft.checklist = normalizeChecklistItems(record.checklist);
  if (options.stripRepeat) draft.repeat = null;
  return draft;
}

function makeTaskPatch(record, fields, localListId, localParentId) {
  const patch = {};
  for (const field of fields) {
    if (field === "listId") {
      patch.listId = record.listId ? localListId : null;
    } else if (field === "parentId") {
      patch.parentId = record.parentId ? localParentId : null;
    } else {
      patch[field] = record[field];
    }
  }
  return patch;
}

/**
 * @param {object} deps
 * @param {object} deps.host Fern host API object
 * @param {object} deps.client GitHub repo client
 * @param {() => number} [deps.now]
 * @param {(prefix: string) => string} [deps.makeId]
 * @param {() => void} [deps.notify]
 */
export function createSyncEngine(deps) {
  const host = deps.host;
  const client = deps.client;
  const now = typeof deps.now === "function" ? deps.now : () => Date.now();
  const makeId = typeof deps.makeId === "function" ? deps.makeId : (prefix) => newId(prefix, now());
  const notify = typeof deps.notify === "function" ? deps.notify : () => {};

  let stateCache = null;
  let syncing = false;
  let phase = "";

  function loadState() {
    if (stateCache) return stateCache;
    let raw = null;
    try {
      raw = host.storage.get(STATE_STORAGE_KEY);
    } catch {
      raw = null;
    }
    stateCache = normalizeLoadedState(raw);
    if (!stateCache.deviceId) {
      stateCache.deviceId = String(makeId("dev"));
    }
    return stateCache;
  }

  function saveState(state) {
    const text = JSON.stringify(state);
    if (utf8ByteLength(text) > MAX_STATE_JSON_BYTES) {
      throw new SyncEngineError(
        "state_too_large",
        "Fern plugin storage is almost full. Reduce sync data or contact support.",
      );
    }
    let result;
    try {
      result = host.storage.set(STATE_STORAGE_KEY, state);
    } catch (error) {
      throw new SyncEngineError("state_save_failed", error?.message || "Failed to save plugin state");
    }
    if (result === false) {
      throw new SyncEngineError("state_save_failed", "Failed to save plugin state");
    }
  }

  function persistError(errorInfo) {
    try {
      const state = loadState();
      state.lastError = errorInfo;
      saveState(state);
    } catch {
      // Best-effort status persistence only.
    }
  }

  function getStatus() {
    const state = loadState();
    const config = readPluginConfig(host);
    return {
      config: {
        repo: config.repo,
        branch: config.branch,
        path: config.path,
        autoSync: config.autoSync,
        intervalMin: config.intervalMin,
        hasToken: config.hasToken,
        configured: config.configured,
        issue: config.issue,
      },
      syncing,
      phase,
      lastSync: state.lastSync || null,
      lastError: state.lastError || null,
      trackedTasks: Object.keys(state.base?.tasks || {}).length,
      trackedLists: Object.keys(state.base?.lists || {}).length,
      mappedTasks: Object.keys(state.reverse?.tasks || {}).length,
      mappedLists: Object.keys(state.reverse?.lists || {}).length,
      deviceId: state.deviceId,
    };
  }

  function isSyncing() {
    return syncing;
  }

  function isConfigured() {
    return readPluginConfig(host).configured;
  }

  function prepareLocation(state, config) {
    if (!state.target || typeof state.target !== "object") {
      state.target = {
        repo: config.repoSlug.slug,
        branch: config.resolvedBranchSetting,
        path: config.path,
      };
      return false;
    }
    if (shouldResetStateForLocation(state, config)) {
      state.reverse = { lists: {}, tasks: {} };
      state.base = { lists: {}, tasks: {} };
      state.lastSync = null;
      state.lastError = null;
      state.target = {
        repo: config.repoSlug.slug,
        branch: config.resolvedBranchSetting,
        path: config.path,
      };
      return true;
    }
    return false;
  }

  function collectLocal() {
    const rawLists = host.lists && typeof host.lists.all === "function" ? host.lists.all() || [] : [];
    const rawTasks =
      host.tasks && typeof host.tasks.list === "function"
        ? host.tasks.list({ includeDeleted: true }) || []
        : [];
    let checklists = {};
    if (rawTasks.length > 0) {
      const canReadBatch = typeof host.tasks.checklists === "function";
      const canReadSingle = typeof host.tasks.checklist === "function";
      if (canReadBatch) {
        try {
          checklists = host.tasks.checklists(rawTasks.map((task) => task.id)) || {};
        } catch {
          checklists = null;
        }
      }
      if (checklists === null || (!canReadBatch && canReadSingle)) {
        checklists = {};
        for (const task of rawTasks) {
          if (!canReadSingle) {
            throw new SyncEngineError(
              "checklist_read_failed",
              "Fern did not provide checklist data; aborting sync to avoid wiping checklist items",
            );
          }
          try {
            checklists[task.id] = host.tasks.checklist(task.id) || [];
          } catch (error) {
            throw new SyncEngineError(
              "checklist_read_failed",
              `Failed to read checklist for task ${task.id}; aborting sync to avoid wiping checklist items`,
              { cause: error?.message || String(error) },
            );
          }
        }
      } else if (!canReadBatch && !canReadSingle) {
        throw new SyncEngineError(
          "checklist_read_failed",
          "Fern did not provide checklist data; aborting sync to avoid wiping checklist items",
        );
      }
    }
    return { lists: rawLists, tasks: rawTasks, checklists };
  }

  function applyLocalPlan(plan, config, afterApply) {
    const nextState = cloneJson(plan.nextState);
    const reverse = nextState.reverse;
    const targetTasks = plan.targetRemote?.tasks || {};
    const listRemoteToLocal = new Map();
    for (const [localId, remoteId] of Object.entries(reverse.lists || {})) {
      if (!listRemoteToLocal.has(remoteId)) listRemoteToLocal.set(remoteId, localId);
    }
    const taskRemoteToLocal = new Map();
    for (const [localId, remoteId] of Object.entries(reverse.tasks || {})) {
      if (!taskRemoteToLocal.has(remoteId)) taskRemoteToLocal.set(remoteId, localId);
    }

    const resolveListId = (remoteListId) => {
      if (!remoteListId) return null;
      return listRemoteToLocal.get(remoteListId) || null;
    };
    const resolveParentId = (remoteParentId) => {
      if (!remoteParentId) return null;
      const parentTarget = targetTasks[remoteParentId];
      if (!parentTarget || parentTarget.deleted) return null;
      return taskRemoteToLocal.get(remoteParentId) || null;
    };

    const applyCreate = (op, forceTopLevel) => {
      const record = op.record;
      if (!record || record.deleted) return;
      // A restore of a previously trashed task needs a new local task because Fern's
      // plugin API has no undelete call.
      for (const [oldLocalId, oldRemoteId] of Object.entries(reverse.tasks)) {
        if (oldRemoteId === op.remoteId) delete reverse.tasks[oldLocalId];
      }
      taskRemoteToLocal.delete(op.remoteId);
      const localListId = resolveListId(record.listId);
      const localParentId = forceTopLevel ? null : resolveParentId(record.parentId);
      const guardRepeat = record.completed === true && Boolean(record.repeat);
      const draft = makeTaskDraft(record, localListId, localParentId, { stripRepeat: guardRepeat });
      const created = host.tasks.create(draft);
      const localId = created && created.id;
      if (!localId) throw new Error("Fern did not return an id for the created task");
      reverse.tasks[localId] = op.remoteId;
      taskRemoteToLocal.set(op.remoteId, localId);

      const flagPatch = {};
      if (record.completed === true) flagPatch.completed = true;
      if (record.wontDo === true) flagPatch.wontDo = true;
      if (record.inProgress === true) flagPatch.inProgress = true;
      if (record.pinned === true) flagPatch.pinned = true;
      if (Object.keys(flagPatch).length > 0) {
        host.tasks.update(localId, flagPatch);
      }
      if (guardRepeat) {
        host.tasks.update(localId, { repeat: record.repeat });
      }
    };

    const batchFn = () => {
      for (const op of plan.localPlan.createLists || []) {
        if (listRemoteToLocal.has(op.remoteId)) continue;
        const created = host.lists.create(makeListDraft(op.record));
        const localId = created && created.id;
        if (!localId) throw new Error("Fern did not return an id for the created list");
        reverse.lists[localId] = op.remoteId;
        listRemoteToLocal.set(op.remoteId, localId);
      }
      for (const op of plan.localPlan.renameLists || []) {
        if (!op.name) continue;
        if (typeof host.lists.rename === "function") {
          const ok = host.lists.rename(op.localId, op.name);
          if (ok === false) throw new Error("Fern refused to rename a list");
        }
      }
      // Fern trashes a task's subtasks together with it. Detach active subtasks
      // that are still alive remotely before deleting their parent, otherwise the
      // cascade would trash them locally and propagate that deletion on the next sync.
      const deletingLocalIds = new Set(
        (plan.localPlan.deleteTasks || []).map((op) => op.localId),
      );
      if (deletingLocalIds.size > 0 && host.tasks && typeof host.tasks.get === "function") {
        for (const [localId, remoteId] of Object.entries(reverse.tasks || {})) {
          if (deletingLocalIds.has(localId)) continue;
          const target = plan.targetRemote?.tasks?.[remoteId];
          if (!target || target.deleted) continue;
          const localTask = host.tasks.get(localId);
          if (!localTask || !localTask.parentId || !deletingLocalIds.has(localTask.parentId)) {
            continue;
          }
          host.tasks.update(localId, { parentId: null });
        }
      }

      for (const op of plan.localPlan.deleteTasks || []) {
        const result = host.tasks.delete(op.localId);
        if (result === false) {
          // Task may already be gone in local trash; keep going.
        }
      }

      // Create tasks in parent-before-child order.
      const remaining = new Map();
      for (const op of plan.localPlan.createTasks || []) {
        if (op.record && !op.record.deleted) remaining.set(op.remoteId, op);
      }
      while (remaining.size > 0) {
        let progressed = false;
        for (const [remoteId, op] of Array.from(remaining.entries())) {
          const record = op.record;
          const parentId = record.parentId;
          if (
            parentId &&
            parentId !== remoteId &&
            !taskRemoteToLocal.has(parentId) &&
            remaining.has(parentId)
          ) {
            continue;
          }
          applyCreate(op, false);
          remaining.delete(remoteId);
          progressed = true;
        }
        if (!progressed) {
          for (const op of remaining.values()) {
            applyCreate(op, true);
          }
          break;
        }
      }

      for (const op of plan.localPlan.updateTasks || []) {
        const record = op.target;
        const patch = makeTaskPatch(
          record,
          op.fields,
          record.listId ? resolveListId(record.listId) : null,
          record.parentId ? resolveParentId(record.parentId) : null,
        );
        let repeatToRestore = null;
        if (patch.completed === true && record.repeat) {
          // Avoid Fern generating a fresh recurrence copy while replaying a completed
          // repeating task from another device.
          const localTask =
            host.tasks && typeof host.tasks.get === "function" ? host.tasks.get(op.localId) : null;
          if (localTask && localTask.repeat) {
            host.tasks.update(op.localId, { repeat: null });
          }
          delete patch.repeat;
          repeatToRestore = record.repeat;
        }
        if (Object.keys(patch).length > 0) {
          host.tasks.update(op.localId, patch);
        }
        if (repeatToRestore) {
          host.tasks.update(op.localId, { repeat: repeatToRestore });
        }
      }
    };

    const runApply = () => {
      batchFn();
      if (typeof afterApply === "function") {
        afterApply(nextState);
      }
    };
    if (typeof host.batch === "function") {
      host.batch(runApply);
    } else {
      runApply();
    }
    return nextState;
  }

  function errorToInfo(error) {
    if (error instanceof SyncEngineError) {
      return { code: error.code, message: error.message, status: error.status || 0 };
    }
    if (error && typeof error.code === "string") {
      return {
        code: error.code,
        message: error.message || error.code,
        status: error.status || 0,
      };
    }
    return {
      code: "network",
      message: error && error.message ? error.message : String(error),
      status: 0,
    };
  }

  async function runSync(config, reason) {
    const state = loadState();
    const reset = prepareLocation(state, config);
    const deviceId = state.deviceId;
    const conflictPolicy = host.settings.get("conflict_policy") || "lww";

    phase = "reading";
    notify();
    const repoInfo = await client.getRepoInfo({ repo: config.repoSlug.slug });
    if (!repoInfo.isPrivate) {
      throw new SyncEngineError(
        "public_repo",
        `Repository ${config.repoSlug.slug} is public. GitHub Sync stores tasks and notes as plain JSON, so use a private repository.`,
      );
    }

    const localSnapshot = collectLocal();
    const trackedLocalTasks =
      Object.keys(state.reverse?.tasks || {}).length + Object.keys(state.base?.tasks || {}).length;
    if (trackedLocalTasks > 0 && localSnapshot.tasks.length === 0) {
      throw new SyncEngineError(
        "local_snapshot_empty",
        "Fern returned no local tasks while sync state still tracks tasks; aborting sync to protect data.",
      );
    }

    let lastConflictError = null;
    for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt += 1) {
      phase = "reading";
      notify();
      const read = await client.readSyncFile({
        repo: config.repoSlug.slug,
        branch: config.resolvedBranchSetting,
        path: config.path,
      });
      const branch = read.branch;

      phase = "merging";
      notify();
      const remote = parseRemoteSyncText(read.file.content);
      const plan = planSync({
        state,
        local: localSnapshot,
        remote,
        now: now(),
        deviceId,
        makeId,
        conflictPolicy: conflictPolicy === "local" || conflictPolicy === "remote" ? conflictPolicy : "lww",
      });

      const targetRecordCount =
        Object.keys(plan.targetRemote.lists).length + Object.keys(plan.targetRemote.tasks).length;
      const needWrite =
        (read.file.exists && (plan.remoteChanged || !remoteMapsEqual(plan.targetRemote, remote))) ||
        (!read.file.exists && targetRecordCount > 0);

      let remoteText = "";
      let stateCheck = null;
      if (needWrite) {
        remoteText = serializeRemoteSyncFile(plan.targetRemote, now(), deviceId);
        if (utf8ByteLength(remoteText) > MAX_REMOTE_JSON_BYTES) {
          throw new SyncEngineError(
            "too_large",
            `Sync data is larger than ${Math.floor(MAX_REMOTE_JSON_BYTES / (1024 * 1024))} MiB.`,
          );
        }
        // Check the future state size before uploading; newly created local ids are tiny.
        stateCheck = cloneJson(plan.nextState);
        stateCheck.lastSync = { at: now() };
        if (utf8ByteLength(JSON.stringify(stateCheck)) > MAX_STATE_JSON_BYTES) {
          throw new SyncEngineError("too_large", "Local sync state would exceed plugin storage limit.");
        }
      }

      if (needWrite) {
        phase = "uploading";
        notify();
        try {
          await client.putFile({
            repo: config.repoSlug.slug,
            branch,
            path: config.path,
            content: remoteText,
            sha: read.file.exists ? read.file.sha : null,
            message: buildCommitMessage({
              tasks: plan.stats.tasksPushed,
              lists: plan.stats.listsPushed,
            }),
          });
        } catch (error) {
          if (error && (error.conflict || error.code === "conflict")) {
            lastConflictError = error;
            continue;
          }
          throw error;
        }
      }

      phase = "applying";
      notify();
      const nextState = applyLocalPlan(plan, config, (appliedState) => {
        appliedState.deviceId = deviceId;
        appliedState.target = {
          repo: config.repoSlug.slug,
          branch: config.resolvedBranchSetting,
          path: config.path,
        };
        appliedState.lastSync = {
          at: now(),
          reason: reason || "",
          tasksPushed: plan.stats.tasksPushed,
          tasksPulled: plan.stats.tasksPulled,
          listsPushed: plan.stats.listsPushed,
          listsPulled: plan.stats.listsPulled,
          conflicts: plan.stats.conflicts,
          remoteChanged: needWrite,
          branch,
          resetState: reset || undefined,
        };
        appliedState.lastError = null;
        saveState(appliedState);
        stateCache = appliedState;
      });
      return {
        ok: true,
        stats: plan.stats,
        remoteChanged: needWrite,
        branch,
        resetState: reset,
        lastSync: nextState.lastSync,
      };
    }
    throw new SyncEngineError(
      "conflict_retry_exhausted",
      lastConflictError?.message || "GitHub file kept changing during sync",
      { status: lastConflictError?.status || 409 },
    );
  }

  async function syncNow(options = {}) {
    if (syncing) {
      return {
        ok: false,
        skipped: true,
        code: "busy",
        message: "Sync is already running",
      };
    }
    const config = readPluginConfig(host);
    if (!config.configured) {
      return {
        ok: false,
        skipped: true,
        code: config.issue?.code || "not_configured",
        message: config.issue?.message || "Plugin is not configured",
      };
    }
    syncing = true;
    phase = "reading";
    notify();
    try {
      return await runSync(config, options.reason || (options.manual ? "manual" : "auto"));
    } catch (error) {
      const info = errorToInfo(error);
      persistError({ at: now(), ...info });
      return { ok: false, ...info };
    } finally {
      syncing = false;
      phase = "";
      notify();
    }
  }

  return {
    syncNow,
    getStatus,
    isSyncing,
    isConfigured,
    collectLocal,
    loadState,
  };
}
