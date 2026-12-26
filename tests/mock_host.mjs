// In-memory Fern host API mock for Node tests.

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function normalizeTime(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^\d{2}:\d{2}(?::\d{2})?$/.test(trimmed) ? trimmed.slice(0, 5) : null;
}

function normalizeDate(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

export function createClock(start = 1700000000000) {
  let value = start;
  return {
    now: () => value,
    tick: (ms = 1000) => {
      value += ms;
      return value;
    },
    advanceTo: (next) => {
      value = Math.max(value, next);
      return value;
    },
  };
}

export function createMockHost(options = {}) {
  const clock = options.clock || createClock();
  const locale = options.locale || "en-US";
  const settings = {
    repo: "acme/fern-sync",
    branch: "fern-sync",
    path: ".fern/sync.json",
    auto_sync: true,
    interval_min: 5,
    ...(options.settings || {}),
  };
  const secrets = new Set();
  if (options.token !== false) secrets.add("token");

  const storage = new Map();
  const storageWrites = [];
  let seq = 0;
  let tasks = new Map();
  let lists = new Map();
  let checklists = new Map();

  const nextLocalId = (prefix) => {
    seq += 1;
    return `${prefix}-${seq}`;
  };

  const defaultTask = (draft) => {
    const dueDate = normalizeDate(draft.dueDate);
    const dueTime = dueDate ? normalizeTime(draft.dueTime) : null;
    const created = clock.tick(10);
    return {
      id: draft.id || nextLocalId("task"),
      title: String(draft.title || "").trim(),
      notes: draft.notes ?? "",
      listId: draft.listId ?? null,
      parentId: draft.parentId ?? null,
      sectionId: draft.sectionId ?? null,
      kind: draft.kind === "note" ? "note" : "task",
      priority: ["low", "medium", "high"].includes(draft.priority) ? draft.priority : "none",
      dueDate,
      dueTime,
      deadline: normalizeDate(draft.deadline),
      endDate: normalizeDate(draft.endDate),
      endTime: normalizeTime(draft.endTime),
      startDate: normalizeDate(draft.startDate),
      scheduleBucket: ["evening", "someday"].includes(draft.scheduleBucket)
        ? draft.scheduleBucket
        : "none",
      horizon: draft.horizon ?? null,
      repeat: draft.repeat ?? null,
      tags: Array.isArray(draft.tags) ? draft.tags.slice() : [],
      completed: false,
      completedAt: null,
      deletedAt: null,
      wontDoAt: null,
      inProgressAt: null,
      pinnedAt: null,
      createdAt: created,
      modifiedAt: null,
      location: draft.location ?? null,
      timezone: draft.timezone ?? null,
      isFloating: Boolean(draft.isFloating),
      constantReminder: Boolean(draft.constantReminder),
      reminders: Array.isArray(draft.reminders) ? draft.reminders.slice() : [],
    };
  };

  const seedChecklist = (taskId, items) => {
    const normalized = [];
    for (const item of items || []) {
      if (typeof item === "string") {
        if (item.trim()) normalized.push({ id: nextLocalId("chk"), taskId, title: item, completed: false });
      } else if (item && typeof item.title === "string" && item.title.trim()) {
        normalized.push({
          id: nextLocalId("chk"),
          taskId,
          title: item.title,
          completed: item.completed === true,
        });
      }
    }
    if (normalized.length) checklists.set(taskId, normalized);
    else checklists.set(taskId, []);
  };

  const seedTask = (partial = {}) => {
    const task = defaultTask(partial);
    task.id = partial.id || task.id;
    tasks.set(task.id, task);
    seedChecklist(task.id, partial.checklistItems || partial.checklist || []);
    if (partial.completed) {
      task.completed = true;
      task.completedAt = clock.tick(10);
    }
    if (partial.wontDo) {
      task.wontDoAt = clock.tick(10);
    }
    if (partial.deleted) {
      task.deletedAt = clock.tick(10);
    }
    if (partial.modifiedAt !== undefined) task.modifiedAt = partial.modifiedAt;
    return clone(task);
  };

  const seedList = (partial = {}) => {
    const list = {
      id: partial.id || nextLocalId("list"),
      name: String(partial.name || "List").trim(),
      color: partial.color ?? null,
      icon: partial.icon ?? null,
      folderId: partial.folderId ?? null,
      parentId: partial.parentId ?? null,
      kind: partial.kind === "note" ? "note" : "task",
      inSmartLists: partial.inSmartLists ?? false,
      archived: Boolean(partial.archived),
      notes: partial.notes ?? "",
      deadline: partial.deadline ?? null,
      completedAt: null,
      openCount: 0,
    };
    lists.set(list.id, list);
    return clone(list);
  };

  const listAll = () => Array.from(lists.values()).map(clone);
  const taskList = (filter = {}) => {
    const includeDeleted = Boolean(filter && filter.includeDeleted);
    const out = Array.from(tasks.values())
      .filter((task) => includeDeleted || task.deletedAt === null)
      .filter((task) => {
        if (filter && typeof filter.completed === "boolean") {
          return task.completed === filter.completed;
        }
        return true;
      })
      .map(clone);
    return out;
  };

  const getTask = (id) => (tasks.has(id) ? clone(tasks.get(id)) : null);

  const checklistOf = (id) => clone(checklists.get(id) || []);
  const checklistsOf = (ids) => {
    const out = {};
    for (const id of ids || []) out[id] = checklistOf(id);
    return out;
  };

  const createTask = (draftInput) => {
    const draft = typeof draftInput === "string" ? { title: draftInput } : draftInput || {};
    if (!String(draft.title || "").trim()) throw new Error("task title must not be empty");
    const task = defaultTask(draft);
    tasks.set(task.id, task);
    seedChecklist(task.id, draft.checklist || []);
    return clone(task);
  };

  const updateTask = (id, patchInput) => {
    const task = tasks.get(id);
    if (!task) throw new Error("task not found");
    const patch = patchInput || {};
    const has = (key) => Object.prototype.hasOwnProperty.call(patch, key);
    if (has("title")) {
      const title = String(patch.title || "").trim();
      if (!title) throw new Error("task title must not be empty");
      task.title = title;
    }
    if (has("notes")) task.notes = String(patch.notes ?? "");
    if (has("listId")) task.listId = patch.listId || null;
    if (has("parentId")) task.parentId = patch.parentId || null;
    if (has("sectionId")) task.sectionId = patch.sectionId || null;
    if (has("kind")) task.kind = patch.kind === "note" ? "note" : "task";
    if (has("priority") && patch.priority !== null) {
      task.priority = ["low", "medium", "high"].includes(patch.priority) ? patch.priority : "none";
    }
    if (has("dueDate")) task.dueDate = normalizeDate(patch.dueDate);
    if (has("dueTime")) task.dueTime = normalizeTime(patch.dueTime);
    if (has("deadline")) task.deadline = normalizeDate(patch.deadline);
    if (has("endDate")) task.endDate = normalizeDate(patch.endDate);
    if (has("endTime")) task.endTime = normalizeTime(patch.endTime);
    if (has("startDate")) task.startDate = normalizeDate(patch.startDate);
    if (has("scheduleBucket")) {
      task.scheduleBucket = ["evening", "someday"].includes(patch.scheduleBucket)
        ? patch.scheduleBucket
        : "none";
    }
    if (has("horizon")) task.horizon = patch.horizon || null;
    if (has("repeat")) task.repeat = patch.repeat || null;
    if (has("tags")) task.tags = Array.isArray(patch.tags) ? patch.tags.slice() : [];
    if (has("location")) {
      task.location = typeof patch.location === "string" && patch.location.trim() ? patch.location.trim() : null;
    }
    if (has("timezone")) {
      task.timezone = typeof patch.timezone === "string" && patch.timezone.trim() ? patch.timezone.trim() : null;
    }
    if (has("isFloating")) task.isFloating = patch.isFloating === true;
    if (has("constantReminder")) task.constantReminder = patch.constantReminder === true;
    if (has("reminders")) {
      task.reminders = Array.isArray(patch.reminders) ? patch.reminders.slice() : [];
    }
    if (has("checklist")) {
      seedChecklist(id, patch.checklist || []);
    }
    if (has("pinned")) {
      task.pinnedAt = patch.pinned === true ? clock.tick(10) : null;
    }
    if (has("inProgress")) {
      if (patch.inProgress === true) {
        task.inProgressAt = clock.tick(10);
        task.completedAt = null;
        task.wontDoAt = null;
      } else {
        task.inProgressAt = null;
      }
    }
    if (has("wontDo")) {
      if (patch.wontDo === true) {
        task.wontDoAt = clock.tick(10);
        task.completedAt = null;
        task.inProgressAt = null;
      } else {
        task.wontDoAt = null;
      }
    }
    if (has("completed")) {
      if (patch.completed === true) {
        task.completedAt = clock.tick(10);
        task.wontDoAt = null;
        task.inProgressAt = null;
      } else {
        task.completedAt = null;
      }
    }
    if (has("notes") || Object.keys(patch).length > 0) {
      task.modifiedAt = clock.tick(10);
    }
    return clone(task);
  };

  const subtree = (id) => {
    const out = [];
    const seen = new Set();
    const queue = [id];
    while (queue.length > 0) {
      const current = queue.shift();
      if (seen.has(current)) continue;
      seen.add(current);
      const task = tasks.get(current);
      if (!task) continue;
      out.push(task);
      for (const candidate of tasks.values()) {
        if (candidate.parentId === current) queue.push(candidate.id);
      }
    }
    return out;
  };

  const deleteTask = (id) => {
    if (!tasks.has(id)) return false;
    // Fern moves a task and all of its subtasks to the trash together.
    const stamp = clock.tick(10);
    for (const task of subtree(id)) {
      task.deletedAt = stamp;
      task.modifiedAt = stamp;
    }
    return true;
  };

  const restoreTask = (id) => {
    const task = tasks.get(id);
    if (!task) throw new Error("task not found");
    const stamp = clock.tick(10);
    for (const member of subtree(id)) {
      member.deletedAt = null;
      member.modifiedAt = stamp;
    }
    return clone(task);
  };

  const createList = (draftInput) => {
    const draft = typeof draftInput === "string" ? { name: draftInput } : draftInput || {};
    return seedList({
      name: draft.name,
      color: draft.color ?? null,
      icon: draft.icon ?? null,
      kind: draft.kind,
      notes: draft.notes ?? "",
      deadline: draft.deadline ?? null,
      folderId: draft.folderId ?? null,
      parentId: draft.parentId ?? null,
    });
  };

  const renameList = (id, name) => {
    const list = lists.get(id);
    if (!list) return false;
    const trimmed = String(name || "").trim();
    if (!trimmed) return false;
    list.name = trimmed;
    return true;
  };

  const snapshotDb = () => ({
    seq,
    tasks: new Map(Array.from(tasks.entries()).map(([k, v]) => [k, clone(v)])),
    lists: new Map(Array.from(lists.entries()).map(([k, v]) => [k, clone(v)])),
    checklists: new Map(Array.from(checklists.entries()).map(([k, v]) => [k, clone(v)])),
  });

  const restoreDb = (snap) => {
    seq = snap.seq;
    tasks = snap.tasks;
    lists = snap.lists;
    checklists = snap.checklists;
  };

  const batch = (fn) => {
    const snap = snapshotDb();
    try {
      return fn();
    } catch (error) {
      restoreDb(snap);
      throw error;
    }
  };

  let settingsChangeHandler = null;

  const host = {
    _clock: clock,
    _tasks: () => Array.from(tasks.values()).map(clone),
    _task: (id) => clone(tasks.get(id)),
    _lists: () => Array.from(lists.values()).map(clone),
    _checklists: (id) => checklistOf(id),
    _storageWrites: () => storageWrites.slice(),
    _setToken(present) {
      if (present) secrets.add("token");
      else secrets.delete("token");
      if (settingsChangeHandler) settingsChangeHandler({ ...settings });
    },
    _updateSettings(next) {
      Object.assign(settings, next);
      if (settingsChangeHandler) settingsChangeHandler({ ...settings });
    },
    _emitSettingsChange() {
      if (settingsChangeHandler) settingsChangeHandler({ ...settings });
    },
    seedList,
    seedTask,
    restoreTask,
    system: {
      locale: () => locale,
      clipboardWrite: () => {},
      openExternal: () => {},
    },
    settings: {
      get(key) {
        return Object.prototype.hasOwnProperty.call(settings, key) ? settings[key] : null;
      },
      hasSecret(key) {
        return secrets.has(key);
      },
      onChange() {},
    },
    storage: {
      get(key) {
        if (!storage.has(key)) return null;
        return clone(storage.get(key));
      },
      set(key, value) {
        const copy = clone(value);
        storage.set(key, copy);
        storageWrites.push({ key, value: copy });
        return true;
      },
      delete(key) {
        return storage.delete(key);
      },
      keys() {
        return Array.from(storage.keys());
      },
    },
    lists: {
      all: listAll,
      folders: () => [],
      sections: () => [],
      create: createList,
      rename: renameList,
    },
    tasks: {
      list: taskList,
      get: getTask,
      create: createTask,
      update: updateTask,
      complete: (id) => updateTask(id, { completed: true }),
      reopen: (id) => updateTask(id, { completed: false }),
      delete: deleteTask,
      subtasks: (id) => taskList({ includeDeleted: true }).filter((t) => t.parentId === id),
      addSubtask: (parentId, title) => createTask({ title, parentId }),
      checklist: checklistOf,
      checklists: checklistsOf,
    },
    batch,
  };

  host.settings.onChange = (cb) => {
    settingsChangeHandler = cb;
  };

  return host;
}
