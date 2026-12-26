// Russian/English strings for the plugin page and error hints.

const STRINGS = {
  en: {
    title: "GitHub Sync",
    subtitle:
      "Two-way sync of Fern tasks and lists through a private GitHub repository. No extra server required.",
    statusReady: "Ready",
    statusNotConfigured: "Not configured",
    statusSyncing: "Syncing…",
    statusError: "Sync error",
    phaseReading: "Reading repository…",
    phaseMerging: "Merging changes…",
    phaseUploading: "Saving to GitHub…",
    phaseApplying: "Applying remote changes…",
    setupTitle: "Connect a private GitHub repository",
    setupIntro:
      "Fern stores tasks, lists, checklists, tags and dates in one JSON file in your own repository. Everything stays in your GitHub account.",
    setupStep1:
      "1. Create a private GitHub repository with an initial commit (for example, add a README).",
    setupStep2:
      "2. Create a fine-grained Personal Access Token for that repository with Contents: Read and write.",
    setupStep3:
      "3. Open plugin settings and enter Repository (owner/repo), Branch, File Path and the token.",
    setupStep4:
      "4. Come back here and press Sync Now. The plugin creates the sync branch/file on the first run.",
    openSettings: "Open plugin settings",
    createRepo: "New GitHub repository",
    createToken: "Create fine-grained PAT",
    issuePrefix: "Setup: ",
    syncNow: "Sync Now",
    syncingButton: "Syncing",
    openRepository: "Open repository",
    settings: "Settings",
    repoLabel: "Repository",
    branchLabel: "Branch",
    defaultBranch: "default branch",
    pathLabel: "Sync file",
    tokenLabel: "Token",
    tokenSet: "configured",
    tokenMissing: "not set",
    autoSyncLabel: "Auto sync",
    autoEvery: "every {min} min + after edits",
    manualOnly: "manual only",
    lastSyncLabel: "Last sync",
    neverSynced: "not yet",
    pushedLabel: "Pushed ↑",
    pulledLabel: "Pulled ↓",
    conflictsLabel: "Conflicts",
    trackedLabel: "Synced records",
    recordsValue: "{tasks} tasks · {lists} lists",
    lastSyncDetails:
      "Tasks ↑{tp} ↓{tl} · Lists ↑{lp} ↓{ll} · Conflicts: {c}",
    scopeNote:
      "Synced: tasks and subtasks, notes, checklists, tags, dates, priorities, repeating rules, projects (create/rename). Not synced: attachments, habits, focus history, countdowns, themes and app settings.",
    autoNote:
      "Automatic sync runs in the background while Fern is open. Local edits are sent after a short debounce.",
    branchNote: "Actual sync branch: {branch}",
    toastUpToDate: "GitHub Sync: already up to date",
    toastSynced: "GitHub Sync: pushed {up}, pulled {down}",
    toastBusy: "GitHub Sync is already running",
    errorTitle: "Last sync failed",
    err_invalid_repo: "Set Repository in owner/repo format in plugin settings.",
    err_invalid_branch: "Branch name is not valid for Git.",
    err_invalid_path: "Sync file path must be a relative path like .fern/sync.json.",
    err_missing_token: "Add a GitHub Personal Access Token in plugin settings.",
    err_not_configured: "Plugin is not configured yet.",
    err_auth: "GitHub rejected the token (401). Check the PAT and that it has not expired.",
    err_not_found: "Repository, branch or file not found (404). Check owner/repo and token access.",
    err_forbidden: "Not enough permissions (403). The fine-grained PAT needs Contents: Read and write for this repository.",
    err_rate_limit: "GitHub rate limit reached. Try again later.",
    err_empty_repo: "The repository is empty. Add an initial commit (for example a README) and retry.",
    err_branch_not_found: "The sync branch was not found and could not be created.",
    err_conflict_retry_exhausted: "The file on GitHub kept changing during sync. Press Sync Now again.",
    err_too_large: "Sync data is too large for a single sync file (3 MiB limit).",
    err_state_too_large: "Local sync state is too large for plugin storage.",
    err_remote_format: "The sync file in the repository is invalid or was not written by this plugin.",
    err_state_save_failed: "Could not save local sync state. Check free disk space.",
    err_checklist_read_failed: "Could not read checklists from Fern. Sync was stopped to protect checklist items.",
    err_public_repo: "The repository is public. GitHub Sync stores plain-text JSON, so make the repository private.",
    err_local_snapshot_empty: "Fern returned no local tasks while sync state still tracks them. Sync was stopped to protect data.",
    err_network: "Network request to GitHub failed or timed out.",
    err_http: "GitHub returned an error.",
    err_busy: "GitHub Sync is already running.",
    err_generic: "Sync failed.",
    rawDetail: "Details: {detail}",
  },
  ru: {
    title: "GitHub Sync",
    subtitle:
      "Двусторонняя синхронизация задач и проектов Fern через приватный репозиторий GitHub. Без собственного сервера.",
    statusReady: "Готово",
    statusNotConfigured: "Не настроено",
    statusSyncing: "Синхронизация…",
    statusError: "Ошибка синхронизации",
    phaseReading: "Читаю репозиторий…",
    phaseMerging: "Объединяю изменения…",
    phaseUploading: "Сохраняю в GitHub…",
    phaseApplying: "Применяю изменения из репозитория…",
    setupTitle: "Подключите приватный репозиторий GitHub",
    setupIntro:
      "Fern хранит задачи, проекты, чеклисты, теги и даты в одном JSON-файле в вашем собственном репозитории. Данные остаются в вашем аккаунте GitHub.",
    setupStep1:
      "1. Создайте приватный репозиторий на GitHub с начальным коммитом (например, добавьте README).",
    setupStep2:
      "2. Создайте fine-grained Personal Access Token для этого репозитория с правом Contents: Read and write.",
    setupStep3:
      "3. Откройте настройки плагина и укажите Repository (owner/repo), ветку, путь к файлу и токен.",
    setupStep4:
      "4. Вернитесь сюда и нажмите «Синхронизировать». Ветка и файл создадутся автоматически при первом запуске.",
    openSettings: "Открыть настройки плагина",
    createRepo: "Новый репозиторий GitHub",
    createToken: "Создать fine-grained PAT",
    issuePrefix: "Настройка: ",
    syncNow: "Синхронизировать",
    syncingButton: "Синхронизация",
    openRepository: "Открыть репозиторий",
    settings: "Настройки",
    repoLabel: "Репозиторий",
    branchLabel: "Ветка",
    defaultBranch: "ветка по умолчанию",
    pathLabel: "Файл синхронизации",
    tokenLabel: "Токен",
    tokenSet: "указан",
    tokenMissing: "не указан",
    autoSyncLabel: "Автосинхронизация",
    autoEvery: "каждые {min} мин + после правок",
    manualOnly: "только вручную",
    lastSyncLabel: "Последняя синхронизация",
    neverSynced: "ещё не было",
    pushedLabel: "Отправлено ↑",
    pulledLabel: "Получено ↓",
    conflictsLabel: "Конфликты",
    trackedLabel: "Записей в синхронизации",
    recordsValue: "{tasks} задач · {lists} проектов",
    lastSyncDetails:
      "Задачи ↑{tp} ↓{tl} · Проекты ↑{lp} ↓{ll} · Конфликты: {c}",
    scopeNote:
      "Синхронизируются: задачи и подзадачи, заметки, чеклисты, теги, даты, приоритеты, повторения, проекты (создание и переименование). Не синхронизируются: вложения, привычки, история фокуса, обратные отсчёты, темы и настройки приложения.",
    autoNote:
      "Автосинхронизация работает в фоне, пока Fern открыт. Локальные правки отправляются после короткой задержки.",
    branchNote: "Фактическая ветка синхронизации: {branch}",
    toastUpToDate: "GitHub Sync: уже актуально",
    toastSynced: "GitHub Sync: отправлено {up}, получено {down}",
    toastBusy: "Синхронизация GitHub уже идёт",
    errorTitle: "Последняя синхронизация не удалась",
    err_invalid_repo: "Укажите Repository в формате owner/repo в настройках плагина.",
    err_invalid_branch: "Недопустимое имя ветки Git.",
    err_invalid_path: "Путь к файлу синхронизации должен быть относительным, например .fern/sync.json.",
    err_missing_token: "Добавьте GitHub Personal Access Token в настройках плагина.",
    err_not_configured: "Плагин ещё не настроен.",
    err_auth: "GitHub отклонил токен (401). Проверьте PAT и срок его действия.",
    err_not_found: "Репозиторий, ветка или файл не найдены (404). Проверьте owner/repo и доступ токена.",
    err_forbidden: "Недостаточно прав (403). Fine-grained PAT должен иметь Contents: Read and write для этого репозитория.",
    err_rate_limit: "Достигнут лимит запросов GitHub. Повторите позже.",
    err_empty_repo: "Репозиторий пуст. Добавьте начальный коммит (например, README) и повторите.",
    err_branch_not_found: "Ветка синхронизации не найдена и не создалась.",
    err_conflict_retry_exhausted: "Файл на GitHub постоянно менялся во время синхронизации. Нажмите «Синхронизировать» ещё раз.",
    err_too_large: "Данных слишком много для одного файла синхронизации (лимит 3 МиБ).",
    err_state_too_large: "Локальное состояние синхронизации слишком велико для хранилища плагина.",
    err_remote_format: "Файл синхронизации в репозитории повреждён или создан не этим плагином.",
    err_state_save_failed: "Не удалось сохранить локальное состояние синхронизации. Проверьте свободное место.",
    err_checklist_read_failed: "Не удалось прочитать чеклисты из Fern. Синхронизация остановлена, чтобы не потерять пункты чеклистов.",
    err_public_repo: "Репозиторий публичный. GitHub Sync хранит JSON открытым текстом — сделайте репозиторий приватным.",
    err_local_snapshot_empty: "Fern вернул пустой список локальных задач, хотя в состоянии синхронизации они ещё есть. Синхронизация остановлена для защиты данных.",
    err_network: "Сетевой запрос к GitHub не удался или превысил таймаут.",
    err_http: "GitHub вернул ошибку.",
    err_busy: "Синхронизация GitHub уже выполняется.",
    err_generic: "Ошибка синхронизации.",
    rawDetail: "Подробности: {detail}",
  },
};

export function detectLocale(host) {
  let raw = "";
  try {
    raw = String(host?.system?.locale?.() || "").toLowerCase();
  } catch {
    raw = "";
  }
  return raw.startsWith("ru") ? "ru" : "en";
}

export function createTranslator(host) {
  const locale = detectLocale(host);
  const table = STRINGS[locale] || STRINGS.en;
  return {
    locale,
    t(key, vars = {}) {
      const template = table[key] ?? STRINGS.en[key] ?? key;
      if (!vars || typeof template !== "string") return template;
      return template.replace(/\{(\w+)\}/g, (match, name) =>
        Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
      );
    },
  };
}

export function formatSyncError(tr, error) {
  if (!error) return "";
  const code = error.code || "generic";
  const key = `err_${code}`;
  let base = tr.t(key);
  if (base === key) {
    base = tr.t("err_generic");
  }
  if (code === "rate_limit" && error.retryAfterSec > 0) {
    base += ` (${error.retryAfterSec}s)`;
  }
  return base;
}

export function formatSyncErrorDetail(error) {
  if (!error) return "";
  const msg = String(error.message || "").trim();
  if (!msg) return "";
  return msg.length > 240 ? `${msg.slice(0, 240)}…` : msg;
}
