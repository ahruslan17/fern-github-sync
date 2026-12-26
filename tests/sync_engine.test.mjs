import test from "node:test";
import assert from "node:assert/strict";
import { createGitHubRepoClient } from "../github_api.js";
import { createSyncEngine, readPluginConfig } from "../sync_engine.js";
import { createClock, createMockHost } from "./mock_host.mjs";
import { createFakeGitHub } from "./mock_github.mjs";

function createDevice(server, options = {}) {
  const clock = options.clock || createClock();
  const host = createMockHost({
    clock,
    locale: options.locale || "en-US",
    settings: {
      repo: "acme/fern-sync",
      branch: "fern-sync",
      path: ".fern/sync.json",
      ...(options.settings || {}),
    },
    token: options.token !== false,
  });
  const client = createGitHubRepoClient({
    http: { fetch: (url, reqOptions) => server.fetch(url, reqOptions) },
  });
  let idSeq = 0;
  const name = options.name || "dev";
  const engine = createSyncEngine({
    host,
    client,
    now: () => clock.now(),
    makeId: (prefix) => `${prefix}-${name}-${++idSeq}`,
  });
  return { host, client, engine, clock, name };
}

async function syncOk(device, reason = "test") {
  const result = await device.engine.syncNow({ reason });
  assert.equal(result.ok, true, `sync failed: ${result.code} ${result.message}`);
  return result;
}

test("device A pushes local tasks/lists/checklists; device B pulls them with local id mapping", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  const B = createDevice(server, { clock, name: "b" });

  const listA = A.host.seedList({ name: "Work", color: "#3b82f6", notes: "job" });
  const parentA = A.host.seedTask({
    title: "Write report",
    notes: "quarterly",
    listId: listA.id,
    priority: "high",
    dueDate: "2026-12-20",
    dueTime: "10:30",
    deadline: "2026-12-21",
    tags: ["work", "urgent"],
    checklist: [
      { title: "Draft", completed: true },
      { title: "Review", completed: false },
    ],
    reminders: [600, 60],
  });
  const childA = A.host.seedTask({
    title: "Collect numbers",
    listId: listA.id,
    parentId: parentA.id,
  });

  const resA = await syncOk(A);
  assert.equal(resA.remoteChanged, true);
  assert.equal(resA.stats.tasksPushed, 2);
  assert.equal(resA.stats.listsPushed, 1);
  assert.equal(server.branches.has("fern-sync"), true);
  assert.equal(server._file("fern-sync", ".fern/sync.json") !== null, true);

  const commitsAfterA = server.commits.size;
  const resB = await A.engine.syncNow({ reason: "again" });
  assert.equal(resB.ok, true);
  assert.equal(resB.remoteChanged, false);
  assert.equal(server.commits.size, commitsAfterA);

  const resBPull = await syncOk(B);
  assert.equal(resBPull.remoteChanged, false);
  assert.equal(resBPull.stats.tasksPulled, 2);
  assert.equal(resBPull.stats.listsPulled, 1);
  assert.equal(server.commits.size, commitsAfterA);

  const listsB = B.host._lists();
  assert.equal(listsB.length, 1);
  assert.equal(listsB[0].name, "Work");
  assert.equal(listsB[0].color, "#3b82f6");
  assert.equal(listsB[0].notes, "job");

  const tasksB = B.host._tasks();
  assert.equal(tasksB.length, 2);
  const parentB = tasksB.find((t) => t.title === "Write report");
  const childB = tasksB.find((t) => t.title === "Collect numbers");
  assert.ok(parentB && childB);
  assert.notEqual(parentB.id, childB.id);
  assert.equal(parentB.listId, listsB[0].id);
  assert.equal(parentB.notes, "quarterly");
  assert.equal(parentB.priority, "high");
  assert.equal(parentB.dueDate, "2026-12-20");
  assert.equal(parentB.dueTime, "10:30");
  assert.equal(parentB.deadline, "2026-12-21");
  assert.deepEqual(parentB.tags.slice().sort(), ["urgent", "work"]);
  assert.deepEqual(parentB.reminders.slice().sort((a, b) => a - b), [60, 600]);
  assert.deepEqual(B.host._checklists(parentB.id), [
    { id: B.host._checklists(parentB.id)[0].id, taskId: parentB.id, title: "Draft", completed: true },
    { id: B.host._checklists(parentB.id)[1].id, taskId: parentB.id, title: "Review", completed: false },
  ]);
  assert.equal(childB.parentId, parentB.id);
  assert.equal(childB.listId, listsB[0].id);

  // B re-sync should be a no-op for the repository.
  const resBStable = await syncOk(B);
  assert.equal(resBStable.remoteChanged, false);
  assert.equal(server.commits.size, commitsAfterA);
});

test("concurrent edits to different fields merge and converge on both devices", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  const B = createDevice(server, { clock, name: "b" });

  A.host.seedTask({ title: "Original", notes: "old notes", priority: "low" });
  await syncOk(A);
  await syncOk(B);
  const taskA = A.host._tasks()[0];
  const taskB = B.host._tasks()[0];

  clock.tick(1000);
  A.host.tasks.update(taskA.id, { title: "Title from A" });
  clock.tick(1000);
  B.host.tasks.update(taskB.id, { notes: "Notes from B", priority: "high" });

  await syncOk(B);
  const resA = await syncOk(A);
  assert.equal(resA.ok, true);
  assert.equal(resA.stats.conflicts, 0);
  const mergedA = A.host._task(taskA.id);
  assert.equal(mergedA.title, "Title from A");
  assert.equal(mergedA.notes, "Notes from B");
  assert.equal(mergedA.priority, "high");

  await syncOk(B);
  const mergedB = B.host._task(taskB.id);
  assert.equal(mergedB.title, "Title from A");
  assert.equal(mergedB.notes, "Notes from B");
  assert.equal(mergedB.priority, "high");
});

test("same-field conflict resolves to the newer edit and both devices converge", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  const B = createDevice(server, { clock, name: "b" });

  A.host.seedTask({ title: "Original" });
  await syncOk(A);
  await syncOk(B);
  const taskA = A.host._tasks()[0];
  const taskB = B.host._tasks()[0];

  A.host.tasks.update(taskA.id, { title: "From A" });
  clock.tick(5000);
  B.host.tasks.update(taskB.id, { title: "From B newer" });

  await syncOk(A);
  const resB = await syncOk(B);
  assert.equal(resB.ok, true);
  assert.equal(resB.stats.conflicts, 1);
  assert.equal(B.host._task(taskB.id).title, "From B newer");

  await syncOk(A);
  assert.equal(A.host._task(taskA.id).title, "From B newer");
  await syncOk(B);
  assert.equal(B.host._task(taskB.id).title, "From B newer");
});

test("deletion syncs as tombstone, remote restore recreates the local task, no duplicates", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  const B = createDevice(server, { clock, name: "b" });

  A.host.seedTask({ title: "Doomed task", notes: "details" });
  await syncOk(A);
  await syncOk(B);
  const taskA = A.host._tasks()[0];
  const taskB = B.host._tasks()[0];

  A.host.tasks.delete(taskA.id);
  await syncOk(A);
  const remoteJson = JSON.parse(server._content("fern-sync", ".fern/sync.json"));
  const remoteTask = Object.values(remoteJson.tasks)[0];
  assert.equal(remoteTask.deleted, true);
  assert.deepEqual(Object.keys(remoteTask).sort(), ["deleted", "id", "updatedAt", "updatedBy"]);

  await syncOk(B);
  assert.ok(B.host._task(taskB.id).deletedAt !== null);

  // Restore on B and sync back.
  clock.tick(1000);
  B.host.restoreTask(taskB.id);
  await syncOk(B);
  const remoteRestored = JSON.parse(server._content("fern-sync", ".fern/sync.json"));
  const restoredRemoteTask = Object.values(remoteRestored.tasks)[0];
  assert.equal(restoredRemoteTask.deleted, false);
  assert.equal(restoredRemoteTask.title, "Doomed task");

  await syncOk(A);
  const activeA = A.host._tasks().filter((t) => t.deletedAt === null);
  assert.equal(activeA.length, 1);
  assert.equal(activeA[0].title, "Doomed task");
  assert.equal(activeA[0].notes, "details");
  assert.notEqual(activeA[0].id, taskA.id); // plugin API cannot undelete; a new task replaces the trashed one
  assert.ok(A.host._task(taskA.id).deletedAt !== null);

  const commits = server.commits.size;
  await syncOk(A);
  await syncOk(B);
  assert.equal(server.commits.size, commits);
  assert.equal(A.host._tasks().filter((t) => t.deletedAt === null).length, 1);
  assert.equal(B.host._tasks().filter((t) => t.deletedAt === null).length, 1);
});

test("list creation and renames sync and converge", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  const B = createDevice(server, { clock, name: "b" });

  const homeA = A.host.seedList({ name: "Home", color: "#10b981" });
  await syncOk(A);
  await syncOk(B);
  assert.equal(B.host._lists()[0].name, "Home");
  const homeB = B.host._lists()[0];

  clock.tick(1000);
  assert.equal(A.host.lists.rename(homeA.id, "Personal"), true);
  await syncOk(A);
  await syncOk(B);
  assert.equal(B.host._lists()[0].name, "Personal");

  clock.tick(1000);
  assert.equal(B.host.lists.rename(homeB.id, "Life"), true);
  await syncOk(B);
  await syncOk(A);
  assert.equal(A.host._lists()[0].name, "Life");

  // A new project created locally on B also syncs to A.
  const workB = B.host.seedList({ name: "Work" });
  assert.ok(workB.id);
  await syncOk(B);
  await syncOk(A);
  assert.deepEqual(A.host._lists().map((l) => l.name).sort(), ["Life", "Work"]);
});

test("409 conflict during upload retries, merges fresh remote changes and applies them", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  const B = createDevice(server, { clock, name: "b" });

  A.host.seedTask({ title: "Shared" });
  await syncOk(A);
  await syncOk(B);
  const taskA = A.host._tasks()[0];
  const taskB = B.host._tasks()[0];

  A.host.tasks.update(taskA.id, { title: "Edited on A" });
  clock.tick(2000);
  B.host.seedTask({ title: "Added on B" });
  await syncOk(B); // remote now has the new task, but A has not pulled it yet

  // Force stale base read on A by hooking GitHub only when A tries to upload.
  // A must first read the current file; to simulate a race we intercept PUT and let
  // B commit another change right before A's PUT reaches GitHub.
  let hooked = false;
  server.beforePut = async ({ branch, path }) => {
    if (hooked) return;
    hooked = true;
    server.beforePut = null;
    const current = server._content(branch, path);
    const parsed = JSON.parse(current);
    parsed.tasks["t-race"] = {
      id: "t-race",
      deleted: false,
      originId: "remote-race",
      title: "Race task",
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
      updatedAt: clock.tick(1000),
      updatedBy: "race-device",
    };
    parsed.updatedAt = clock.tick(1000);
    parsed.updatedBy = "race-device";
    server.writeFileDirect(branch, path, JSON.stringify(parsed), "race change");
  };

  const resA = await A.engine.syncNow({ reason: "test" });
  assert.equal(resA.ok, true, `${resA.code} ${resA.message}`);
  assert.ok(server.conflicts >= 1);
  assert.equal(hooked, true);

  const remoteFinal = JSON.parse(server._content("fern-sync", ".fern/sync.json"));
  const titles = Object.values(remoteFinal.tasks)
    .filter((t) => !t.deleted)
    .map((t) => t.title)
    .sort();
  assert.deepEqual(titles, ["Added on B", "Edited on A", "Race task"]);
  assert.equal(A.host._tasks().filter((t) => t.deletedAt === null).length, 3);
  assert.ok(A.host._tasks().some((t) => t.title === "Race task"));
  assert.ok(A.host._tasks().some((t) => t.title === "Added on B"));
  assert.ok(A.host._tasks().some((t) => t.title === "Edited on A"));

  await syncOk(B);
  assert.equal(B.host._tasks().filter((t) => t.deletedAt === null).length, 3);
  assert.ok(B.host._tasks().some((t) => t.title === "Edited on A"));
  assert.ok(B.host._tasks().some((t) => t.title === "Race task"));
});

test("missing token / invalid config are reported without network calls", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const device = createDevice(server, {
    clock,
    name: "a",
    settings: { repo: "bad repo" },
    token: false,
  });
  const config = readPluginConfig(device.host);
  assert.equal(config.configured, false);
  assert.equal(config.issue.code, "invalid_repo");

  const res = await device.engine.syncNow();
  assert.equal(res.ok, false);
  assert.equal(res.skipped, true);
  assert.equal(res.code, "invalid_repo");
  assert.equal(server.fetchCount, 0);

  device.host._updateSettings({ repo: "acme/fern-sync" });
  const res2 = await device.engine.syncNow();
  assert.equal(res2.code, "missing_token");
  assert.equal(server.fetchCount, 0);

  device.host._setToken(true);
  server.rejectAuth = true;
  const res3 = await device.engine.syncNow();
  assert.equal(res3.ok, false);
  assert.equal(res3.code, "auth");
  const status = device.engine.getStatus();
  assert.equal(status.lastError.code, "auth");
});

test("reinstalling the plugin with an empty state adopts existing repo records by originId", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  A.host.seedList({ name: "Work" });
  const taskA = A.host.seedTask({ title: "Keep me" });
  await syncOk(A);
  const commits = server.commits.size;

  // Simulate plugin reinstall/state loss on the same Fern database.
  A.host.storage.delete("gh_repo_sync_state_v1");
  let seq = 0;
  const client = createGitHubRepoClient({
    http: { fetch: (url, options) => server.fetch(url, options) },
  });
  const replacement = createSyncEngine({
    host: A.host,
    client,
    now: () => clock.now(),
    makeId: (prefix) => `${prefix}-new-${++seq}`,
  });
  const result = await replacement.syncNow({ reason: "after reinstall" });
  assert.equal(result.ok, true, `${result.code} ${result.message}`);
  assert.equal(server.commits.size, commits);
  assert.equal(A.host._tasks().filter((t) => t.deletedAt === null).length, 1);
  assert.equal(A.host._tasks()[0].title, "Keep me");
  assert.equal(A.host._lists().length, 1);
  assert.equal(A.host._task(taskA.id).title, "Keep me");
});

test("remote deletion of a task that is already in local trash does not fail", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  const B = createDevice(server, { clock, name: "b" });
  A.host.seedTask({ title: "Trash test" });
  await syncOk(A);
  await syncOk(B);
  const taskB = B.host._tasks()[0];
  B.host.tasks.delete(taskB.id);
  await syncOk(B);
  await syncOk(A);
  await syncOk(A);
  const res = await syncOk(A);
  assert.equal(res.ok, true);
});

test("state location change resets mappings instead of mixing repositories", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  A.host.seedTask({ title: "First repo task" });
  await syncOk(A);
  const commitsBefore = server.commits.size;

  A.host._updateSettings({ path: ".fern/other.json" });
  const res = await syncOk(A);
  assert.equal(res.ok, true);
  assert.equal(res.resetState, true);
  assert.ok(server.commits.size > commitsBefore);
  const otherFile = JSON.parse(server._content("fern-sync", ".fern/other.json"));
  assert.equal(Object.values(otherFile.tasks).length, 1);
  assert.equal(Object.values(otherFile.tasks)[0].title, "First repo task");
});

test("checklist read failure aborts sync before overwriting the remote file", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });

  const task = A.host.seedTask({
    title: "Checklist task",
    checklist: [
      { title: "First", completed: false },
      { title: "Second", completed: true },
    ],
  });
  await syncOk(A);
  const commitsBefore = server.commits.size;
  const remoteBefore = server._content("fern-sync", ".fern/sync.json");

  const originalBatch = A.host.tasks.checklists;
  const originalSingle = A.host.tasks.checklist;
  A.host.tasks.checklists = () => {
    throw new Error("batch checklist read failed");
  };
  A.host.tasks.checklist = () => {
    throw new Error("single checklist read failed");
  };

  const res = await A.engine.syncNow({ reason: "test" });
  assert.equal(res.ok, false);
  assert.equal(res.code, "checklist_read_failed");
  assert.equal(server.commits.size, commitsBefore);
  assert.equal(server._content("fern-sync", ".fern/sync.json"), remoteBefore);
  assert.equal(A.host._checklists(task.id).length, 2);
  assert.equal(A.engine.getStatus().lastError.code, "checklist_read_failed");

  // The single-item fallback still works when only the batch call fails.
  A.host.tasks.checklists = () => {
    throw new Error("batch checklist read failed");
  };
  A.host.tasks.checklist = originalSingle;
  const fallback = await syncOk(A);
  assert.equal(fallback.ok, true);
  assert.equal(A.host._checklists(task.id).length, 2);
});

test("remote parent deletion detaches active subtasks instead of cascading the trash", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  const B = createDevice(server, { clock, name: "b" });

  const parentA = A.host.seedTask({ title: "Parent", notes: "keep parent memo" });
  A.host.seedTask({ title: "Child", parentId: parentA.id });
  await syncOk(A);
  await syncOk(B);

  const remote = JSON.parse(server._content("fern-sync", ".fern/sync.json"));
  const parentRemote = Object.values(remote.tasks).find((t) => t.title === "Parent");
  const childRemote = Object.values(remote.tasks).find((t) => t.title === "Child");
  assert.ok(parentRemote && childRemote);
  parentRemote.deleted = true;
  parentRemote.updatedAt = clock.tick(5000);
  parentRemote.updatedBy = "external-edit";
  server.writeFileDirect(
    "fern-sync",
    ".fern/sync.json",
    JSON.stringify({ ...remote, updatedAt: clock.tick(1000), updatedBy: "external-edit" }),
    "delete parent only",
  );

  const resB = await syncOk(B);
  assert.equal(resB.ok, true);
  const tasksB = B.host._tasks();
  const parentB = tasksB.find((t) => t.title === "Parent");
  const childB = tasksB.find((t) => t.title === "Child");
  assert.ok(parentB && childB);
  assert.ok(parentB.deletedAt !== null, "parent must be trashed on B");
  assert.equal(childB.deletedAt, null, "active subtask must stay out of the trash on B");
  assert.equal(childB.parentId, null, "active subtask must be detached on B");

  const remoteAfterB = JSON.parse(server._content("fern-sync", ".fern/sync.json"));
  const childRemoteAfterB = Object.values(remoteAfterB.tasks).find((t) => t.title === "Child");
  assert.equal(childRemoteAfterB.deleted, false);
  assert.equal(childRemoteAfterB.parentId, null);

  await syncOk(A);
  const tasksA = A.host._tasks();
  const parentA2 = tasksA.find((t) => t.title === "Parent");
  const childA2 = tasksA.find((t) => t.title === "Child");
  assert.ok(parentA2.deletedAt !== null, "parent must be trashed on A");
  assert.equal(childA2.deletedAt, null, "active subtask must stay out of the trash on A");
  assert.equal(childA2.parentId, null);

  await syncOk(B);
  const childBAfter = B.host._tasks().find((t) => t.title === "Child");
  assert.equal(childBAfter.deletedAt, null);
  assert.deepEqual(
    B.host._tasks().filter((t) => t.deletedAt === null).map((t) => t.title),
    ["Child"],
  );

  // The mock host now cascades deletions the same way Fern does.
  const cascadeParent = A.host.seedTask({ title: "Cascade parent" });
  const cascadeChild = A.host.seedTask({ title: "Cascade child", parentId: cascadeParent.id });
  assert.equal(A.host.tasks.delete(cascadeParent.id), true);
  assert.ok(A.host._task(cascadeParent.id).deletedAt !== null);
  assert.ok(A.host._task(cascadeChild.id).deletedAt !== null);
});

test("public repository is refused before reading or writing sync data", async () => {
  const clock = createClock();
  const server = createFakeGitHub({ isPrivate: false });
  const A = createDevice(server, { clock, name: "a" });
  A.host.seedTask({ title: "Secret task", notes: "private notes" });

  const commitsBefore = server.commits.size;
  const res = await A.engine.syncNow({ reason: "test" });
  assert.equal(res.ok, false);
  assert.equal(res.code, "public_repo");
  assert.equal(server.commits.size, commitsBefore);
  assert.equal(server._file("fern-sync", ".fern/sync.json"), null);
  assert.equal(server.fetchCount, 1, "only GET /repos is allowed before refusing");
  assert.equal(A.engine.getStatus().lastError.code, "public_repo");
});

test("unexpectedly empty local task snapshot aborts sync", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  A.host.seedTask({ title: "Important task" });
  await syncOk(A);
  const commitsBefore = server.commits.size;
  const remoteBefore = server._content("fern-sync", ".fern/sync.json");

  const originalList = A.host.tasks.list;
  A.host.tasks.list = () => [];
  const res = await A.engine.syncNow({ reason: "test" });
  A.host.tasks.list = originalList;

  assert.equal(res.ok, false);
  assert.equal(res.code, "local_snapshot_empty");
  assert.equal(server.commits.size, commitsBefore);
  assert.equal(server._content("fern-sync", ".fern/sync.json"), remoteBefore);
  assert.equal(A.host._tasks().filter((t) => t.deletedAt === null).length, 1);
});

test("failed state save rolls back applied remote changes so retrying creates no duplicates", async () => {
  const clock = createClock();
  const server = createFakeGitHub();
  const A = createDevice(server, { clock, name: "a" });
  const B = createDevice(server, { clock, name: "b" });

  A.host.seedTask({ title: "Shared once" });
  await syncOk(A);

  const storage = B.host.storage;
  const originalSet = storage.set;
  let failStateSave = true;
  storage.set = (key, value) => {
    if (failStateSave && key === "gh_repo_sync_state_v1") {
      failStateSave = false;
      return false;
    }
    return originalSet(key, value);
  };

  const failed = await B.engine.syncNow({ reason: "test" });
  storage.set = originalSet;
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "state_save_failed");
  assert.equal(B.host._tasks().length, 0, "created task must be rolled back when state cannot be saved");

  const retried = await syncOk(B);
  assert.equal(retried.stats.tasksPulled, 1);
  assert.equal(B.host._tasks().filter((t) => t.deletedAt === null).length, 1);

  const commitsAfter = server.commits.size;
  await syncOk(B);
  assert.equal(server.commits.size, commitsAfter);
  assert.equal(B.host._tasks().filter((t) => t.deletedAt === null).length, 1);
  assert.equal(B.host._tasks()[0].title, "Shared once");
});
