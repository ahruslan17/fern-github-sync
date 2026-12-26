// Pure two-way merge engine for Fern tasks and lists stored as JSON in a GitHub repo.
// No host or network access here: everything is deterministic and unit-testable.

export const REMOTE_SCHEMA_VERSION = 1;
const REMOTE_APP_ID = "com.ahruslan.fern-github-sync";

export const TASK_FIELDS = [
  "title",
  "notes",
  "listId",
  "parentId",
  "kind",
  "priority",
  "dueDate",
  "dueTime",
  "deadline",
  "endDate",
  "endTime",
  "startDate",
  "scheduleBucket",
  "horizon",
  "repeat",
  "tags",
  "checklist",
  "completed",
  "wontDo",
  "inProgress",
  "pinned",
  "location",
  "timezone",
  "isFloating",
  "constantReminder",
  "reminders",
];

export const TASK_BOOLEAN_FIELDS = ["completed", "wontDo", "inProgress", "pinned"];
export const TASK_DRAFT_FIELDS = [
  "title",
  "notes",
  "listId",
  "parentId",
  "kind",
  "priority",
  "dueDate",
  "dueTime",
  "deadline",
  "endDate",
  "endTime",
  "startDate",
  "scheduleBucket",
  "horizon",
  "repeat",
  "tags",
  "checklist",
  "location",
  "timezone",
  "isFloating",
  "constantReminder",
  "reminders",
];
export const LIST_FIELDS = ["name", "color", "icon", "kind", "notes", "deadline"];

export class RemoteFormatError extends Error {
  constructor(message) {
    super(message || "Invalid remote sync file");
    this.name = "RemoteFormatError";
    this.code = "remote_format";
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}(?::\d{2})?$/;

let idCounter = 0;

/**
 * @param {string} prefix
 * @param {number} [now]
 * @returns {string}
 */
export function newId(prefix = "id", now = Date.now()) {
  idCounter = (idCounter + 1) % 1679616;
  const stamp = Math.floor(Number(now) || Date.now()).toString(36);
  const random = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `${prefix}_${stamp}${random}${idCounter.toString(36)}`;
}

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function cloneJson(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === "object") {
    const aKeys = Object.keys(a).filter((k) => a[k] !== undefined);
    const bKeys = Object.keys(b).filter((k) => b[k] !== undefined);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

export function defaultTaskField(field) {
  switch (field) {
    case "title":
      return "Untitled";
    case "notes":
      return "";
    case "listId":
    case "parentId":
    case "dueDate":
    case "dueTime":
    case "deadline":
    case "endDate":
    case "endTime":
    case "startDate":
    case "horizon":
    case "repeat":
    case "location":
    case "timezone":
      return null;
    case "kind":
      return "task";
    case "priority":
      return "none";
    case "scheduleBucket":
      return "none";
    case "tags":
      return [];
    case "checklist":
      return [];
    case "completed":
    case "wontDo":
    case "inProgress":
    case "pinned":
      return false;
    case "isFloating":
    case "constantReminder":
      return false;
    case "reminders":
      return [];
    default:
      return null;
  }
}

function cleanId(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function cleanDate(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return DATE_RE.test(trimmed) ? trimmed : null;
}

function cleanTime(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!TIME_RE.test(trimmed)) return null;
  return trimmed.slice(0, 5);
}

function cleanChecklist(value) {
  const source = Array.isArray(value) ? value : [];
  const out = [];
  for (const item of source) {
    if (typeof item === "string") {
      if (item.trim()) out.push({ title: item, completed: false });
    } else if (isPlainObject(item) && typeof item.title === "string" && item.title.trim()) {
      out.push({ title: item.title, completed: item.completed === true });
    }
  }
  return out;
}

export function normalizeChecklistItems(value) {
  return cleanChecklist(value);
}

export function normalizeTaskFieldValue(field, value) {
  switch (field) {
    case "title": {
      const title = typeof value === "string" ? value.trim() : "";
      return title || "Untitled";
    }
    case "notes":
      return typeof value === "string" ? value : "";
    case "listId":
    case "parentId":
      return cleanId(value);
    case "kind":
      return value === "note" ? "note" : "task";
    case "priority":
      return value === "low" || value === "medium" || value === "high" ? value : "none";
    case "dueDate":
    case "deadline":
    case "endDate":
    case "startDate":
      return cleanDate(value);
    case "dueTime":
    case "endTime":
      return cleanTime(value);
    case "scheduleBucket":
      return value === "evening" || value === "someday" ? value : "none";
    case "horizon":
    case "repeat": {
      if (typeof value !== "string") return null;
      const trimmed = value.trim();
      return trimmed || null;
    }
    case "tags": {
      const source = Array.isArray(value) ? value : [];
      const unique = new Set();
      for (const tag of source) {
        if (typeof tag === "string" && tag.length > 0) unique.add(tag);
      }
      return Array.from(unique).sort();
    }
    case "checklist":
      return cleanChecklist(value);
    case "completed":
    case "wontDo":
    case "inProgress":
    case "pinned":
    case "isFloating":
    case "constantReminder":
      return value === true;
    case "location":
    case "timezone": {
      if (typeof value !== "string") return null;
      const trimmed = value.trim();
      return trimmed || null;
    }
    case "reminders": {
      const source = Array.isArray(value) ? value : [];
      const unique = new Set();
      for (const raw of source) {
        const n = Number(raw);
        if (Number.isFinite(n)) unique.add(Math.trunc(n));
      }
      return Array.from(unique).sort((a, b) => a - b);
    }
    default:
      return value ?? null;
  }
}

/**
 * @param {string} id
 * @param {Record<string, unknown>} fields
 * @param {object} [meta]
 */
export function buildActiveTaskRecord(id, fields, meta = {}) {
  const record = { id, deleted: false };
  for (const field of TASK_FIELDS) {
    record[field] = normalizeTaskFieldValue(field, fields[field] ?? defaultTaskField(field));
  }
  const originId = cleanId(meta.originId);
  if (originId) record.originId = originId;
  const updatedAt = Number(meta.updatedAt);
  record.updatedAt = Number.isFinite(updatedAt) && updatedAt > 0 ? Math.floor(updatedAt) : 0;
  record.updatedBy = typeof meta.updatedBy === "string" ? meta.updatedBy : "";
  return record;
}

/**
 * @param {string} id
 * @param {number} updatedAt
 * @param {string} updatedBy
 */
export function makeTaskTombstone(id, updatedAt, updatedBy) {
  const stamp = Number(updatedAt);
  return {
    id,
    deleted: true,
    updatedAt: Number.isFinite(stamp) && stamp > 0 ? Math.floor(stamp) : 0,
    updatedBy: typeof updatedBy === "string" ? updatedBy : "",
  };
}

/**
 * @param {unknown} raw
 * @param {string} id
 */
export function normalizeTaskRecord(raw, id) {
  if (!isPlainObject(raw)) {
    throw new RemoteFormatError(`Task ${id} is not an object`);
  }
  if (raw.deleted === true) {
    return makeTaskTombstone(id, Number(raw.updatedAt) || 0, String(raw.updatedBy || ""));
  }
  if (typeof raw.title !== "string" || !raw.title.trim()) {
    throw new RemoteFormatError(`Task ${id} has an empty title`);
  }
  const fields = {};
  for (const field of TASK_FIELDS) {
    fields[field] = normalizeTaskFieldValue(field, raw[field] ?? defaultTaskField(field));
  }
  return buildActiveTaskRecord(id, fields, {
    originId: raw.originId,
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  });
}

function cleanNullableText(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

/**
 * @param {Record<string, unknown>} fields
 * @param {object} [meta]
 */
export function buildListRecord(fields, meta = {}) {
  const record = {
    id: String(meta.id || ""),
    name: typeof fields.name === "string" ? fields.name.trim() : "",
    color: cleanNullableText(fields.color),
    icon: cleanNullableText(fields.icon),
    kind: fields.kind === "note" ? "note" : "task",
    notes: typeof fields.notes === "string" ? fields.notes : "",
    deadline: cleanDate(fields.deadline),
  };
  const originId = cleanId(meta.originId);
  if (originId) record.originId = originId;
  const updatedAt = Number(meta.updatedAt);
  record.updatedAt = Number.isFinite(updatedAt) && updatedAt > 0 ? Math.floor(updatedAt) : 0;
  record.updatedBy = typeof meta.updatedBy === "string" ? meta.updatedBy : "";
  return record;
}

/**
 * @param {unknown} raw
 * @param {string} id
 */
export function normalizeListRecord(raw, id) {
  if (!isPlainObject(raw)) {
    throw new RemoteFormatError(`List ${id} is not an object`);
  }
  if (typeof raw.name !== "string" || !raw.name.trim()) {
    throw new RemoteFormatError(`List ${id} has an empty name`);
  }
  return buildListRecord(raw, {
    id,
    originId: raw.originId,
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  });
}

export function createEmptyState() {
  return {
    version: 1,
    deviceId: "",
    reverse: { lists: {}, tasks: {} },
    base: { lists: {}, tasks: {} },
    lastSync: null,
    lastError: null,
  };
}

export function createEmptyRemote() {
  return { lists: {}, tasks: {} };
}

/**
 * Parses and validates the JSON file stored in the GitHub repository.
 * @param {string} text
 */
export function parseRemoteSyncText(text) {
  if (!text || !String(text).trim()) {
    return createEmptyRemote();
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new RemoteFormatError(`Remote file is invalid JSON: ${error.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new RemoteFormatError("Remote file must contain a JSON object");
  }
  if (parsed.schema !== REMOTE_SCHEMA_VERSION) {
    throw new RemoteFormatError(`Unsupported remote schema version: ${String(parsed.schema)}`);
  }
  const listsRaw = parsed.lists === undefined ? {} : parsed.lists;
  const tasksRaw = parsed.tasks === undefined ? {} : parsed.tasks;
  if (!isPlainObject(listsRaw) || !isPlainObject(tasksRaw)) {
    throw new RemoteFormatError("Remote file lists/tasks must be objects");
  }
  const lists = {};
  for (const id of Object.keys(listsRaw).sort()) {
    const raw = listsRaw[id];
    if (isPlainObject(raw) && raw.deleted === true) {
      // Lists are never deleted by this plugin; ignore malformed tombstones.
      continue;
    }
    lists[id] = normalizeListRecord(raw, id);
  }
  const tasks = {};
  for (const id of Object.keys(tasksRaw).sort()) {
    tasks[id] = normalizeTaskRecord(tasksRaw[id], id);
  }
  return { lists, tasks };
}

function serializeTaskRecordForRemote(record) {
  if (record.deleted) {
    return {
      id: record.id,
      deleted: true,
      updatedAt: record.updatedAt || 0,
      updatedBy: record.updatedBy || "",
    };
  }
  const out = { id: record.id, deleted: false };
  if (record.originId) out.originId = record.originId;
  for (const field of TASK_FIELDS) {
    out[field] = record[field];
  }
  out.updatedAt = record.updatedAt || 0;
  out.updatedBy = record.updatedBy || "";
  return out;
}

function serializeListRecordForRemote(record) {
  const out = { id: record.id, name: record.name };
  if (record.color !== null && record.color !== undefined) out.color = record.color;
  if (record.icon !== null && record.icon !== undefined) out.icon = record.icon;
  out.kind = record.kind;
  out.notes = record.notes || "";
  if (record.deadline !== null && record.deadline !== undefined) out.deadline = record.deadline;
  if (record.originId) out.originId = record.originId;
  out.updatedAt = record.updatedAt || 0;
  out.updatedBy = record.updatedBy || "";
  return out;
}

/**
 * Serializes merged remote records into a stable, compact JSON document.
 */
export function serializeRemoteSyncFile(remote, updatedAt, updatedBy) {
  const lists = {};
  for (const id of Object.keys(remote.lists || {}).sort()) {
    lists[id] = serializeListRecordForRemote(remote.lists[id]);
  }
  const tasks = {};
  for (const id of Object.keys(remote.tasks || {}).sort()) {
    tasks[id] = serializeTaskRecordForRemote(remote.tasks[id]);
  }
  const file = {
    schema: REMOTE_SCHEMA_VERSION,
    app: REMOTE_APP_ID,
    updatedAt: Math.floor(Number(updatedAt) || Date.now()),
    updatedBy: String(updatedBy || ""),
    lists,
    tasks,
  };
  return JSON.stringify(file);
}

export function taskFieldsEqual(a, b) {
  if (!a || !b) return false;
  if (Boolean(a.deleted) !== Boolean(b.deleted)) return false;
  if (a.deleted) return true;
  for (const field of TASK_FIELDS) {
    if (!deepEqual(a[field], b[field])) return false;
  }
  return true;
}

export function taskRemoteEqual(a, b) {
  if (!a || !b) return false;
  if (!taskFieldsEqual(a, b)) return false;
  if (a.deleted) return true;
  return (a.originId || null) === (b.originId || null);
}

export function taskChangedFields(local, target) {
  const changed = [];
  if (!local || !target) return changed;
  if (Boolean(local.deleted) !== Boolean(target.deleted)) return changed;
  if (local.deleted) return changed;
  for (const field of TASK_FIELDS) {
    if (!deepEqual(local[field], target[field])) changed.push(field);
  }
  return changed;
}

export function listRecordsEqualForRemote(a, b) {
  if (!a || !b) return false;
  for (const field of LIST_FIELDS) {
    if (!deepEqual(a[field], b[field])) return false;
  }
  return (a.originId || null) === (b.originId || null);
}

/**
 * Picks a deterministic winner when both sides changed the same field.
 */
export function pickSide(local, remote, ctx = {}) {
  const policy = ctx.conflictPolicy || "lww";
  if (policy === "local") return "local";
  if (policy === "remote") return "remote";
  const localTs = Number(local?.updatedAt || 0);
  const remoteTs = Number(remote?.updatedAt || 0);
  if (localTs !== remoteTs) return localTs > remoteTs ? "local" : "remote";
  const localBy = String(local?.updatedBy || "");
  const remoteBy = String(remote?.updatedBy || "");
  if (localBy !== remoteBy) return localBy > remoteBy ? "local" : "remote";
  return "local";
}

function pickField(baseValue, localValue, remoteValue, chooseLocal) {
  const localSameBase = deepEqual(localValue, baseValue);
  const remoteSameBase = deepEqual(remoteValue, baseValue);
  if (localSameBase && remoteSameBase) {
    return { value: localValue, conflict: false };
  }
  if (localSameBase) {
    return { value: remoteValue, conflict: false };
  }
  if (remoteSameBase) {
    return { value: localValue, conflict: false };
  }
  if (deepEqual(localValue, remoteValue)) {
    return { value: localValue, conflict: false };
  }
  return {
    value: chooseLocal ? localValue : remoteValue,
    conflict: true,
  };
}

function mergeListRecord(base, local, incoming, ctx) {
  const result = { target: null, remoteChanged: false, conflict: false };
  if (!base) {
    if (!local && !incoming) return result;
    if (local && !incoming) {
      result.target = buildListRecord(local, {
        id: local.id,
        originId: local.originId,
        updatedAt: local.updatedAt || ctx.now,
        updatedBy: ctx.deviceId,
      });
      result.remoteChanged = true;
      return result;
    }
    if (!local && incoming) {
      result.target = cloneJson(incoming);
      return result;
    }
    if (local.name === incoming.name) {
      result.target = cloneJson(incoming);
      return result;
    }
    result.conflict = true;
    if (pickSide(local, incoming, ctx) === "local") {
      result.target = buildListRecord(local, {
        id: local.id,
        originId: local.originId || incoming.originId,
        updatedAt: Math.max(local.updatedAt || 0, incoming.updatedAt || 0) || ctx.now,
        updatedBy: ctx.deviceId,
      });
      result.remoteChanged = true;
    } else {
      result.target = cloneJson(incoming);
    }
    return result;
  }

  const remoteEff = incoming || base;
  if (!local) {
    if (incoming) {
      result.target = cloneJson(incoming);
    } else {
      result.target = cloneJson(base);
      result.remoteChanged = true;
    }
    return result;
  }

  const lChanged = local.name !== base.name;
  const rChanged = remoteEff.name !== base.name;
  let name;
  let conflict = false;
  if (!lChanged && !rChanged) name = local.name;
  else if (!lChanged) name = remoteEff.name;
  else if (!rChanged) name = local.name;
  else if (local.name === remoteEff.name) name = local.name;
  else {
    conflict = true;
    name = pickSide(local, remoteEff, ctx) === "local" ? local.name : remoteEff.name;
  }

  result.conflict = conflict;
  if (incoming && incoming.name === name) {
    result.target = cloneJson(incoming);
    return result;
  }

  const template = incoming || base;
  const originId = base.originId || (incoming && incoming.originId) || local.originId;
  result.target = buildListRecord(
    { ...template, name },
    {
      id: template.id,
      originId,
      updatedAt: Math.max(base.updatedAt || 0, local.updatedAt || 0, incoming?.updatedAt || 0) || ctx.now,
      updatedBy: ctx.deviceId,
    },
  );
  result.remoteChanged = true;
  return result;
}

function mergeTaskRecord(base, local, incoming, ctx) {
  const localId = local?.id || base?.id || incoming?.id;
  if (!base) {
    if (!incoming) {
      if (!local) return { target: null, remoteChanged: false, conflict: false, conflicts: 0 };
      if (local.deleted) {
        return {
          target: makeTaskTombstone(local.id, local.updatedAt || ctx.now, ctx.deviceId),
          remoteChanged: true,
          conflict: false,
          conflicts: 0,
        };
      }
      return {
        target: buildActiveTaskRecord(local.id, local, {
          originId: local.originId,
          updatedAt: local.updatedAt || ctx.now,
          updatedBy: ctx.deviceId,
        }),
        remoteChanged: true,
        conflict: false,
        conflicts: 0,
      };
    }
    if (!local) {
      return { target: cloneJson(incoming), remoteChanged: false, conflict: false, conflicts: 0 };
    }
    if (taskFieldsEqual(local, incoming)) {
      return { target: cloneJson(incoming), remoteChanged: false, conflict: false, conflicts: 0 };
    }
    const chooseLocal = pickSide(local, incoming, ctx) === "local";
    if (chooseLocal) {
      const target = local.deleted
        ? makeTaskTombstone(
            local.id,
            Math.max(local.updatedAt || 0, incoming.updatedAt || 0) || ctx.now,
            ctx.deviceId,
          )
        : finalizeMergedTask(local, base, local, incoming, ctx);
      return { target, remoteChanged: !taskRemoteEqual(target, incoming), conflict: true, conflicts: 1 };
    }
    return { target: cloneJson(incoming), remoteChanged: false, conflict: true, conflicts: 1 };
  }

  const remoteMissing = !incoming;
  const remoteEff = incoming || base;
  if (local.deleted && remoteEff.deleted) {
    const target = incoming ? cloneJson(incoming) : cloneJson(base);
    return { target, remoteChanged: remoteMissing, conflict: false, conflicts: 0 };
  }

  const bDel = base.deleted === true;
  const lDel = local.deleted === true;
  const rDel = remoteEff.deleted === true;
  const chooseLocal = pickSide(local, remoteEff, ctx) === "local";
  const delRes = pickField(bDel, lDel, rDel, chooseLocal);
  let conflicts = delRes.conflict ? 1 : 0;

  if (delRes.value) {
    let target;
    if (incoming && incoming.deleted) {
      target = cloneJson(incoming);
    } else {
      target = makeTaskTombstone(
        localId,
        Math.max(base.updatedAt || 0, local.updatedAt || 0, remoteEff.updatedAt || 0) || ctx.now,
        ctx.deviceId,
      );
    }
    return {
      target,
      remoteChanged: remoteMissing || !taskRemoteEqual(target, incoming),
      conflict: conflicts > 0,
      conflicts,
    };
  }

  const fields = {};
  for (const field of TASK_FIELDS) {
    const bv = bDel ? undefined : base[field];
    const lv = lDel ? undefined : local[field];
    const rv = rDel ? undefined : remoteEff[field];
    const res = pickField(bv, lv, rv, chooseLocal);
    let value = res.value;
    if (value === undefined) {
      value =
        !lDel && local[field] !== undefined
          ? local[field]
          : !rDel && remoteEff[field] !== undefined
            ? remoteEff[field]
            : !bDel && base[field] !== undefined
              ? base[field]
              : defaultTaskField(field);
    }
    fields[field] = normalizeTaskFieldValue(field, value);
    if (res.conflict) conflicts += 1;
  }

  const merged = buildActiveTaskRecord(localId, fields, { updatedAt: 0, updatedBy: ctx.deviceId });
  const target = finalizeMergedTask(merged, base, local, incoming, ctx);
  return {
    target,
    remoteChanged: remoteMissing || !taskRemoteEqual(target, incoming),
    conflict: conflicts > 0,
    conflicts,
  };
}

function finalizeMergedTask(candidate, base, local, incoming, ctx) {
  if (candidate.deleted) {
    const tombstone = makeTaskTombstone(
      candidate.id,
      Math.max(
        Number(base?.updatedAt || 0),
        Number(local?.updatedAt || 0),
        Number(incoming?.updatedAt || 0),
        Number(candidate.updatedAt || 0),
      ) || ctx.now,
      ctx.deviceId,
    );
    return tombstone;
  }
  const target = buildActiveTaskRecord(candidate.id, candidate, {
    originId:
      (base && !base.deleted && base.originId) ||
      (incoming && !incoming.deleted && incoming.originId) ||
      (local && !local.deleted && local.originId) ||
      candidate.originId,
    updatedAt: 0,
    updatedBy: ctx.deviceId,
  });
  if (incoming && !incoming.deleted && taskRemoteEqual(target, incoming)) {
    return cloneJson(incoming);
  }
  target.originId = target.originId || undefined;
  if (!target.originId) delete target.originId;
  target.updatedAt =
    Math.max(
      Number(base?.updatedAt || 0),
      Number(local?.updatedAt || 0),
      Number(incoming?.updatedAt || 0),
    ) || ctx.now;
  target.updatedBy = ctx.deviceId;
  return target;
}

function nextUniqueId(prefix, makeId, used) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const id = String(makeId(prefix));
    if (id && !used.has(id)) {
      used.add(id);
      return id;
    }
  }
  throw new Error(`Unable to allocate a unique ${prefix} id`);
}

function sortedKeys(record) {
  return Object.keys(record).sort();
}

/**
 * Plans a full two-way sync.
 *
 * @param {object} params
 * @param {object} params.state Persistent state
 * @param {{lists: object[], tasks: object[], checklists?: Record<string, object[]>}} params.local
 * @param {{lists: object, tasks: object}} params.remote Parsed remote file records
 * @param {number} params.now
 * @param {string} params.deviceId
 * @param {(prefix: string) => string} [params.makeId]
 * @param {"lww"|"local"|"remote"} [params.conflictPolicy]
 */
export function planSync({
  state,
  local,
  remote,
  now,
  deviceId,
  makeId = (prefix) => newId(prefix, now),
  conflictPolicy = "lww",
}) {
  const baseLists = isPlainObject(state?.base?.lists) ? state.base.lists : {};
  const baseTasks = isPlainObject(state?.base?.tasks) ? state.base.tasks : {};
  const remoteLists = isPlainObject(remote?.lists) ? remote.lists : {};
  const remoteTasks = isPlainObject(remote?.tasks) ? remote.tasks : {};
  const rawLists = Array.isArray(local?.lists) ? local.lists : [];
  const rawTasks = Array.isArray(local?.tasks) ? local.tasks : [];
  const checklists = isPlainObject(local?.checklists) ? local.checklists : {};
  const rawListsById = new Map(rawLists.map((l) => [l.id, l]));
  const rawTasksById = new Map(rawTasks.map((t) => [t.id, t]));
  const ctx = { now: Number(now) || Date.now(), deviceId: String(deviceId || ""), conflictPolicy };

  const stats = {
    tasksPushed: 0,
    tasksPulled: 0,
    listsPushed: 0,
    listsPulled: 0,
    conflicts: 0,
  };
  const localPlan = {
    createLists: [],
    renameLists: [],
    createTasks: [],
    updateTasks: [],
    deleteTasks: [],
  };

  // -------------------------------------------------------------------------
  // 1. Resolve local list <-> remote id mappings
  // -------------------------------------------------------------------------
  const nextReverseLists = {};
  const claimedListRemote = new Set();
  const inputReverseLists = isPlainObject(state?.reverse?.lists) ? state.reverse.lists : {};
  for (const localId of Object.keys(inputReverseLists)) {
    const remoteId = inputReverseLists[localId];
    if (!remoteId || claimedListRemote.has(remoteId)) continue;
    const hasRaw = rawListsById.has(localId);
    const hasRemote = Boolean(remoteLists[remoteId] || baseLists[remoteId]);
    if (hasRaw && !hasRemote) continue; // stale mapping: local list gets a new id below
    if (!hasRaw && !hasRemote) continue;
    nextReverseLists[localId] = remoteId;
    claimedListRemote.add(remoteId);
  }
  const allKnownListIds = new Set([...claimedListRemote, ...sortedKeys(remoteLists), ...sortedKeys(baseLists)]);
  const sortedRawLists = rawLists.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const raw of sortedRawLists) {
    if (!raw || !raw.id || nextReverseLists[raw.id]) continue;
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    let adopted = null;
    for (const remoteId of sortedKeys(remoteLists)) {
      if (claimedListRemote.has(remoteId)) continue;
      const candidate = remoteLists[remoteId];
      if (candidate && typeof candidate.name === "string" && candidate.name.trim() === name) {
        adopted = remoteId;
        break;
      }
    }
    if (adopted) {
      nextReverseLists[raw.id] = adopted;
      claimedListRemote.add(adopted);
    } else {
      const remoteId = nextUniqueId("l", makeId, allKnownListIds);
      nextReverseLists[raw.id] = remoteId;
      claimedListRemote.add(remoteId);
    }
  }

  const inverseListByRemote = new Map();
  for (const localId of Object.keys(nextReverseLists).sort()) {
    const remoteId = nextReverseLists[localId];
    if (!inverseListByRemote.has(remoteId)) inverseListByRemote.set(remoteId, localId);
  }

  // Local list snapshots, keyed by remote id.
  const localListRecords = new Map();
  for (const raw of rawLists) {
    if (!raw || !raw.id) continue;
    const remoteId = nextReverseLists[raw.id];
    if (!remoteId) continue;
    const base = baseLists[remoteId];
    const incoming = remoteLists[remoteId];
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    const sameAsBase = base && base.name === name;
    const updatedAt = sameAsBase ? base.updatedAt || ctx.now : ctx.now;
    const originId = base?.originId || incoming?.originId || raw.id;
    localListRecords.set(
      remoteId,
      buildListRecord(raw, {
        id: remoteId,
        originId,
        updatedAt,
        updatedBy: ctx.deviceId,
      }),
    );
  }

  // -------------------------------------------------------------------------
  // 2. Resolve local task <-> remote id mappings
  // -------------------------------------------------------------------------
  const nextReverseTasks = {};
  const claimedTaskRemote = new Set();
  const inputReverseTasks = isPlainObject(state?.reverse?.tasks) ? state.reverse.tasks : {};
  for (const localId of Object.keys(inputReverseTasks)) {
    const remoteId = inputReverseTasks[localId];
    if (!remoteId || claimedTaskRemote.has(remoteId)) continue;
    const hasRaw = rawTasksById.has(localId);
    const hasRemote = Boolean(remoteTasks[remoteId] || baseTasks[remoteId]);
    if (hasRaw && !hasRemote) continue; // stale mapping
    if (!hasRaw && !hasRemote) continue;
    nextReverseTasks[localId] = remoteId;
    claimedTaskRemote.add(remoteId);
  }
  const allKnownTaskIds = new Set([...claimedTaskRemote, ...sortedKeys(remoteTasks), ...sortedKeys(baseTasks)]);
  for (const raw of rawTasks) {
    if (!raw || !raw.id || nextReverseTasks[raw.id]) continue;
    if (raw.deletedAt !== null && raw.deletedAt !== undefined) continue; // don't upload pre-existing trash
    let adopted = null;
    for (const remoteId of sortedKeys(remoteTasks)) {
      if (claimedTaskRemote.has(remoteId)) continue;
      const candidate = remoteTasks[remoteId];
      if (candidate && !candidate.deleted && candidate.originId === raw.id) {
        adopted = remoteId;
        break;
      }
    }
    if (adopted) {
      nextReverseTasks[raw.id] = adopted;
      claimedTaskRemote.add(adopted);
    } else {
      const remoteId = nextUniqueId("t", makeId, allKnownTaskIds);
      nextReverseTasks[raw.id] = remoteId;
      claimedTaskRemote.add(remoteId);
    }
  }

  const inverseTaskByRemote = new Map();
  for (const localId of Object.keys(nextReverseTasks).sort()) {
    const remoteId = nextReverseTasks[localId];
    if (!inverseTaskByRemote.has(remoteId)) inverseTaskByRemote.set(remoteId, localId);
  }

  // Local task snapshots, keyed by remote id. Missing mapped tasks become local tombstones
  // (e.g. the user emptied Trash after deleting a synced task).
  const localTaskRecords = new Map();
  const localExistingTaskIds = new Map();
  for (const [localId, remoteId] of Object.entries(nextReverseTasks)) {
    const raw = rawTasksById.get(localId);
    const base = baseTasks[remoteId];
    const incoming = remoteTasks[remoteId];
    if (!raw) {
      const stamp = base?.deleted ? base.updatedAt || ctx.now : ctx.now;
      localTaskRecords.set(remoteId, makeTaskTombstone(remoteId, stamp, ctx.deviceId));
      continue;
    }
    localExistingTaskIds.set(remoteId, localId);
    if (raw.deletedAt !== null && raw.deletedAt !== undefined) {
      const stamp =
        Math.max(
          Number(raw.deletedAt || 0),
          Number(raw.modifiedAt || 0),
          Number(raw.createdAt || 0),
        ) || ctx.now;
      localTaskRecords.set(remoteId, makeTaskTombstone(remoteId, stamp, ctx.deviceId));
      continue;
    }
    const listRemoteId = raw.listId ? nextReverseLists[raw.listId] || null : null;
    const parentRemoteId = raw.parentId ? nextReverseTasks[raw.parentId] || null : null;
    const checklistItems = normalizeChecklistItems(checklists[raw.id] || []);
    const fields = {
      title: raw.title,
      notes: raw.notes,
      listId: listRemoteId,
      parentId: parentRemoteId,
      kind: raw.kind,
      priority: raw.priority,
      dueDate: raw.dueDate,
      dueTime: raw.dueTime,
      deadline: raw.deadline,
      endDate: raw.endDate,
      endTime: raw.endTime,
      startDate: raw.startDate,
      scheduleBucket: raw.scheduleBucket,
      horizon: raw.horizon,
      repeat: raw.repeat,
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      checklist: checklistItems,
      completed: raw.completed === true,
      wontDo: raw.wontDoAt !== null && raw.wontDoAt !== undefined,
      inProgress: raw.inProgressAt !== null && raw.inProgressAt !== undefined,
      pinned: raw.pinnedAt !== null && raw.pinnedAt !== undefined,
      location: raw.location,
      timezone: raw.timezone,
      isFloating: raw.isFloating,
      constantReminder: raw.constantReminder,
      reminders: raw.reminders,
    };
    const updatedAt =
      Number(raw.modifiedAt || raw.createdAt || 0) ||
      Number(base?.updatedAt || 0) ||
      ctx.now;
    const originId = base?.originId || incoming?.originId || raw.id;
    localTaskRecords.set(
      remoteId,
      buildActiveTaskRecord(remoteId, fields, {
        originId,
        updatedAt,
        updatedBy: ctx.deviceId,
      }),
    );
  }

  // -------------------------------------------------------------------------
  // 3. Merge lists
  // -------------------------------------------------------------------------
  const targetLists = {};
  const nextBaseLists = {};
  const listIds = new Set([
    ...sortedKeys(baseLists),
    ...sortedKeys(remoteLists),
    ...inverseListByRemote.keys(),
  ]);
  for (const remoteId of Array.from(listIds).sort()) {
    const base = baseLists[remoteId];
    const incoming = remoteLists[remoteId];
    const localRec = localListRecords.get(remoteId);
    const localId = inverseListByRemote.get(remoteId);
    const merged = mergeListRecord(base, localRec, incoming, ctx);
    if (!merged.target) continue;
    const target = merged.target;
    targetLists[remoteId] = target;
    nextBaseLists[remoteId] = target;
    if (merged.remoteChanged) stats.listsPushed += 1;
    if (merged.conflict) stats.conflicts += 1;
    if (!localRec && !localId) {
      localPlan.createLists.push({ remoteId, record: target });
      stats.listsPulled += 1;
    } else if (localId && localRec && target.name !== localRec.name) {
      localPlan.renameLists.push({ localId, name: target.name });
      stats.listsPulled += 1;
    }
  }

  // -------------------------------------------------------------------------
  // 4. Merge tasks
  // -------------------------------------------------------------------------
  const targetTasks = {};
  const nextBaseTasks = {};
  const taskIds = new Set([
    ...sortedKeys(baseTasks),
    ...sortedKeys(remoteTasks),
    ...inverseTaskByRemote.keys(),
  ]);
  for (const remoteId of Array.from(taskIds).sort()) {
    const base = baseTasks[remoteId];
    const incoming = remoteTasks[remoteId];
    const localRec = localTaskRecords.get(remoteId);
    const localId = localExistingTaskIds.get(remoteId);
    const hasMapping = inverseTaskByRemote.has(remoteId);

    if (!hasMapping && !localRec) {
      const target = incoming ? cloneJson(incoming) : base ? cloneJson(base) : null;
      if (!target) continue;
      targetTasks[remoteId] = target;
      nextBaseTasks[remoteId] = target;
      if (!incoming) {
        stats.tasksPushed += 1;
      }
      if (!target.deleted) {
        localPlan.createTasks.push({ remoteId, record: target, replaceMapping: false });
        stats.tasksPulled += 1;
      }
      continue;
    }

    let localForMerge = localRec;
    if (!localForMerge) {
      if (!base) {
        // Mapping exists but neither raw task nor base — treat as local tombstone.
        localForMerge = makeTaskTombstone(remoteId, ctx.now, ctx.deviceId);
      } else if (base.deleted) {
        localForMerge = cloneJson(base);
      } else {
        localForMerge = makeTaskTombstone(remoteId, ctx.now, ctx.deviceId);
      }
    }

    const merged = mergeTaskRecord(base, localForMerge, incoming, ctx);
    const target = merged.target;
    if (!target) continue;
    targetTasks[remoteId] = target;
    nextBaseTasks[remoteId] = target;
    if (merged.remoteChanged) stats.tasksPushed += 1;
    if (merged.conflict) stats.conflicts += 1;

    if (target.deleted) {
      if (localId && localRec && !localRec.deleted) {
        localPlan.deleteTasks.push({ localId, remoteId });
        stats.tasksPulled += 1;
      }
    } else if (!localId) {
      localPlan.createTasks.push({ remoteId, record: target, replaceMapping: hasMapping });
      stats.tasksPulled += 1;
    } else if (!localRec || localRec.deleted) {
      localPlan.createTasks.push({ remoteId, record: target, replaceMapping: true });
      stats.tasksPulled += 1;
    } else {
      const changed = taskChangedFields(localRec, target);
      if (changed.length > 0) {
        localPlan.updateTasks.push({ localId, remoteId, target, fields: changed });
        stats.tasksPulled += 1;
      }
    }
  }

  // Detach active tasks whose parent is deleted or missing instead of letting a
  // parent tombstone cascade into still-active subtasks. The detached child is
  // pushed back to the remote file and updated locally in the same sync.
  for (const remoteId of sortedKeys(targetTasks)) {
    const target = targetTasks[remoteId];
    if (!target || target.deleted || !target.parentId) continue;
    const parentId = target.parentId;
    const parent = parentId === remoteId ? null : targetTasks[parentId];
    if (parent && !parent.deleted) continue;

    target.parentId = null;
    nextBaseTasks[remoteId] = target;
    const incoming = remoteTasks[remoteId];
    if (!incoming || incoming.deleted || !taskRemoteEqual(target, incoming)) {
      stats.tasksPushed += 1;
    }

    const localId = localExistingTaskIds.get(remoteId);
    const localRec = localTaskRecords.get(remoteId);
    if (localId && localRec && !localRec.deleted && localRec.parentId !== null) {
      let op = localPlan.updateTasks.find(
        (candidate) => candidate.remoteId === remoteId || candidate.localId === localId,
      );
      if (op) {
        if (!op.fields.includes("parentId")) op.fields.push("parentId");
        op.target = target;
      } else {
        localPlan.updateTasks.push({ localId, remoteId, target, fields: ["parentId"] });
        stats.tasksPulled += 1;
      }
    }
  }

  const nextState = {
    version: 1,
    deviceId: ctx.deviceId || state?.deviceId || "",
    reverse: { lists: nextReverseLists, tasks: nextReverseTasks },
    base: { lists: nextBaseLists, tasks: nextBaseTasks },
    lastSync: state?.lastSync || null,
    lastError: null,
  };

  return {
    targetRemote: { lists: targetLists, tasks: targetTasks },
    remoteChanged: stats.tasksPushed > 0 || stats.listsPushed > 0,
    localPlan,
    nextState,
    stats,
  };
}
