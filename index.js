// Fern plugin entry point: UI page, commands, timers and task-change debounce.

import fern from "fern";
import * as ui from "fern:ui";
import { createGitHubRepoClient } from "./github_api.js";
import { createSyncEngine } from "./sync_engine.js";
import {
  createTranslator,
  formatSyncError,
  formatSyncErrorDetail,
} from "./i18n.js";

const PLUGIN_ID = "com.ahruslan.fern-github-sync";
const VIEW_ID = "sync";
const AUTO_TIMER_ID = "gh-repo-auto-sync";
const DIRTY_TIMER_ID = "gh-repo-dirty-check";
const DIRTY_DEBOUNCE_MS = 15000;
const DIRTY_CHECK_MS = 10000;

let engine = null;
let viewMounted = false;
let dirtyAt = 0;
let eventUnsubscribers = [];

function refreshView() {
  if (!viewMounted) return;
  fern.views.refresh(VIEW_ID);
}

function pad2(value) {
  return value < 10 ? `0${value}` : String(value);
}

function formatTimestamp(ms, locale) {
  if (!ms) return "";
  const date = new Date(Number(ms));
  if (Number.isNaN(date.getTime())) return "";
  if (locale === "ru") {
    return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function phaseKey(phase) {
  switch (phase) {
    case "reading":
      return { key: "phaseReading", progress: 0.2 };
    case "merging":
      return { key: "phaseMerging", progress: 0.45 };
    case "uploading":
      return { key: "phaseUploading", progress: 0.75 };
    case "applying":
      return { key: "phaseApplying", progress: 0.9 };
    default:
      return { key: "statusSyncing", progress: 0.1 };
  }
}

function openExternalSafe(url) {
  try {
    fern.system.openExternal(url);
  } catch {
    // Host may reject invalid URLs; these are constants from the plugin.
  }
}

function renderSetupView(tr, status) {
  const issue = status.config.issue;
  return ui.vstack({ gap: 16, padding: 24 }, [
    ui.hstack({ justify: "between", align: "center" }, [
      ui.vstack({ gap: 4 }, [
        ui.heading(tr.t("title"), 1),
        ui.text({ text: tr.t("subtitle"), muted: true }),
      ]),
      ui.badge({ label: tr.t("statusNotConfigured"), color: "#f59e0b" }),
    ]),
    issue
      ? ui.card({}, [
          ui.text({
            text: `${tr.t("issuePrefix")}${formatSyncError(tr, { code: issue.code, message: issue.message })}`,
            color: "#f59e0b",
            size: "sm",
          }),
        ])
      : ui.spacer(0),
    ui.card({ title: tr.t("setupTitle"), subtitle: tr.t("setupIntro") }, [
      ui.vstack({ gap: 10 }, [
        ui.text({ text: tr.t("setupStep1") }),
        ui.text({ text: tr.t("setupStep2") }),
        ui.text({ text: tr.t("setupStep3") }),
        ui.text({ text: tr.t("setupStep4") }),
        ui.hstack({ gap: 8, wrap: true }, [
          ui.button({
            label: tr.t("openSettings"),
            variant: "primary",
            onClick: () => fern.ui.openSettings(),
          }),
          ui.button({
            label: tr.t("createRepo"),
            variant: "secondary",
            onClick: () => openExternalSafe("https://github.com/new"),
          }),
          ui.button({
            label: tr.t("createToken"),
            variant: "ghost",
            onClick: () => openExternalSafe("https://github.com/settings/personal-access-tokens/new"),
          }),
        ]),
      ]),
    ]),
    ui.text({ text: tr.t("scopeNote"), muted: true, size: "sm" }),
  ]);
}

function renderConfiguredView(tr, status) {
  const cfg = status.config;
  const syncing = Boolean(status.syncing);
  const hasError = Boolean(status.lastError) && !syncing;
  let badgeLabel = tr.t("statusReady");
  let badgeColor = "#22c55e";
  if (syncing) {
    badgeLabel = tr.t("statusSyncing");
    badgeColor = "#f59e0b";
  } else if (hasError) {
    badgeLabel = tr.t("statusError");
    badgeColor = "#ef4444";
  }

  const last = status.lastSync || null;
  const pushed = last ? Number(last.tasksPushed || 0) + Number(last.listsPushed || 0) : 0;
  const pulled = last ? Number(last.tasksPulled || 0) + Number(last.listsPulled || 0) : 0;
  const conflicts = last ? Number(last.conflicts || 0) : 0;
  const lastSyncText = last ? formatTimestamp(last.at, tr.locale) : tr.t("neverSynced");
  const phaseInfo = phaseKey(status.phase);
  const repoUrl = cfg.repo ? `https://github.com/${cfg.repo}` : "";

  return ui.vstack({ gap: 16, padding: 24 }, [
    ui.hstack({ justify: "between", align: "center" }, [
      ui.vstack({ gap: 4 }, [
        ui.heading(tr.t("title"), 1),
        ui.text({ text: tr.t("subtitle"), muted: true }),
      ]),
      ui.badge({ label: badgeLabel, color: badgeColor }),
    ]),

    ui.card({}, [
      ui.vstack({ gap: 8 }, [
        ui.keyValue({ label: tr.t("repoLabel"), value: cfg.repo }),
        ui.keyValue({
          label: tr.t("branchLabel"),
          value: cfg.branch || tr.t("defaultBranch"),
        }),
        cfg.branch
          ? ui.spacer(0)
          : ui.text({
              text: tr.t("branchNote", { branch: last?.branch || tr.t("defaultBranch") }),
              muted: true,
              size: "sm",
            }),
        ui.keyValue({ label: tr.t("pathLabel"), value: cfg.path }),
        ui.keyValue({
          label: tr.t("tokenLabel"),
          value: cfg.hasToken ? tr.t("tokenSet") : tr.t("tokenMissing"),
        }),
        ui.keyValue({
          label: tr.t("autoSyncLabel"),
          value: cfg.autoSync ? tr.t("autoEvery", { min: cfg.intervalMin }) : tr.t("manualOnly"),
        }),
        ui.hstack({ gap: 8, wrap: true }, [
          ui.button({
            label: syncing ? tr.t("syncingButton") : tr.t("syncNow"),
            variant: "primary",
            loading: syncing,
            disabled: syncing,
            onClick: () => runManualSync(true),
          }),
          ui.button({
            label: tr.t("settings"),
            variant: "secondary",
            onClick: () => fern.ui.openSettings(),
          }),
          repoUrl
            ? ui.button({
                label: tr.t("openRepository"),
                variant: "ghost",
                onClick: () => openExternalSafe(repoUrl),
              })
            : ui.spacer(0),
        ]),
      ]),
    ]),

    syncing
      ? ui.progress({
          value: phaseInfo.progress,
          label: tr.t(phaseInfo.key),
        })
      : ui.spacer(0),

    hasError
      ? ui.card({ title: tr.t("errorTitle") }, [
          ui.vstack({ gap: 4 }, [
            ui.text({ text: formatSyncError(tr, status.lastError), color: "#ef4444", size: "sm" }),
            formatSyncErrorDetail(status.lastError)
              ? ui.text({
                  text: tr.t("rawDetail", { detail: formatSyncErrorDetail(status.lastError) }),
                  muted: true,
                  size: "sm",
                })
              : ui.spacer(0),
          ]),
        ])
      : ui.spacer(0),

    ui.grid({ cols: 2, gap: 8 }, [
      ui.card({}, [
        ui.keyValue({ label: tr.t("pushedLabel"), value: String(pushed) }),
      ]),
      ui.card({}, [
        ui.keyValue({ label: tr.t("pulledLabel"), value: String(pulled) }),
      ]),
      ui.card({}, [
        ui.keyValue({ label: tr.t("conflictsLabel"), value: String(conflicts) }),
      ]),
      ui.card({}, [
        ui.keyValue({
          label: tr.t("trackedLabel"),
          value: tr.t("recordsValue", {
            tasks: status.trackedTasks,
            lists: status.trackedLists,
          }),
        }),
      ]),
    ]),

    ui.card({}, [
      ui.vstack({ gap: 6 }, [
        ui.keyValue({ label: tr.t("lastSyncLabel"), value: lastSyncText }),
        last
          ? ui.text({
              text: tr.t("lastSyncDetails", {
                tp: Number(last.tasksPushed || 0),
                tl: Number(last.tasksPulled || 0),
                lp: Number(last.listsPushed || 0),
                ll: Number(last.listsPulled || 0),
                c: conflicts,
              }),
              muted: true,
              size: "sm",
            })
          : ui.spacer(0),
        ui.text({ text: tr.t("autoNote"), muted: true, size: "sm" }),
      ]),
    ]),

    ui.text({ text: tr.t("scopeNote"), muted: true, size: "sm" }),
  ]);
}

function renderView() {
  const tr = createTranslator(fern);
  if (!engine) {
    return ui.vstack({ gap: 12, padding: 24 }, [
      ui.heading(tr.t("title"), 1),
      ui.text({ text: tr.t("statusNotConfigured"), muted: true }),
    ]);
  }
  const status = engine.getStatus();
  if (!status.config.configured) {
    return renderSetupView(tr, status);
  }
  return renderConfiguredView(tr, status);
}

async function runManualSync(showToast) {
  const tr = createTranslator(fern);
  if (!engine) return { ok: false, code: "not_configured", message: "not ready" };
  dirtyAt = 0;
  const result = await engine.syncNow({ manual: true, reason: "manual" });
  if (showToast) {
    if (result.ok) {
      const up =
        Number(result.stats?.tasksPushed || 0) + Number(result.stats?.listsPushed || 0);
      const down =
        Number(result.stats?.tasksPulled || 0) + Number(result.stats?.listsPulled || 0);
      if (up === 0 && down === 0) {
        fern.ui.toast(tr.t("toastUpToDate"), "info");
      } else {
        fern.ui.toast(tr.t("toastSynced", { up, down }), "success");
      }
    } else if (result.code === "busy") {
      fern.ui.toast(tr.t("toastBusy"), "info");
    } else {
      fern.ui.toast(formatSyncError(tr, result), result.skipped ? "warning" : "error");
    }
  }
  refreshView();
  return result;
}

function configureTimers() {
  fern.timers.clearInterval(AUTO_TIMER_ID);
  fern.timers.clearInterval(DIRTY_TIMER_ID);
  if (!engine) return;
  const config = engine.getStatus().config;
  const autoEnabled = config.autoSync && config.configured;
  if (!autoEnabled) {
    dirtyAt = 0;
    return;
  }
  const intervalMs = Math.max(60000, Math.min(86400000, config.intervalMin * 60000));
  fern.timers.setInterval(AUTO_TIMER_ID, intervalMs, async () => {
    if (!engine || engine.isSyncing()) return;
    if (!engine.getStatus().config.configured) return;
    await engine.syncNow({ reason: "timer" });
    refreshView();
  });
  fern.timers.setInterval(DIRTY_TIMER_ID, DIRTY_CHECK_MS, async () => {
    if (!dirtyAt || !engine || engine.isSyncing()) return;
    if (Date.now() - dirtyAt < DIRTY_DEBOUNCE_MS) return;
    if (!engine.getStatus().config.configured) return;
    dirtyAt = 0;
    await engine.syncNow({ reason: "change" });
    refreshView();
  });
}

function onLocalTaskEvent(ev) {
  if (ev && ev.originPlugin === PLUGIN_ID) return;
  if (!engine) return;
  const config = engine.getStatus().config;
  if (!config.autoSync || !config.configured) return;
  dirtyAt = Date.now();
}

export function activate() {
  const client = createGitHubRepoClient({
    http: {
      fetch: (url, options) => fern.http.fetch(url, options),
    },
  });
  engine = createSyncEngine({
    host: fern,
    client,
    notify: () => refreshView(),
  });
  viewMounted = false;
  dirtyAt = 0;
  eventUnsubscribers = [];

  fern.views.register(VIEW_ID, {
    mount() {
      viewMounted = true;
    },
    unmount() {
      viewMounted = false;
    },
    render() {
      return renderView();
    },
  });

  fern.commands.register("sync_now", async () => runManualSync(true));

  for (const kind of [
    "task.created",
    "task.updated",
    "task.completed",
    "task.reopened",
    "task.deleted",
  ]) {
    const unsubscribe = fern.events.on(kind, onLocalTaskEvent);
    if (typeof unsubscribe === "function") eventUnsubscribers.push(unsubscribe);
  }

  fern.settings.onChange(() => {
    configureTimers();
    const status = engine.getStatus();
    if (status.config.autoSync && status.config.configured) {
      // Trigger a debounced sync shortly after settings are saved.
      dirtyAt = Date.now() - DIRTY_DEBOUNCE_MS;
    }
    refreshView();
  });

  configureTimers();
  const initialStatus = engine.getStatus();
  if (initialStatus.config.autoSync && initialStatus.config.configured) {
    Promise.resolve(engine.syncNow({ reason: "startup" }))
      .then(() => refreshView())
      .catch(() => refreshView());
  }
}

export function deactivate() {
  fern.timers.clearInterval(AUTO_TIMER_ID);
  fern.timers.clearInterval(DIRTY_TIMER_ID);
  for (const unsubscribe of eventUnsubscribers) {
    try {
      unsubscribe();
    } catch {
      // Ignore host teardown errors.
    }
  }
  eventUnsubscribers = [];
  viewMounted = false;
  dirtyAt = 0;
  engine = null;
}
