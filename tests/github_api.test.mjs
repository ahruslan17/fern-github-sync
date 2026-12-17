import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTH_HEADER_VALUE,
  GitHubApiError,
  GitHubConflictError,
  buildCommitMessage,
  createGitHubRepoClient,
  parseRepoSlug,
  validateBranchName,
  validateSyncPath,
} from "../github_api.js";
import { createFakeGitHub } from "./mock_github.mjs";

function clientFor(server) {
  return createGitHubRepoClient({
    http: { fetch: (url, options) => server.fetch(url, options) },
  });
}

test("repo, branch and path validation", () => {
  assert.deepEqual(parseRepoSlug("acme/fern-sync"), {
    owner: "acme",
    name: "fern-sync",
    slug: "acme/fern-sync",
  });
  assert.throws(() => parseRepoSlug("acme"), /owner\/repo/);
  assert.throws(() => parseRepoSlug("acme/repo/extra"), /owner\/repo/);
  assert.throws(() => parseRepoSlug("acme/bad repo"), /owner\/repo/);
  assert.equal(validateBranchName("fern-sync"), "fern-sync");
  assert.equal(validateBranchName("sync/fern"), "sync/fern");
  assert.equal(validateBranchName(""), "");
  assert.throws(() => validateBranchName("bad branch"), /not valid/);
  assert.throws(() => validateBranchName("a..b"), /not valid/);
  assert.equal(validateSyncPath(".fern/sync.json"), ".fern/sync.json");
  assert.equal(validateSyncPath(" sync/state.json "), "sync/state.json");
  assert.throws(() => validateSyncPath("/abs.json"), /relative/);
  assert.throws(() => validateSyncPath("../escape.json"), /invalid segment/);
  assert.throws(() => validateSyncPath("a//b.json"), /invalid segment/);
});

test("commit messages are compact", () => {
  assert.equal(buildCommitMessage({ tasks: 1, lists: 0 }), "fern-sync: update (1 task) [skip ci]");
  assert.equal(
    buildCommitMessage({ tasks: 3, lists: 2 }),
    "fern-sync: update (3 tasks, 2 lists) [skip ci]",
  );
  assert.equal(buildCommitMessage({}), "fern-sync: update [skip ci]");
});

test("client validates auth header, creates missing branch, writes and reads file", async () => {
  const server = createFakeGitHub({ initialContent: "old", initialPath: "README.md" });
  const client = clientFor(server);

  const missing = await client.readSyncFile({
    repo: "acme/fern-sync",
    branch: "fern-sync",
    path: ".fern/sync.json",
  });
  assert.equal(missing.file.exists, false);
  // The fake initial file is on main, not fern-sync, so the configured branch was created.
  assert.equal(missing.branch, "fern-sync");
  assert.equal(server.branches.has("fern-sync"), true);
  assert.equal(server.requests[0].headers.authorization, AUTH_HEADER_VALUE);

  const created = await client.putFile({
    repo: "acme/fern-sync",
    branch: "fern-sync",
    path: ".fern/sync.json",
    content: '{"schema":1,"lists":{},"tasks":{}}',
    sha: null,
    message: buildCommitMessage({ tasks: 0, lists: 0 }),
  });
  assert.ok(created.sha);
  assert.ok(created.commitSha);
  assert.equal(
    server._content("fern-sync", ".fern/sync.json"),
    '{"schema":1,"lists":{},"tasks":{}}',
  );
  assert.equal(server._content("main", "README.md"), "old");
  assert.equal(server._content("main", ".fern/sync.json"), null);

  const read = await client.readSyncFile({
    repo: "acme/fern-sync",
    branch: "fern-sync",
    path: ".fern/sync.json",
  });
  assert.equal(read.file.exists, true);
  assert.equal(read.file.content, '{"schema":1,"lists":{},"tasks":{}}');
  assert.equal(read.file.sha, created.sha);

  // Second write with the current sha succeeds; stale sha is a conflict.
  const updated = await client.putFile({
    repo: "acme/fern-sync",
    branch: "fern-sync",
    path: ".fern/sync.json",
    content: '{"schema":1,"lists":{},"tasks":{}} ',
    sha: read.file.sha,
    message: "update",
  });
  assert.notEqual(updated.commitSha, created.commitSha);

  await assert.rejects(
    () =>
      client.putFile({
        repo: "acme/fern-sync",
        branch: "fern-sync",
        path: ".fern/sync.json",
        content: "stale",
        sha: read.file.sha,
        message: "stale write",
      }),
    (error) => error instanceof GitHubConflictError && error.conflict === true,
  );
});

test("client handles default branch, branch names with slash and Unicode file paths", async () => {
  const server = createFakeGitHub();
  const client = clientFor(server);
  const read = await client.readSyncFile({
    repo: "acme/fern-sync",
    branch: "",
    path: "данные/синк.json",
  });
  assert.equal(read.branch, "main");
  assert.equal(read.file.exists, false);
  await client.putFile({
    repo: "acme/fern-sync",
    branch: "main",
    path: "данные/синк.json",
    content: "тест",
    sha: null,
    message: "unicode",
  });
  const verify = await client.getFile({
    repo: "acme/fern-sync",
    branch: "main",
    path: "данные/синк.json",
  });
  assert.equal(verify.content, "тест");

  const withSlash = await client.ensureBranch({ repo: "acme/fern-sync", branch: "sync/fern" });
  assert.equal(withSlash.branch, "sync/fern");
  assert.equal(server.branches.has("sync/fern"), true);
});

test("client reads files over 1 MiB via raw media type", async () => {
  const server = createFakeGitHub();
  const big = "x".repeat(1024 * 1024 + 100);
  server.writeFileDirect("main", ".fern/sync.json", big);
  const client = clientFor(server);
  const file = await client.getFile({
    repo: "acme/fern-sync",
    branch: "main",
    path: ".fern/sync.json",
  });
  assert.equal(file.exists, true);
  assert.equal(file.content.length, big.length);
  assert.ok(
    server.requests.some((r) => String(r.headers.accept || "").includes("application/vnd.github.raw")),
  );
});

test("client maps GitHub errors to stable codes", async () => {
  const server = createFakeGitHub();
  server.rejectAuth = true;
  const client = clientFor(server);
  await assert.rejects(
    () => client.getRepoInfo({ repo: "acme/fern-sync" }),
    (error) => error instanceof GitHubApiError && error.code === "auth" && error.status === 401,
  );

  const fakeHttp = (reply) => ({
    fetch: async () => ({
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      headers: reply.headers || {},
      body: JSON.stringify(reply.body || {}),
      text() {
        return JSON.stringify(reply.body || {});
      },
    }),
  });

  const rateLimited = createGitHubRepoClient({
    http: fakeHttp({
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1900000000" },
      body: { message: "API rate limit exceeded" },
    }),
  });
  await assert.rejects(
    () => rateLimited.getRepoInfo({ repo: "acme/fern-sync" }),
    (error) => error.code === "rate_limit",
  );

  const branchMissing = createGitHubRepoClient({
    http: fakeHttp({ status: 422, body: { message: "Invalid request. Branch not found" } }),
  });
  await assert.rejects(
    () =>
      branchMissing.putFile({
        repo: "acme/fern-sync",
        branch: "fern-sync",
        path: ".fern/sync.json",
        content: "{}",
        sha: null,
        message: "x",
      }),
    (error) => error.code === "branch_not_found",
  );

  const conflict = createGitHubRepoClient({
    http: fakeHttp({ status: 409, body: { message: "sha does not match" } }),
  });
  await assert.rejects(
    () =>
      conflict.putFile({
        repo: "acme/fern-sync",
        branch: "fern-sync",
        path: ".fern/sync.json",
        content: "{}",
        sha: "blob-1",
        message: "x",
      }),
    (error) => error instanceof GitHubConflictError && error.code === "conflict",
  );
});
