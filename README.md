# Fern GitHub Sync (`com.ahruslan.fern-github-sync`)

Two-way sync for [Fern](https://github.com/atabits/fern) tasks and projects through a **private GitHub repository** — no custom sync server required.

The plugin stores your synced data in a single JSON file in your own repository, commits each sync, and merges concurrent changes from multiple devices.

## Features

- **Two-way sync** of tasks and lists via the GitHub Contents API.
- **Tasks:** title, notes, project/list, parent task (subtasks), kind, priority, due date/time, deadline, start/end dates, schedule bucket, horizon, repeat rule, tags, checklist items, completed / won't-do / in-progress / pinned state, location, timezone, floating flag, constant reminder and reminders.
- **Projects (`Fern lists`):** creation (name, color, icon, kind, notes, deadline) and renames in both directions.
- **No Fern IDs required remotely:** stable sync IDs are mapped to local Fern IDs on each device; copied databases and reinstalled plugin state are adopted by `originId`.
- **Field-level three-way merge:** edits to different fields on two devices merge cleanly; conflicting edits on the same field use a deterministic newest-wins rule.
- **Deletions with tombstones:** a deleted task stays in GitHub history as a tombstone and moves to Fern Trash on other devices. Restoring a task in Fern pushes it back; restoring remotely recreates the local task.
- **Private repository, no server:** optional dedicated branch (auto-created from the default branch), configurable file path, commit history as automatic versioning.
- **Secrets-safe auth:** fine-grained GitHub PAT is stored in Fern's encrypted `SecretsVault` and passed to `fern.http.fetch` as a host-interpolated `${secret:token}` header; JavaScript never sees the raw token.
- **Background sync:** configurable interval + debounced sync after local edits while Fern is open; manual sync from the plugin page or command palette (`GitHub Sync: Sync Now`).
- **Bilingual UI:** Russian and English plugin page, plus clear setup/error hints.

## What is NOT synced

- Attachments / files
- Habits and habit check-ins
- Focus/Pomodoro history
- Countdowns
- Themes, keyboard shortcuts and Fern app settings
- Project folders, project colors/icons changes on existing projects (metadata is applied when a project is first created), sections, task `sectionId`, sorting/order, archived flags
- Task completion/reopen timestamps (boolean states are synced; Fern sets local timestamps)

> Sync currently targets **GitHub** repositories. The JSON format is provider-neutral; GitLab support could be added with another storage client.

## Requirements and limits

- Fern desktop `>= 0.4.0`, plugin API `1`.
- A **private** GitHub repository with at least one commit (for example an initialized README). The plugin checks visibility and refuses to sync to a public repository, because the sync file is plain JSON.
- A fine-grained GitHub Personal Access Token scoped to that repository with **Contents: Read and write** (Metadata: Read is included automatically). A classic PAT with `repo` scope also works.
- Sync file limit: up to **3 MiB** of JSON. A single sync file is intentionally used so merges stay atomic; this is enough for thousands of tasks, but not for huge archives.
- Lists are never deleted remotely (Fern's plugin API has no delete-list call); deleting a project locally does not delete it for other devices.
- Repeating tasks: repeat rules, dates, and completed occurrences sync as task records. Completion replay avoids creating duplicate recurrence copies, but recurring-task behavior is the most provider-specific part of Fern and should be spot-checked.

## Setup

1. Create a private GitHub repository with an initial commit (e.g. add a README).
2. Create a fine-grained Personal Access Token:
   - Repository access: **Only select repositories** → your sync repository.
   - Permissions: **Contents: Read and write**.
   - Copy the token.
3. In Fern open **Settings → Plugins → Installed → GitHub Sync** and fill:
   - **GitHub Repository:** `owner/repo`
   - **Sync Branch:** default `fern-sync` (auto-created from the default branch on first sync). Leave empty to use the default branch.
   - **Sync File Path:** default `.fern/sync.json`
   - **Personal Access Token:** paste the PAT
   - **Automatic Sync / Interval** as preferred.
4. Open the plugin page **GitHub Sync** and press **Sync Now**. The first sync creates the branch/file and pushes local tasks and projects.
5. On another Fern device, install the plugin, enter the same repository/branch/path/token, and sync — or configure the plugin there and wait for the first automatic sync.

### How data is stored

The sync file is compact JSON:

```json
{
  "schema": 1,
  "app": "com.ahruslan.fern-github-sync",
  "updatedAt": 1800000000000,
  "updatedBy": "dev_...",
  "lists": { "<sync-id>": { "id": "<sync-id>", "name": "Work", "updatedAt": 0, "updatedBy": "dev_..." } },
  "tasks": { "<sync-id>": { "id": "<sync-id>", "deleted": false, "title": "...", "checklist": [], "updatedAt": 0, "updatedBy": "dev_..." } }
}
```

Sync IDs are random plugin-generated IDs, not Fern task IDs. The file is plaintext JSON — keep the repository private. Fern's own local database and attachments are not uploaded.

### Conflicts

- Each device stores the last synced snapshot (base) locally in plugin storage.
- Local vs base and remote vs base are compared field by field.
- Only one side changed → take that change.
- Both sides changed the same field → the newer `updatedAt` wins; ties break deterministically by writer device ID.
- GitHub file conflicts (`sha` mismatch during upload) are retried: the plugin re-reads the latest file, re-merges, and retries up to 4 times.

## Install

### From the official registry

After the plugin is published to `atabits/fern-plugins`, install it from **Settings → Plugins → Browse → GitHub Sync**.

### Local development install

```bash
git clone https://github.com/ahruslan17/fern-github-sync.git
cd fern-github-sync
npm test
npm run install:fern
```

Then restart Fern or reload plugins in **Settings → Plugins**, approve the declared permissions (`tasks:read/write`, `lists:read/write`, `storage`, network `api.github.com`), and configure the plugin.

Install into an isolated Fern data directory:

```bash
FERN_DATA_DIR=/tmp/fern-dev npm run install:fern
```

## Development

The plugin is plain ES modules with no runtime dependencies (QuickJS-compatible). `npm test` uses Node's built-in test runner and an in-memory Fern host + fake GitHub REST server.

```bash
npm test                 # syntax checks + unit/integration tests
npm run pack             # deterministic dist/plugin.zip + SHA-256
npm run install:fern     # copy into Fern's plugin directory
```

### Project layout

| File | Responsibility |
| --- | --- |
| `manifest.json` | Fern plugin manifest: permissions, page, command, settings |
| `index.js` | UI page, command, timers, task-change debounce, Fern host wiring |
| `sync_core.js` | Pure normalization, remote schema parsing, three-way merge, plan generation |
| `sync_engine.js` | Orchestration: read GitHub file, plan, upload retry, apply local plan in `fern.batch`, state persistence |
| `github_api.js` | GitHub Contents/Git-ref client, path/branch validation, error classification |
| `base64.js` | QuickJS-safe UTF-8 + Base64 helpers |
| `i18n.js` | Russian/English UI strings and error explanations |
| `tests/` | Node tests with `mock_host.mjs` and `mock_github.mjs` |
| `scripts/pack.mjs` | Zero-dependency deterministic plugin ZIP packer |

### Plugin API usage

- `fern.tasks.list({ includeDeleted: true })`, `fern.tasks.checklists(ids)` — snapshot all tasks and checklists.
- `fern.tasks.create/update/delete` — apply remote changes; boolean flags applied via `update`.
- `fern.lists.all/create/rename` — pull/create/rename projects.
- `fern.batch` — apply local changes atomically (Fern rolls back on error).
- `fern.storage` — per-plugin state: mappings, base snapshot, last sync/error.
- `fern.http.fetch` with network allowlist `api.github.com` and `${secret:token}` Authorization header.
- `fern.timers.setInterval` (minimum 10s; auto interval minimum 60s, debounce check every 10s).
- `fern.views`, `fern.commands`, `fern.events`, `fern.settings.onChange`.

## Publishing to `atabits/fern-plugins`

1. `npm test && npm run pack` → `dist/plugin.zip` and SHA-256.
2. Create a GitHub Release in this repository and attach `dist/plugin.zip`.
3. Open a PR to `atabits/fern-plugins` adding `plugins/com.ahruslan.fern-github-sync.json`:

```json
{
  "id": "com.ahruslan.fern-github-sync",
  "version": "0.1.0",
  "source_url": "https://github.com/ahruslan17/fern-github-sync/releases/download/v0.1.0/plugin.zip",
  "sha256": "<64-char lowercase hex from npm run pack>",
  "homepage": "https://github.com/ahruslan17/fern-github-sync",
  "min_fern_version": "0.4.0",
  "tags": ["sync", "github", "backup", "tasks"]
}
```

Registry archive constraints: `.zip` ≤ 10 MiB, unpacked ≤ 32 MiB, each JS file ≤ 2 MiB. This plugin's bundle is only a few dozen KiB.

## Security notes

- The PAT is never read by plugin JavaScript. It is stored in Fern's encrypted `SecretsVault` and interpolated by the Rust host into the `Authorization` header.
- Request URLs are restricted by the plugin manifest to `api.github.com`.
- Sync data is not end-to-end encrypted by the plugin; rely on a private GitHub repository and GitHub account security. If you need E2EE, use Fern's built-in Fern Cloud / self-hosted `fern-server` sync instead.
- The plugin only reads/writes the configured repository path and branch; it does not touch other repository files.

## License

MIT © 2026 ahruslan17
