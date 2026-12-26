// In-memory fake GitHub REST Contents/Git-ref API for integration tests.

import { base64DecodeText, base64EncodeText } from "../base64.js";

function lowerHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers || {})) {
    out[key.toLowerCase()] = String(value);
  }
  return out;
}

function makeResponse(status, data, headers = {}, rawText = null) {
  const text = rawText !== null ? rawText : data === undefined ? "" : JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: lowerHeaders({
      "x-ratelimit-limit": "5000",
      "x-ratelimit-remaining": "4990",
      ...headers,
    }),
    body: text,
    text: () => text,
    json: () => JSON.parse(text),
  };
}

export function createFakeGitHub(options = {}) {
  const owner = options.owner || "acme";
  const repoName = options.repo || "fern-sync";
  const defaultBranch = options.defaultBranch || "main";
  const initialContent = options.initialContent; // string or undefined
  const initialPath = options.initialPath || ".fern/sync.json";
  let blobSeq = 0;
  let commitSeq = 0;

  const commits = new Map();
  const branches = new Map();

  function newCommit(files) {
    commitSeq += 1;
    const sha = `commit-${commitSeq}`;
    commits.set(sha, cloneFiles(files));
    return sha;
  }

  function cloneFiles(files) {
    const out = {};
    for (const [path, entry] of Object.entries(files || {})) {
      out[path] = { content: entry.content, sha: entry.sha };
    }
    return out;
  }

  // Initialize repository with one commit on the default branch.
  const baseFiles = {};
  if (initialContent !== undefined) {
    blobSeq += 1;
    baseFiles[initialPath] = { content: initialContent, sha: `blob-${blobSeq}` };
  }
  const baseCommit = newCommit(baseFiles);
  branches.set(defaultBranch, { sha: baseCommit, files: cloneFiles(baseFiles) });

  const server = {
    owner,
    repo: repoName,
    defaultBranch,
    commits,
    branches,
    requests: [],
    conflicts: 0,
    beforePut: null,
    rejectAuth: false,
    fetchCount: 0,
    isPrivate: options.isPrivate !== false,

    _file(branch, path) {
      const b = branches.get(branch);
      if (!b) return null;
      return b.files[path] || null;
    },

    _content(branch, path) {
      const file = server._file(branch, path);
      return file ? file.content : null;
    },

    writeFileDirect(branch, path, content, message = "external edit") {
      const b = branches.get(branch);
      if (!b) throw new Error(`branch ${branch} not found`);
      blobSeq += 1;
      const nextFiles = cloneFiles(b.files);
      nextFiles[path] = { content, sha: `blob-${blobSeq}` };
      const commitSha = newCommit(nextFiles);
      branches.set(branch, { sha: commitSha, files: nextFiles });
      return { sha: commitSha, commits: commitSeq };
    },

    async fetch(url, requestOptions = {}) {
      server.fetchCount += 1;
      const parsed = new URL(url);
      if (parsed.hostname !== "api.github.com" || parsed.protocol !== "https:") {
        throw new Error(`network permission denied for ${url}`);
      }
      const method = String(requestOptions.method || "GET").toUpperCase();
      const headers = {};
      for (const [key, value] of Object.entries(requestOptions.headers || {})) {
        headers[key.toLowerCase()] = value;
      }
      const auth = headers.authorization || "";
      server.requests.push({ method, url, path: parsed.pathname + parsed.search, headers });
      if (server.rejectAuth || !auth) {
        return makeResponse(401, { message: "Bad credentials" });
      }

      const segments = parsed.pathname.split("/").filter(Boolean);
      const reqOwner = decodeURIComponent(segments[1] || "");
      const reqRepo = decodeURIComponent(segments[2] || "");
      if (segments[0] !== "repos" || reqOwner !== owner || reqRepo !== repoName) {
        return makeResponse(404, { message: "Not Found" });
      }
      const rest = segments.slice(3);

      // GET /repos/{owner}/{repo}
      if (rest.length === 0 && method === "GET") {
        return makeResponse(200, {
          default_branch: defaultBranch,
          private: server.isPrivate,
          permissions: { admin: true, push: true, pull: true },
        });
      }

      // GET /repos/{owner}/{repo}/git/ref/heads/{branch...}
      if (method === "GET" && rest[0] === "git" && rest[1] === "ref" && rest[2] === "heads") {
        const branch = rest
          .slice(3)
          .map((s) => decodeURIComponent(s))
          .join("/");
        const info = branches.get(branch);
        if (!info) return makeResponse(404, { message: "Not Found" });
        return makeResponse(200, {
          ref: `refs/heads/${branch}`,
          object: { sha: info.sha, type: "commit" },
        });
      }

      // POST /repos/{owner}/{repo}/git/refs
      if (method === "POST" && rest[0] === "git" && rest[1] === "refs") {
        const body = JSON.parse(requestOptions.body || "{}");
        const ref = String(body.ref || "");
        if (!ref.startsWith("refs/heads/")) {
          return makeResponse(422, { message: "Invalid ref" });
        }
        const branch = ref.slice("refs/heads/".length);
        if (branches.has(branch)) {
          return makeResponse(422, { message: "Reference already exists" });
        }
        let source = null;
        for (const info of branches.values()) {
          if (info.sha === body.sha) source = info;
        }
        if (!source && commits.has(body.sha)) {
          source = { sha: body.sha, files: commits.get(body.sha) };
        }
        if (!source) return makeResponse(422, { message: "Object does not exist" });
        branches.set(branch, { sha: source.sha, files: cloneFiles(source.files) });
        return makeResponse(201, { ref, object: { sha: source.sha, type: "commit" } });
      }

      // Contents API
      if (rest[0] === "contents") {
        const encodedPath = rest.slice(1);
        const path = encodedPath.map((s) => decodeURIComponent(s)).join("/");
        const branchName = parsed.searchParams.get("ref") || defaultBranch;

        if (method === "GET") {
          const info = branches.get(branchName);
          if (!info) return makeResponse(404, { message: "Not Found" });
          const file = info.files[path];
          if (!file) return makeResponse(404, { message: "Not Found" });
          const size = new TextEncoder().encode(file.content).length;
          if ((headers.accept || "").includes("application/vnd.github.raw")) {
            return makeResponse(200, undefined, { "content-type": "application/json" }, file.content);
          }
          if (size > 1024 * 1024) {
            return makeResponse(200, {
              type: "file",
              name: path.split("/").pop(),
              path,
              sha: file.sha,
              size,
              encoding: "none",
              content: "",
            });
          }
          return makeResponse(200, {
            type: "file",
            name: path.split("/").pop(),
            path,
            sha: file.sha,
            size,
            encoding: "base64",
            content: base64EncodeText(file.content),
          });
        }

        if (method === "PUT") {
          const body = JSON.parse(requestOptions.body || "{}");
          const targetBranch = body.branch || defaultBranch;
          if (!branches.has(targetBranch)) {
            return makeResponse(422, { message: "Invalid request. Branch not found" });
          }
          if (server.beforePut) {
            await server.beforePut({ branch: targetBranch, path, headers, body: requestOptions.body });
          }
          const info = branches.get(targetBranch);
          const existing = info.files[path];
          if (existing) {
            if (!body.sha) {
              server.conflicts += 1;
              return makeResponse(422, { message: "Invalid request. sha wasn't supplied." });
            }
            if (body.sha !== existing.sha) {
              server.conflicts += 1;
              return makeResponse(409, { message: "sha does not match" });
            }
          } else if (body.sha) {
            server.conflicts += 1;
            return makeResponse(409, { message: "sha does not match" });
          }
          const content = base64DecodeText(String(body.content || ""));
          blobSeq += 1;
          const fileSha = `blob-${blobSeq}`;
          const nextFiles = cloneFiles(info.files);
          nextFiles[path] = { content, sha: fileSha };
          const commitSha = newCommit(nextFiles);
          branches.set(targetBranch, { sha: commitSha, files: nextFiles });
          server.requests[server.requests.length - 1].commitMessage = body.message;
          return makeResponse(201, {
            content: { name: path.split("/").pop(), path, sha: fileSha },
            commit: { sha: commitSha },
          });
        }
      }

      return makeResponse(404, { message: "Not Found" });
    },
  };

  return server;
}
