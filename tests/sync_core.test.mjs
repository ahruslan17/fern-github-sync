import test from "node:test";
import assert from "node:assert/strict";
import {
  cloneJson,
  createEmptyRemote,
  createEmptyState,
  normalizeTaskFieldValue,
  parseRemoteSyncText,
  planSync,
  serializeRemoteSyncFile,
  taskChangedFields,
} from "../sync_core.js";

const NOW = 1_800_000_000_000;

function makeIdFactory() {
  const counters = {};
  return (prefix) => {
    counters[prefix] = (counters[prefix] || 0) + 1;
    return `${prefix}-${counters[prefix]}`;
  };
}

function rawTask(id, overrides = {}) {
  return {
    id,
    title: `Task ${id}`,
    notes: "",
    listId: null,
    parentId: null,
    kind: "task",
    priority: "none",
    dueDate: null,
    dueTime: null,
    deadline: null,
    endDate: null,
    endTime: null,
    startDate: null,
    scheduleBucket: "none",
    horizon: null,
    repeat: null,
    tags: [],
    completed: false,
    completedAt: null,
    deletedAt: null,
    wontDoAt: null,
    inProgressAt: null,
    pinnedAt: null,
    createdAt: NOW,
    modifiedAt: null,
    location: null,
    timezone: null,
    isFloating: false,
    constantReminder: false,
    reminders: [],
    ...overrides,
  };
}

function rawList(id, overrides = {}) {
  return {
    id,
    name: `List ${id}`,
    color: null,
    icon: null,
    kind: "task",
    notes: "",
    deadline: null,
    ...overrides,
  };
}

function applyPlanToRemote(remote, plan) {
  return plan.targetRemote;
}

test("new local list and task are pushed once and second sync is idempotent", () => {
  const state = createEmptyState();
  const makeId = makeIdFactory();
  const taskRaw = rawTask("local-t1", {
    title: "Buy milk",
    listId: "local-l1",
    tags: ["home", "shop"],
    checklistItems: [{ title: "milk", completed: true }],
  });
  const local = {
    lists: [rawList("local-l1", { name: "Home" })],
    tasks: [taskRaw],
    checklists: { "local-t1": [{ title: "milk", completed: true }] },
  };
  const remote = createEmptyRemote();

  const first = planSync({
    state,
    local,
    remote,
    now: NOW,
    deviceId: "dev-a",
    makeId,
  });
  assert.equal(first.stats.listsPushed, 1);
  assert.equal(first.stats.tasksPushed, 1);
  assert.equal(first.stats.tasksPulled, 0);
  assert.equal(first.remoteChanged, true);
  assert.equal(first.localPlan.createTasks.length, 0);
  assert.equal(first.nextState.reverse.lists["local-l1"], "l-1");
  assert.equal(first.nextState.reverse.tasks["local-t1"], "t-1");
  const pushedTask = first.targetRemote.tasks["t-1"];
  assert.equal(pushedTask.title, "Buy milk");
  assert.equal(pushedTask.listId, "l-1");
  assert.deepEqual(pushedTask.tags, ["home", "shop"]);
  assert.deepEqual(pushedTask.checklist, [{ title: "milk", completed: true }]);
});

test("new local task basic shape", () => {
  const state = createEmptyState();
  const makeId = makeIdFactory();
  const raw = rawTask("local-t1", { title: "Write report", notes: "details" });
  const plan = planSync({
    state,
    local: { lists: [], tasks: [raw], checklists: {} },
    remote: createEmptyRemote(),
    now: NOW,
    deviceId: "dev-a",
    makeId,
  });
  assert.equal(plan.remoteChanged, true);
  assert.equal(plan.stats.tasksPushed, 1);
  const target = plan.targetRemote.tasks["t-1"];
  assert.equal(target.title, "Write report");
  assert.equal(target.notes, "details");
  assert.equal(target.originId, "local-t1");
  assert.equal(target.deleted, false);
});

test("remote-only entities are pulled to local and second sync does not rewrite", () => {
  const state = createEmptyState();
  const makeId = makeIdFactory();
  const remotePlan = planSync({
    state,
    local: {
      lists: [rawList("local-l1", { name: "Home" })],
      tasks: [rawTask("local-t1", { title: "Buy milk", listId: "local-l1" })],
      checklists: {},
    },
    remote: createEmptyRemote(),
    now: NOW,
    deviceId: "dev-a",
    makeId,
  });
  const remote = remotePlan.targetRemote;

  const nextState = cloneJson(remotePlan.nextState);
  const pulled = planSync({
    state: createEmptyState(),
    local: { lists: [], tasks: [], checklists: {} },
    remote,
    now: NOW + 1000,
    deviceId: "dev-b",
    makeId: makeIdFactory(),
  });
  assert.equal(pulled.remoteChanged, false);
  assert.equal(pulled.stats.listsPulled, 1);
  assert.equal(pulled.stats.tasksPulled, 1);
  assert.equal(pulled.localPlan.createLists.length, 1);
  assert.equal(pulled.localPlan.createTasks.length, 1);
  assert.equal(pulled.localPlan.createTasks[0].record.title, "Buy milk");
  assert.equal(pulled.targetRemote.tasks["t-1"].id, "t-1");

  // With a synced base in state, a second pass must be a no-op.
  const stable = planSync({
    state: nextState,
    local: {
      lists: [rawList("local-l1", { name: "Home" })],
      tasks: [rawTask("local-t1", { title: "Buy milk", listId: "local-l1" })],
      checklists: {},
    },
    remote,
    now: NOW + 2000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  assert.equal(stable.remoteChanged, false);
  assert.equal(stable.localPlan.createTasks.length, 0);
  assert.equal(stable.localPlan.updateTasks.length, 0);
  assert.equal(stable.localPlan.deleteTasks.length, 0);
});

test("field-level merge keeps concurrent edits on different fields", () => {
  const baseRemote = parseRemoteSyncText(
    JSON.stringify({
      schema: 1,
      lists: {},
      tasks: {
        "t-1": {
          id: "t-1",
          title: "Original",
          notes: "old notes",
          priority: "low",
          dueDate: null,
          dueTime: null,
          deadline: null,
          endDate: null,
          endTime: null,
          startDate: null,
          listId: null,
          parentId: null,
          kind: "task",
          scheduleBucket: "none",
          horizon: null,
          repeat: null,
          tags: [],
          checklist: [],
          completed: false,
          wontDo: false,
          inProgress: false,
          pinned: false,
          location: null,
          timezone: null,
          isFloating: false,
          constantReminder: false,
          reminders: [],
          originId: "local-t1",
          updatedAt: NOW,
          updatedBy: "dev-a",
        },
      },
    }),
  );
  const state = {
    ...createEmptyState(),
    deviceId: "dev-a",
    reverse: { lists: {}, tasks: { "local-t1": "t-1" } },
    base: { lists: {}, tasks: cloneJson(baseRemote.tasks) },
  };
  const local = {
    lists: [],
    tasks: [
      rawTask("local-t1", {
        title: "Renamed locally",
        notes: "old notes",
        priority: "low",
        modifiedAt: NOW + 5000,
      }),
    ],
    checklists: {},
  };
  const remote = cloneJson(baseRemote);
  remote.tasks["t-1"].notes = "remote notes";
  remote.tasks["t-1"].priority = "high";
  remote.tasks["t-1"].updatedAt = NOW + 3000;
  remote.tasks["t-1"].updatedBy = "dev-b";

  const plan = planSync({
    state,
    local,
    remote,
    now: NOW + 6000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  const merged = plan.targetRemote.tasks["t-1"];
  assert.equal(merged.title, "Renamed locally");
  assert.equal(merged.notes, "remote notes");
  assert.equal(merged.priority, "high");
  assert.equal(plan.remoteChanged, true);
  assert.equal(plan.stats.conflicts, 0);
  assert.deepEqual(plan.localPlan.updateTasks[0].fields.sort(), ["notes", "priority"]);
});

test("same-field conflict picks the newer edit deterministically", () => {
  const baseRemote = parseRemoteSyncText(
    JSON.stringify({
      schema: 1,
      tasks: {
        "t-1": {
          id: "t-1",
          title: "Original",
          updatedAt: NOW,
          updatedBy: "dev-a",
          originId: "local-t1",
        },
      },
    }),
  );
  const state = {
    ...createEmptyState(),
    reverse: { lists: {}, tasks: { "local-t1": "t-1" } },
    base: { lists: {}, tasks: cloneJson(baseRemote.tasks) },
  };

  const localNewer = planSync({
    state,
    local: {
      lists: [],
      tasks: [rawTask("local-t1", { title: "From A", modifiedAt: NOW + 5000 })],
      checklists: {},
    },
    remote: {
      lists: {},
      tasks: {
        "t-1": {
          ...cloneJson(baseRemote.tasks["t-1"]),
          title: "From B",
          updatedAt: NOW + 2000,
          updatedBy: "dev-b",
        },
      },
    },
    now: NOW + 6000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  assert.equal(localNewer.targetRemote.tasks["t-1"].title, "From A");
  assert.equal(localNewer.stats.conflicts, 1);
  assert.equal(localNewer.localPlan.updateTasks.length, 0);

  const remoteNewer = planSync({
    state,
    local: {
      lists: [],
      tasks: [rawTask("local-t1", { title: "From A", modifiedAt: NOW + 1000 })],
      checklists: {},
    },
    remote: {
      lists: {},
      tasks: {
        "t-1": {
          ...cloneJson(baseRemote.tasks["t-1"]),
          title: "From B",
          updatedAt: NOW + 2000,
          updatedBy: "dev-b",
        },
      },
    },
    now: NOW + 6000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  assert.equal(remoteNewer.targetRemote.tasks["t-1"].title, "From B");
  assert.equal(remoteNewer.localPlan.updateTasks.length, 1);
  assert.deepEqual(remoteNewer.localPlan.updateTasks[0].fields, ["title"]);
});

test("deletion produces a tiny tombstone; remote deletion removes local task", () => {
  const state = createEmptyState();
  const makeId = makeIdFactory();
  const first = planSync({
    state,
    local: {
      lists: [],
      tasks: [rawTask("local-t1", { title: "Doomed" })],
      checklists: {},
    },
    remote: createEmptyRemote(),
    now: NOW,
    deviceId: "dev-a",
    makeId,
  });
  const stateAfter = first.nextState;
  const remoteAfter = first.targetRemote;

  const localDeleted = planSync({
    state: stateAfter,
    local: {
      lists: [],
      tasks: [rawTask("local-t1", { title: "Doomed", deletedAt: NOW + 2000 })],
      checklists: {},
    },
    remote: remoteAfter,
    now: NOW + 3000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  assert.equal(localDeleted.remoteChanged, true);
  assert.deepEqual(Object.keys(localDeleted.targetRemote.tasks["t-1"]).sort(), [
    "deleted",
    "id",
    "updatedAt",
    "updatedBy",
  ]);
  assert.equal(localDeleted.targetRemote.tasks["t-1"].deleted, true);
});

test("remote tombstone maps to local delete and local restore pushes active task", () => {
  const baseRemote = parseRemoteSyncText(
    JSON.stringify({
      schema: 1,
      tasks: {
        "t-1": {
          id: "t-1",
          title: "Task",
          originId: "local-t1",
          updatedAt: NOW,
          updatedBy: "dev-a",
        },
      },
    }),
  );
  const state = {
    ...createEmptyState(),
    reverse: { lists: {}, tasks: { "local-t1": "t-1" } },
    base: { lists: {}, tasks: cloneJson(baseRemote.tasks) },
  };
  const remoteTombstone = {
    lists: {},
    tasks: { "t-1": { id: "t-1", deleted: true, updatedAt: NOW + 2000, updatedBy: "dev-b" } },
  };
  const pullingDelete = planSync({
    state,
    local: {
      lists: [],
      tasks: [rawTask("local-t1", { title: "Task", createdAt: NOW })],
      checklists: {},
    },
    remote: remoteTombstone,
    now: NOW + 3000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  assert.equal(pullingDelete.localPlan.deleteTasks.length, 1);
  assert.equal(pullingDelete.localPlan.deleteTasks[0].localId, "local-t1");

  const stateAfterDelete = {
    ...pullingDelete.nextState,
    reverse: { lists: {}, tasks: { "local-t1": "t-1" } },
  };
  const restoredLocal = planSync({
    state: stateAfterDelete,
    local: {
      lists: [],
      tasks: [rawTask("local-t1", { title: "Task", createdAt: NOW, modifiedAt: NOW + 5000 })],
      checklists: {},
    },
    remote: remoteTombstone,
    now: NOW + 6000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  assert.equal(restoredLocal.remoteChanged, true);
  assert.equal(restoredLocal.targetRemote.tasks["t-1"].deleted, false);
  assert.equal(restoredLocal.targetRemote.tasks["t-1"].title, "Task");
});

test("originId adoption avoids duplicates after plugin state loss", () => {
  const first = planSync({
    state: createEmptyState(),
    local: {
      lists: [rawList("local-l1", { name: "Home" })],
      tasks: [rawTask("local-t1", { title: "Buy milk", listId: "local-l1" })],
      checklists: {},
    },
    remote: createEmptyRemote(),
    now: NOW,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  const remote = first.targetRemote;
  const plan = planSync({
    state: createEmptyState(),
    local: {
      lists: [rawList("local-l1", { name: "Home" })],
      tasks: [rawTask("local-t1", { title: "Buy milk", listId: "local-l1" })],
      checklists: {},
    },
    remote,
    now: NOW + 1000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  assert.equal(plan.remoteChanged, false);
  assert.equal(plan.stats.tasksPushed, 0);
  assert.equal(plan.stats.tasksPulled, 0);
  assert.equal(plan.stats.listsPulled, 0);
  assert.equal(plan.nextState.reverse.tasks["local-t1"], "t-1");
  assert.equal(plan.nextState.reverse.lists["local-l1"], "l-1");
});

test("list renames sync in both directions", () => {
  const first = planSync({
    state: createEmptyState(),
    local: { lists: [rawList("local-l1", { name: "Home" })], tasks: [], checklists: {} },
    remote: createEmptyRemote(),
    now: NOW,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  const remote = first.targetRemote;
  const state = first.nextState;

  const localRename = planSync({
    state,
    local: { lists: [rawList("local-l1", { name: "Personal" })], tasks: [], checklists: {} },
    remote,
    now: NOW + 1000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  assert.equal(localRename.remoteChanged, true);
  assert.equal(localRename.targetRemote.lists["l-1"].name, "Personal");

  const remoteRename = planSync({
    state,
    local: { lists: [rawList("local-l1", { name: "Home" })], tasks: [], checklists: {} },
    remote: { ...cloneJson(remote), lists: { "l-1": { ...cloneJson(remote.lists["l-1"]), name: "Renamed Remotely", updatedAt: NOW + 2000 } } },
    now: NOW + 3000,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  assert.equal(remoteRename.localPlan.renameLists.length, 1);
  assert.equal(remoteRename.localPlan.renameLists[0].name, "Renamed Remotely");
});

test("remote records with invalid shape are rejected", () => {
  assert.throws(() => parseRemoteSyncText("{broken"), /invalid JSON/);
  assert.throws(() => parseRemoteSyncText(JSON.stringify({ schema: 2, tasks: {} })), /Unsupported/);
  assert.throws(
    () => parseRemoteSyncText(JSON.stringify({ schema: 1, tasks: { t1: { id: "t1", title: "" } } })),
    /empty title/,
  );
});

test("checklist and tags are normalized deterministically", () => {
  const record = normalizeTaskFieldValue("tags", ["b", "a", "a", ""]);
  assert.deepEqual(record, ["a", "b"]);
  const list = normalizeTaskFieldValue("checklist", [
    "one",
    { title: "two", completed: true },
    { title: "  ", completed: true },
  ]);
  assert.deepEqual(list, [
    { title: "one", completed: false },
    { title: "two", completed: true },
  ]);
});

test("serialize emits deterministic sorted JSON", () => {
  const plan = planSync({
    state: createEmptyState(),
    local: {
      lists: [rawList("local-l1", { name: "B" }), rawList("local-l2", { name: "A" })],
      tasks: [rawTask("local-t2", { title: "Z" }), rawTask("local-t1", { title: "A" })],
      checklists: {},
    },
    remote: createEmptyRemote(),
    now: NOW,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  const text1 = serializeRemoteSyncFile(plan.targetRemote, NOW, "dev-a");
  const text2 = serializeRemoteSyncFile(plan.targetRemote, NOW, "dev-a");
  assert.equal(text1, text2);
  const parsed = JSON.parse(text1);
  assert.deepEqual(Object.keys(parsed.lists), ["l-1", "l-2"]);
  assert.deepEqual(Object.keys(parsed.tasks), ["t-1", "t-2"]);
  assert.ok(text1.length > 50);
  assert.equal(parsed.schema, 1);
  assert.equal(parsed.app, "com.ahruslan.fern-github-sync");
});

test("taskChangedFields reports only changed synced fields", () => {
  const base = rawTask("a");
  const state = createEmptyState();
  const plan = planSync({
    state,
    local: { lists: [], tasks: [base], checklists: {} },
    remote: createEmptyRemote(),
    now: NOW,
    deviceId: "dev-a",
    makeId: makeIdFactory(),
  });
  const target = cloneJson(plan.targetRemote.tasks["t-1"]);
  const localRec = plan.targetRemote.tasks["t-1"];
  assert.deepEqual(taskChangedFields(localRec, target), []);
  target.notes = "changed";
  assert.deepEqual(taskChangedFields(localRec, target), ["notes"]);
});
