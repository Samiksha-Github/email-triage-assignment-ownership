const API = "";

let currentMessage = null;
let labels = [];
let chatHistory = [];
let selectedModel = "openai";
let discussOpen = false;
let appSettings = {};
let currentView = "triage";
let currentSuggestion = null;
let undoStack = []; // last (max 2) reversible actions, newest last
let prefetch = null; // { data, suggestion: Promise } warmed-up next email, 1 ahead
let prefetchToken = 0; // bumped whenever the card changes; discards stale in-flight prefetches
let aiHealth = null; // { ollama, openai, claude } — which backends are configured/usable
let includeRead = false;
let queueLoadToken = 0;
let tourStep = 0;
let tourTarget = null;
let tourReturnFocus = null;

const TOUR_STORAGE_KEY = "email-triage-onboarding-v1";
const TOUR_STEPS = [
  {
    title: "You stay in charge",
    copy: "Email Triage removes the repetitive work without taking control away from you. It shows one message, prepares a recommendation, and waits for your decision.",
    selector: null,
  },
  {
    title: "AI suggests; you approve",
    copy: "The assistant recommends a concrete action or Gmail label and explains why. Press Enter to accept it, or choose any other action yourself.",
    selector: "#ai-suggestion",
  },
  {
    title: "File mail where you can find it",
    copy: "Choose a numbered label to file the message and clear it from the inbox. Hold Shift while choosing a label when the message should stay unread.",
    selector: ".label-workbench",
  },
  {
    title: "Every decision remains yours",
    copy: "Archive, mark read, snooze, skip, or open a discussion. Recent filing decisions can be undone, including the original read or unread state.",
    selector: ".actions",
  },
  {
    title: "Start from a useful draft",
    copy: "Discuss the email with your selected AI provider, refine the proposed reply, then save it to Gmail as a draft. The app never sends email for you.",
    selector: ".btn-discuss",
  },
  {
    title: "Make the workspace yours",
    copy: "Use All inbox to include read mail, choose an AI provider, and open Analytics or Settings from the header. Press ? for shortcuts or reopen this Guide at any time.",
    selector: "header",
  },
];

// ── Debug log ──────────────────────────────────────────────────────────────

const debugLines = [];
function debugLog(level, msg, detail = null) {
  const ts = new Date().toLocaleTimeString();
  const line = detail
    ? `[${ts}] ${level}: ${msg}\n${typeof detail === "string" ? detail : JSON.stringify(detail, null, 2)}`
    : `[${ts}] ${level}: ${msg}`;
  debugLines.push(line);
  if (debugLines.length > 200) debugLines.shift();
  const el = document.getElementById("debug-output");
  if (el) {
    el.textContent = debugLines.join("\n\n");
    el.scrollTop = el.scrollHeight;
  }
}

function toggleDebug() {
  const panel = document.getElementById("debug-panel");
  panel.style.display = panel.style.display === "none" ? "flex" : "none";
}

function clearDebug() {
  debugLines.length = 0;
  const el = document.getElementById("debug-output");
  if (el) el.textContent = "";
}

// ── Bootstrap ──────────────────────────────────────────────────────────────

async function init() {
  await loadSettings();
  renderDemoBanner();
  applyTheme(appSettings.theme || "dark");
  selectedModel = appSettings.default_model || "openai";
  highlightModel();
  await fetchAiHealth();
  updateModelAvailability();
  if (new URLSearchParams(location.search).get("debug") === "1") {
    const dbg = document.getElementById("nav-debug");
    if (dbg) dbg.style.display = "";
  }
  labels = await fetchLabels(); // must resolve before the first card so badges/labels render names, not raw IDs
  await Promise.all([loadNextCard(), loadStats(), loadSnoozedCount()]);
  updateNavHighlight();
  window.setTimeout(maybeStartTour, 250);
}

async function fetchLabels() {
  try {
    const r = await fetch(`${API}/labels`);
    if (!r.ok) return [];               // e.g. 503 while auth is expired
    const data = await r.json();
    return Array.isArray(data) ? data : []; // never let `labels` become a non-array
  } catch { return []; }
}

async function loadSettings() {
  try {
    const r = await fetch(`${API}/settings`);
    appSettings = await r.json();
  } catch {
    appSettings = { features: {}, theme: "dark", ai_persona: "default", default_model: "openai" };
  }
}

async function saveSettings(updates) {
  try {
    const r = await fetch(`${API}/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    });
    appSettings = await r.json();
  } catch (e) {
    toast(`Failed to save: ${e.message}`);
  }
}

function featureEnabled(name) {
  return appSettings?.features?.[name] !== false;
}

async function fetchAiHealth() {
  try {
    const r = await fetch(`${API}/health/ai`);
    aiHealth = await r.json();
  } catch { aiHealth = null; }
}

// Grey out model buttons whose backend isn't configured; switch off an
// unavailable selection so the user never picks a model that just errors.
function updateModelAvailability() {
  if (!aiHealth) return;
  document.querySelectorAll("[data-model]").forEach(b => {
    const ok = aiHealth[b.dataset.model] !== false;
    b.disabled = !ok;
    b.title = ok ? "" : "Not configured — add the API key / host to use this model";
  });
  if (aiHealth[selectedModel] === false) {
    const alt = ["openai", "ollama", "claude"].find(m => aiHealth[m]);
    if (alt) { selectedModel = alt; highlightModel(); }
  }
}

function updateQueueCount(n) {
  const el = document.getElementById("queue-count");
  if (!el) return;
  el.textContent = (n != null && n > 0) ? `${n} ${includeRead ? "in inbox" : "left"}` : "";
  el.title = includeRead ? "Inbox messages remaining (includes read)" : "Unread primary messages remaining";
}

function setIncludeRead(enabled) {
  includeRead = !!enabled;
  const control = document.getElementById("include-read-toggle");
  if (control) control.checked = includeRead;
  document.body.classList.toggle("include-read-mode", includeRead);
  prefetch = null;
  prefetchToken++;
  toast(includeRead ? "All inbox mode: newest messages first" : "Unread mode: primary inbox only");
  loadNextCard();
}

function toggleHelp() {
  const el = document.getElementById("help-overlay");
  el.style.display = el.style.display === "none" ? "flex" : "none";
}

function tourHasRun() {
  try { return localStorage.getItem(TOUR_STORAGE_KEY) === "done"; }
  catch { return false; }
}

function markTourComplete() {
  try { localStorage.setItem(TOUR_STORAGE_KEY, "done"); }
  catch {}
}

function isTourOpen() {
  return document.getElementById("onboarding-tour").style.display !== "none";
}

function maybeStartTour() {
  if (!tourHasRun()) startTour();
}

async function startTour() {
  tourReturnFocus = document.activeElement;
  if (currentView !== "triage") await loadNextCard();
  tourStep = 0;
  document.getElementById("onboarding-tour").style.display = "block";
  document.body.classList.add("tour-open");
  renderTourStep();
}

function clearTourTarget() {
  tourTarget = null;
}

function closeTour() {
  clearTourTarget();
  document.getElementById("onboarding-tour").style.display = "none";
  document.body.classList.remove("tour-open");
  markTourComplete();
  const focusTarget = tourReturnFocus?.isConnected ? tourReturnFocus : document.getElementById("guide-button");
  focusTarget?.focus();
  tourReturnFocus = null;
}

function nextTourStep() {
  if (tourStep >= TOUR_STEPS.length - 1) { closeTour(); return; }
  tourStep++;
  renderTourStep();
}

function previousTourStep() {
  if (tourStep === 0) return;
  tourStep--;
  renderTourStep();
}

function positionTourCard() {
  if (!isTourOpen()) return;
  const card = document.getElementById("tour-card");
  const highlight = document.getElementById("tour-highlight");
  card.classList.toggle("is-centered", !tourTarget);
  card.style.removeProperty("top");
  card.style.removeProperty("left");
  if (!tourTarget) {
    highlight.classList.add("is-full");
    ["top", "left", "width", "height"].forEach(prop => highlight.style.removeProperty(prop));
    return;
  }

  const rect = tourTarget.getBoundingClientRect();
  highlight.classList.remove("is-full");
  highlight.style.top = `${Math.max(6, rect.top - 5)}px`;
  highlight.style.left = `${Math.max(6, rect.left - 5)}px`;
  highlight.style.width = `${Math.min(window.innerWidth - 12, rect.width + 10)}px`;
  highlight.style.height = `${Math.min(window.innerHeight - 12, rect.height + 10)}px`;
  const cardRect = card.getBoundingClientRect();
  const gap = 14;
  const margin = 12;
  const left = Math.min(
    window.innerWidth - cardRect.width - margin,
    Math.max(margin, rect.left + (rect.width - cardRect.width) / 2),
  );
  const fitsBelow = rect.bottom + gap + cardRect.height < window.innerHeight - margin;
  const top = fitsBelow
    ? rect.bottom + gap
    : Math.max(margin, rect.top - cardRect.height - gap);
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

function renderTourStep() {
  clearTourTarget();
  const step = TOUR_STEPS[tourStep];
  document.getElementById("tour-title").textContent = step.title;
  document.getElementById("tour-copy").textContent = step.copy;
  document.getElementById("tour-count").textContent = `${tourStep + 1} / ${TOUR_STEPS.length}`;
  document.getElementById("tour-back").disabled = tourStep === 0;
  document.getElementById("tour-next").textContent = tourStep === TOUR_STEPS.length - 1 ? "Start triaging" : "Next";
  document.getElementById("tour-progress").innerHTML = TOUR_STEPS
    .map((_, index) => `<span class="${index === tourStep ? "active" : ""}"></span>`)
    .join("");

  tourTarget = step.selector ? document.querySelector(step.selector) : null;
  if (tourTarget) {
    tourTarget.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  positionTourCard();
  window.setTimeout(positionTourCard, 220);
  document.getElementById("tour-card").focus({ preventScroll: true });
}

// ── Snoozed emails ──────────────────────────────────────────────────────────

async function fetchSnoozed() {
  try {
    const r = await fetch(`${API}/snooze/list`);
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}

async function loadSnoozedCount() {
  const chip = document.getElementById("snoozed-chip");
  if (!chip) return;
  const list = await fetchSnoozed();
  if (list.length) {
    chip.textContent = `Snoozed (${list.length})`;
    chip.style.display = "";
  } else {
    chip.style.display = "none";
  }
}

function fmtWake(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

async function openSnoozedView() {
  const list = await fetchSnoozed();
  const el = document.getElementById("label-list");
  if (!list.length) {
    el.innerHTML = `<div class="muted" style="padding:8px 12px">Nothing snoozed.</div>`;
  } else {
    el.innerHTML = list
      .sort((a, b) => a.wake_at.localeCompare(b.wake_at))
      .map(s => `<div class="snoozed-row">
        <div class="snoozed-info">
          <div class="snoozed-subj">${escHtml(s.subject || "(no subject)")}</div>
          <div class="snoozed-when">wakes ${escHtml(fmtWake(s.wake_at))}</div>
        </div>
        <button class="small-btn" data-act="wake" data-id="${escAttr(s.message_id)}">Wake now</button>
      </div>`)
      .join("");
  }
  showModal("Snoozed emails");
}

async function doWakeNow(id) {
  try {
    await fetch(`${API}/snooze/${id}/wake`, { method: "POST" });
    toast("Woke up — back in the queue");
    loadStats();
    await loadSnoozedCount();
    openSnoozedView(); // refresh the open list
  } catch (e) {
    toast(`Failed: ${e.message}`);
  }
}

// ── Demo mode ───────────────────────────────────────────────────────────────

function renderDemoBanner() {
  const banner = document.getElementById("demo-banner");
  if (!banner) return;
  banner.style.display = appSettings.demo_mode ? "flex" : "none";
  document.body.classList.toggle("has-demo-banner", !!appSettings.demo_mode);
}

async function resetDemo() {
  try {
    await fetch(`${API}/demo/reset`, { method: "POST" });
    toast("Demo reset — sample inbox restored");
    await loadStats();
    if (currentView === "analytics") renderAnalytics();
    else loadNextCard();
  } catch (e) {
    toast(`Reset failed: ${e.message}`);
  }
}

// ── View navigation ───────────────────────────────────────────────────────

function showView(view) {
  currentView = view;
  updateNavHighlight();
  if (view === "triage") loadNextCard();
  else if (view === "analytics") renderAnalytics();
  else if (view === "settings") renderSettings();
}

function updateNavHighlight() {
  ["triage", "analytics", "settings"].forEach(v => {
    const btn = document.getElementById(`nav-${v}`);
    if (btn) btn.classList.toggle("active", v === currentView);
  });
}

// ── Card rendering ─────────────────────────────────────────────────────────

// Fresh fetch from the server (init, view switch, undo, "check again").
// Discards any prefetch so we never show a stale email here.
async function loadNextCard() {
  const loadToken = ++queueLoadToken;
  currentView = "triage";
  currentMessage = null;
  updateNavHighlight();
  setApp(`<div class="state-loading"><div class="spinner"></div></div>`);
  prefetch = null;
  prefetchToken++; // invalidate any in-flight prefetch from the previous card
  try {
    const data = await fetchMessage(null);
    if (loadToken !== queueLoadToken) return;
    renderMessageData(data);
  } catch (e) {
    if (loadToken !== queueLoadToken) return;
    if (e.authRequired) { renderReauth(); return; }
    setApp(`<div class="state-empty"><h2>Connection error</h2><p>${escHtml(e.message)}</p>
      <button class="btn btn-archive" onclick="loadNextCard()">Retry</button></div>`);
  }
}

// ── Gmail re-authentication ─────────────────────────────────────────────────

function renderReauth() {
  setApp(`
    <div class="state-empty">
      <h2>Gmail sign-in needed</h2>
      <p>Your Gmail authorization expired. Reconnect to keep triaging.</p>
      <button class="btn btn-archive" onclick="reconnectGmail()">Reconnect Gmail</button>
    </div>`);
}

async function reconnectGmail() {
  try {
    const r = await fetch(`${API}/auth/reconnect`, { method: "POST" });
    if (!r.ok) throw new Error(await errText(r));
    setApp(`
      <div class="state-empty">
        <h2>Finish signing in</h2>
        <p>A browser window opened — complete Google sign-in and this will continue automatically.</p>
        <div class="spinner"></div>
      </div>`);
    pollAuth();
  } catch (e) {
    toast(`Reconnect failed: ${e.message}`);
  }
}

async function pollAuth() {
  for (let i = 0; i < 120; i++) {           // up to ~3 min
    await new Promise(res => setTimeout(res, 1500));
    let s;
    try { s = await (await fetch(`${API}/auth/status`)).json(); } catch { continue; }
    if (s.authorized) {
      toast("Gmail reconnected");
      labels = await fetchLabels(); // init's fetch failed while auth was expired — refresh now
      loadNextCard();
      loadStats();
      return;
    }
    if (s.error && !s.in_progress) {
      setApp(`<div class="state-empty"><h2>Sign-in failed</h2><p>${escHtml(s.error)}</p>
        <button class="btn btn-archive" onclick="renderReauth()">Try again</button></div>`);
      return;
    }
  }
}

// Advance after an action: use the warmed-up next email if we have one,
// otherwise fall back to a normal fetch.
function advanceCard() {
  if (prefetch && prefetch.data) {
    const { data, suggestion } = prefetch;
    prefetch = null;
    renderMessageData(data, suggestion);
  } else {
    loadNextCard();
  }
}

async function fetchMessage(excludeId) {
  const params = new URLSearchParams();
  if (excludeId) params.set("exclude", excludeId);
  if (includeRead) params.set("include_read", "true");
  const query = params.toString();
  const url = `${API}/messages/next${query ? `?${query}` : ""}`;
  const r = await fetch(url);
  if (!r.ok) {
    // don't render a 500/503 as "inbox clear"
    let detail = "Request failed", authReq = false;
    try { const j = await r.json(); detail = j.detail || detail; authReq = !!j.auth_required; } catch {}
    const err = new Error(detail);
    err.authRequired = authReq;
    throw err;
  }
  return await r.json();
}

// Render a /messages/next payload. `suggestionPromise` is supplied when the
// email was prefetched; otherwise we kick off a fresh suggestion call.
function renderMessageData(data, suggestionPromise = null) {
  currentView = "triage";
  updateNavHighlight();
  discussOpen = false;
  chatHistory = [];
  currentSuggestion = null;
  updateQueueCount(data.remaining);

  if (data.done || !data.message) {
    currentMessage = null; // else keydown shortcuts keep acting on the last email
    renderEmpty();
    return;
  }
  currentMessage = data.message;
  renderCard(data.message, data.rule_match, data.sender_suggestion);
  if (data.message.body_html) {
    const frame = document.getElementById("email-frame");
    if (frame) frame.srcdoc = prepEmailHtml(data.message.body_html);
  }
  attachSuggestion(suggestionPromise || fetchSuggestionFor(data.message.id), data.message.id);
  prefetchNext(data.message.id);
}

// Warm up the next email + its suggestion, 1 ahead only.
async function prefetchNext(currentId) {
  const token = ++prefetchToken;
  prefetch = null;
  try {
    const data = await fetchMessage(currentId);
    if (token !== prefetchToken) return; // card moved on while we waited; drop this result
    // .catch keeps a discarded suggestion (model switch / undo) from logging an unhandled rejection.
    const suggestion = data.message
      ? fetchSuggestionFor(data.message.id).catch(() => null)
      : Promise.resolve(null);
    prefetch = { data, suggestion };
  } catch {
    if (token === prefetchToken) prefetch = null;
  }
}

function renderEmpty() {
  const copy = includeRead
    ? "No more inbox messages in this session."
    : "No more unread primary messages. Nice work.";
  setApp(`
    <div class="state-empty">
      <h2>Inbox clear</h2>
      <p>${copy}</p>
      <button class="btn btn-archive" onclick="loadNextCard()">Check again</button>
    </div>
  `);
}

function renderCard(msg, ruleMatch, senderSuggestion) {
  const isUnread = (msg.label_ids || []).includes("UNREAD");
  const labelBadges = (msg.label_ids || [])
    .filter(id => !["UNREAD","INBOX","CATEGORY_PERSONAL","CATEGORY_UPDATES","CATEGORY_PROMOTIONS","CATEGORY_FORUMS","CATEGORY_SOCIAL"].includes(id))
    .map(id => {
      const found = labels.find(l => l.id === id);
      return `<span class="label-badge">${found ? found.name : id}</span>`;
    }).join("");

  const bodyContent = msg.body_html
    // allow-popups lets links open; NO allow-scripts, so email JS stays inert.
    ? `<iframe class="card-body-frame" sandbox="allow-popups allow-popups-to-escape-sandbox" id="email-frame"></iframe>`
    : `<div class="card-body">${escHtml(msg.body || msg.snippet || "")}</div>`;

  // Build suggestion banners
  let banners = "";
  if (ruleMatch && featureEnabled("rules_engine")) {
    banners += `<div class="suggestion-banner rule-banner">
      <span>Rule suggests: <strong>${escHtml(ruleMatch.action)}</strong></span>
      <button class="banner-btn" data-act="rule-action" data-arg="${escAttr(ruleMatch.action)}">Apply</button>
      <button class="banner-btn secondary" data-act="dismiss">Dismiss</button>
    </div>`;
  }
  if (senderSuggestion && featureEnabled("sender_reputation")) {
    banners += `<div class="suggestion-banner rep-banner">
      <span>You usually <strong>${escHtml(senderSuggestion.action)}</strong> emails from this sender (${senderSuggestion.total} past)</span>
      <button class="banner-btn" data-act="rule-action" data-arg="${escAttr(senderSuggestion.action)}">Apply</button>
      <button class="banner-btn secondary" data-act="dismiss">Dismiss</button>
    </div>`;
  }

  setApp(`
    <div id="ai-suggestion" class="ai-suggestion loading">
      <span class="ai-spinner"></span> Thinking about this one…
    </div>
    ${banners}
    <div class="card">
      <div class="card-meta">
        <div class="card-subject">${escHtml(msg.subject)}</div>
        <div class="card-sender">${escHtml(msg.sender)}</div>
        <div class="card-date">${escHtml(msg.date)}</div>
        ${includeRead ? `<span class="read-state ${isUnread ? "unread" : "read"}">${isUnread ? "Unread" : "Read"}</span>` : ""}
        ${labelBadges ? `<div class="card-labels">${labelBadges}</div>` : ""}
      </div>
      ${bodyContent}
    </div>
    <section class="label-workbench" aria-label="File this email">
      <div class="label-workbench-head">
        <div><strong>File &amp; clear inbox</strong><span>Marks read by default. Hold <b>Shift</b> while choosing to keep unread.</span></div>
        <button class="label-more" onclick="openLabelModal()">All labels <span class="kbd">L</span></button>
      </div>
      <div id="quick-labels" class="quick-labels">${quickLabelsHtml()}</div>
    </section>
    <div class="actions">
      <button class="btn btn-archive" onclick="doArchive()">Archive only<span class="kbd">A</span></button>
      <button class="btn btn-read"    onclick="doMarkRead()">Mark Read<span class="kbd">R</span></button>
      <button class="btn btn-snooze"  onclick="openSnoozeMenu()">Snooze<span class="kbd">Z</span></button>
      <button class="btn btn-skip"    onclick="doSkip()">Skip<span class="kbd">S</span></button>
      <button class="btn btn-discuss" onclick="openDiscuss()">Discuss &amp; Draft<span class="kbd">D</span></button>
    </div>
    <div id="discuss-container"></div>
  `);
}

function applyRuleAction(action, keepUnread = false) {
  if (action === "archive") doArchive();
  else if (action === "mark-read") doMarkRead();
  else if (action === "skip") doSkip();
  else if (action.startsWith("label:")) doLabel(action.replace("label:", ""), "rule", keepUnread);
  else if (action.startsWith("snooze:")) doSnooze(parseInt(action.split(":")[1]) || 3);
  // Bare verb from sender-reputation (specific label/duration unknown) -> let user pick.
  else if (action === "label") openLabelModal();
  else if (action === "snooze") openSnoozeMenu();
  else if (action === "reply") openDiscuss();
}

// ── AI suggestion ──────────────────────────────────────────────────────────

const ACTION_LABELS = {
  "archive": "Archive", "mark-read": "Mark read", "skip": "Skip",
  "snooze": "Snooze", "label": "Label", "reply": "Reply",
};

// Fire the suggestion request and return the value (used live and for prefetch).
async function fetchSuggestionFor(msgId) {
  const r = await fetch(`${API}/messages/${msgId}/suggest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: selectedModel }),
  });
  const data = await r.json();
  return data.suggestion || null;
}

// Resolve a suggestion promise into the banner, ignoring it if the user moved on.
async function attachSuggestion(promise, msgId) {
  const el = document.getElementById("ai-suggestion");
  try {
    const suggestion = await promise;
    if (!currentMessage || currentMessage.id !== msgId) return;
    if (suggestion) {
      currentSuggestion = suggestion;
      renderSuggestion(suggestion);
    } else {
      showSuggestionHint("No AI suggestion for this one.");
    }
  } catch {
    showSuggestionHint("AI unavailable.");
  }
}

// Replace the "thinking…" banner with a subtle muted note (instead of vanishing),
// so the user knows why no suggestion appeared.
function showSuggestionHint(text) {
  const el = document.getElementById("ai-suggestion");
  if (!el) return;
  el.className = "ai-suggestion hint";
  el.innerHTML = `<span class="ai-hint">${escHtml(text)}</span>`;
}

function renderSuggestion(s) {
  const el = document.getElementById("ai-suggestion");
  if (!el) return;
  const label = s.action === "label" && s.label_name
    ? `File in ${s.label_name}`
    : (ACTION_LABELS[s.action] || s.action);
  el.className = "ai-suggestion";
  el.innerHTML = `
    <div class="ai-text">
      <span class="ai-badge">AI</span>
      Suggested: <strong>${escHtml(label)}</strong>
      ${s.reason ? `<span class="ai-reason">— ${escHtml(s.reason)}</span>` : ""}
    </div>
    <button class="ai-apply" onclick="applySuggestion(event.shiftKey)">Apply <span class="kbd">Enter</span></button>
  `;
  if (s.action === "label") renderQuickLabels(s.label_id);
}

function applySuggestion(keepUnread = false) {
  if (!currentSuggestion) return;
  if (currentSuggestion.action === "label" && currentSuggestion.label_id) {
    doLabel(currentSuggestion.label_id, "ai", keepUnread);
  } else {
    applyRuleAction(currentSuggestion.action, keepUnread);
  }
}

// ── Model selector ─────────────────────────────────────────────────────────

function highlightModel() {
  document.querySelectorAll("[data-model]").forEach(b =>
    b.classList.toggle("active", b.dataset.model === selectedModel));
}

// ── Undo ───────────────────────────────────────────────────────────────────

function pushUndo(id, action, msg) {
  undoStack.push({ id, action, msg }); // keep the email so undo can show it again
  if (undoStack.length > 2) undoStack.shift(); // keep only the last two
  renderUndoBar();
}

function renderUndoBar() {
  const bar = document.getElementById("undo-bar");
  if (!bar) return;
  if (!undoStack.length) { bar.style.display = "none"; bar.innerHTML = ""; return; }
  bar.style.display = "flex";
  // Newest first; the first button is the most recent action.
  const ordered = undoStack.slice().reverse();
  bar.innerHTML = `<span class="undo-label">Undo &amp; go back:</span>` + ordered.map((u, i) => {
    const verb = u.action.split(":")[0];
    const label = ACTION_LABELS[verb] || verb;
    const subj = (u.msg?.subject || "(no subject)").slice(0, 34);
    const rank = i === 0 ? "Most recent" : "One before";
    return `<button class="undo-btn" data-act="undo" data-id="${escAttr(u.id)}" data-arg="${escAttr(u.action)}" title="Undo ${escHtml(label)} of &quot;${escAttr(u.msg?.subject || "")}&quot;">
      <span class="undo-rank">↶ ${escHtml(rank)} · ${escHtml(label)}</span>
      <span class="undo-subj">${escHtml(subj)}</span>
    </button>`;
  }).join("");
}

async function doUndo(id, action) {
  const entry = undoStack.find(u => u.id === id && u.action === action);
  try {
    const r = await fetch(`${API}/messages/${id}/undo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        was_unread: entry?.msg?.label_ids?.includes("UNREAD") ?? true,
      }),
    });
    if (!r.ok) throw new Error(await errText(r));
    undoStack = undoStack.filter(u => !(u.id === id && u.action === action));
    renderUndoBar();
    loadStats();
    prefetch = null; // undo re-queues an email; re-evaluate what's next
    if (action.startsWith("snooze:")) loadSnoozedCount();
    toast("Undone — showing it again");
    // Go back: re-render the undone email so the user can re-decide.
    if (entry?.msg) {
      renderMessageData({ done: false, message: entry.msg, rule_match: null, sender_suggestion: null });
    }
  } catch (e) {
    toast(`Undo failed: ${e.message}`);
  }
}

// ── Keyboard shortcuts ────────────────────────────────────────────────────

document.addEventListener("keydown", (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (isTourOpen()) {
    if (e.key === "Escape") { e.preventDefault(); closeTour(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); nextTourStep(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); previousTourStep(); }
    return;
  }

  // Help overlay is available from any view.
  if (e.key === "?") { e.preventDefault(); toggleHelp(); return; }

  const modalOpen = document.getElementById("label-modal").style.display !== "none";
  const helpOpen = document.getElementById("help-overlay").style.display !== "none";
  if (e.key === "Escape") {
    if (helpOpen) toggleHelp();
    else if (modalOpen) closeModal();
    else if (discussOpen) closeDiscuss();
    return;
  }
  // While a modal/overlay is open, don't fire triage shortcuts (label/snooze
  // items handle their own Enter via event delegation).
  if (modalOpen || helpOpen) return;
  if (currentView !== "triage" || !currentMessage) return;

  // KeyboardEvent.key becomes punctuation for shifted number-row keys (for
  // example Shift+1 is "!"). Use code so 1–9 and Shift+1–9 share one path.
  const digit = e.code.match(/^(?:Digit|Numpad)([1-9])$/)?.[1];
  if (digit) {
    const quick = document.querySelector(`#quick-labels .quick-label[data-shortcut="${digit}"]`);
    if (quick) {
      e.preventDefault();
      doLabel(quick.dataset.arg, "quick", e.shiftKey);
    }
    return;
  }

  switch (e.key.toLowerCase()) {
    // Enter (not Space) applies the AI suggestion — Space is left for scrolling
    // long emails, so it can't accidentally archive.
    case "enter": e.preventDefault(); applySuggestion(e.shiftKey); break;
    case "a": e.preventDefault(); doArchive(); break;
    case "r": e.preventDefault(); doMarkRead(); break;
    case "l": e.preventDefault(); openLabelModal(); break;
    case "z": e.preventDefault(); openSnoozeMenu(); break;
    case "s": e.preventDefault(); doSkip(); break;
    case "d": e.preventDefault(); openDiscuss(); break;
    case "u": e.preventDefault(); undoNewest(); break;
  }
});

// ── Actions ────────────────────────────────────────────────────────────────

async function doArchive() {
  const id = currentMessage.id;
  await action(`/messages/${id}/archive`, {});
  pushUndo(id, "archive", currentMessage);
  toast("Archived");
  advanceCard();
}

async function doMarkRead() {
  const id = currentMessage.id;
  await action(`/messages/${id}/mark-read`, {});
  pushUndo(id, "mark-read", currentMessage);
  toast("Marked read");
  advanceCard();
}

async function doSkip() {
  const id = currentMessage.id;
  await action(`/messages/${id}/skip`, {});
  pushUndo(id, "skip", currentMessage);
  toast("Skipped");
  advanceCard();
}

async function doLabel(labelId, source = "manual", keepUnread = false) {
  closeModal();
  const id = currentMessage.id;
  const result = await action(`/messages/${id}/label`, {
    label_id: labelId,
    archive: true,
    mark_read: !keepUnread,
    source,
  });
  pushUndo(id, `label:${labelId}`, currentMessage);
  toast(`Filed in ${result.label?.name || "label"}, archived, and ${result.marked_read ? "marked read" : "kept unread"}`);
  advanceCard();
}

async function action(path, body) {
  disableButtons(true);
  try {
    const r = await fetch(`${API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(await errText(r));
    const result = await r.json();
    loadStats();
    return result;
  } finally {
    disableButtons(false);
  }
}

// ── Label modal ────────────────────────────────────────────────────────────

let _modalReturnFocus = null;

// Open the shared picker modal: set its title, move focus in, remember where
// focus came from so we can restore it on close (accessibility).
function showModal(title) {
  document.getElementById("modal-title").textContent = title;
  const modal = document.getElementById("label-modal");
  modal.style.display = "flex";
  _modalReturnFocus = document.activeElement;
  const first = modal.querySelector("[tabindex], button");
  if (first) first.focus();
}

function closeModal() {
  document.getElementById("label-modal").style.display = "none";
  if (_modalReturnFocus && _modalReturnFocus.focus) _modalReturnFocus.focus();
  _modalReturnFocus = null;
}

function userLabels() {
  return labels.filter(l => !["INBOX", "SENT", "TRASH", "SPAM"].includes(l.id));
}

function labelLeaf(name) {
  const parts = String(name).split("/");
  return parts[parts.length - 1];
}

function labelShortcut(label) {
  if (label.name.includes("/")) return null;
  const match = label.name.match(/^\s*([1-9])\s*-\s*/);
  return match ? Number(match[1]) : null;
}

function quickLabelName(label) {
  return labelLeaf(label.name).replace(/^\s*[1-9]\s*-\s*/, "");
}

function preferredQuickLabels(suggestedId = null) {
  return userLabels()
    .filter(label => labelShortcut(label) !== null)
    .sort((a, b) => labelShortcut(a) - labelShortcut(b));
}

function quickLabelsHtml(suggestedId = null) {
  return preferredQuickLabels(suggestedId).map(label => {
    const shortcut = labelShortcut(label);
    return `
    <button class="quick-label ${label.id === suggestedId ? "suggested" : ""}"
      data-act="quick-label" data-arg="${escAttr(label.id)}" data-shortcut="${shortcut}" title="${escAttr((label.description || label.name) + " — hold Shift to keep unread")}">
      <span class="label-mark"></span>${escHtml(quickLabelName(label))}${label.id === suggestedId ? '<span class="quick-ai">AI</span>' : ""}<span class="kbd">${shortcut}</span>
    </button>`;
  }).join("");
}

function renderQuickLabels(suggestedId = null) {
  const el = document.getElementById("quick-labels");
  if (el) el.innerHTML = quickLabelsHtml(suggestedId);
}

function renderLabelPicker(query = "") {
  const list = document.getElementById("label-results") || document.getElementById("label-list");
  const needle = query.trim().toLowerCase();
  const matches = userLabels().filter(l => `${l.name} ${l.description || ""}`.toLowerCase().includes(needle));
  list.innerHTML = matches.map(l => {
    const depth = (l.name.match(/\//g) || []).length;
    return `<div class="label-item" style="--label-depth:${depth}" role="option" tabindex="0" data-act="label" data-arg="${escAttr(l.id)}" title="Hold Shift while choosing to keep unread">
      <span class="label-item-name">${escHtml(labelLeaf(l.name))}</span>
      ${l.description ? `<span class="label-item-desc">${escHtml(l.description)}</span>` : ""}
    </div>`;
  }).join("") || '<div class="label-empty">No matching labels</div>';
}

function filterLabelPicker(value) {
  renderLabelPicker(value);
}

function openLabelModal() {
  const list = document.getElementById("label-list");
  list.innerHTML = `<input class="label-search" type="search" placeholder="Search labels" aria-label="Search labels" oninput="filterLabelPicker(this.value)"><div id="label-results"></div>`;
  renderLabelPicker();
  showModal("File under label · Shift keeps unread");
  const search = document.querySelector(".label-search");
  if (search) search.focus();
}

// ── Snooze menu ───────────────────────────────────────────────────────────

function openSnoozeMenu() {
  const options = [
    { label: "1 hour", hours: 1 },
    { label: "3 hours", hours: 3 },
    { label: "Tomorrow", hours: 24 },
    { label: "Next week", hours: 168 },
  ];
  const list = document.getElementById("label-list");
  list.innerHTML = options
    .map(o => `<div class="label-item" role="option" tabindex="0" data-act="snooze" data-arg="${o.hours}">${escHtml(o.label)}</div>`)
    .join("");
  showModal("Snooze until");
}

async function doSnooze(hours) {
  closeModal();
  const id = currentMessage.id;
  await action(`/messages/${id}/snooze`, { hours });
  pushUndo(id, `snooze:${hours}`, currentMessage);
  toast(`Snoozed for ${hours >= 24 ? Math.round(hours / 24) + "d" : hours + "h"}`);
  loadSnoozedCount();
  advanceCard();
}

// ── Discuss panel ──────────────────────────────────────────────────────────

async function openDiscuss() {
  discussOpen = true;
  renderDiscussPanel();
  if (featureEnabled("smart_replies")) {
    try {
      const r = await fetch(`${API}/messages/${currentMessage.id}/smart-replies`);
      const data = await r.json();
      if (data.replies?.length) renderSmartReplies(data.replies);
    } catch {}
  }
  setTimeout(() => {
    const input = document.getElementById("chat-input");
    if (input) input.focus();
  }, 50);
}

function renderSmartReplies(replies) {
  const container = document.getElementById("smart-replies");
  if (!container) return;
  container.innerHTML = replies
    .map(r => `<button class="smart-reply-chip" onclick="useSmartReply(this)">${escHtml(r)}</button>`)
    .join("");
}

function useSmartReply(btn) {
  const draftEl = document.getElementById("draft-text");
  if (draftEl) draftEl.value = btn.textContent;
  const container = document.getElementById("smart-replies");
  if (container) container.innerHTML = "";
}

function renderDiscussPanel() {
  const container = document.getElementById("discuss-container");
  if (!container) return;
  const activePersona = (appSettings.persona_list || []).find(p => p.id === (appSettings.ai_persona || "default"));
  const personaName = activePersona ? activePersona.name : "Default";
  container.innerHTML = `
    <div class="discuss-panel">
      <div class="discuss-header">
        <h3>Discuss &amp; Draft <span class="active-persona" title="Active AI persona — change in Settings">${escHtml(personaName)}</span></h3>
        <div class="model-toggle">
          <button data-model="ollama" class="${selectedModel === "ollama" ? "active" : ""}" onclick="setModel('ollama')">Ollama</button>
          <button data-model="openai" class="${selectedModel === "openai" ? "active" : ""}" onclick="setModel('openai')">OpenAI</button>
          <button data-model="claude" class="${selectedModel === "claude" ? "active" : ""}" onclick="setModel('claude')">Claude</button>
        </div>
      </div>
      <div class="chat-messages" id="chat-messages"></div>
      <div class="chat-input-area">
        <textarea id="chat-input" placeholder="Ask about this email or say 'draft a reply'..." onkeydown="chatKeydown(event)"></textarea>
        <button class="btn-send" id="btn-send-chat" onclick="sendChat()">Send</button>
      </div>
      <div class="draft-area">
        <label for="draft-text">Draft reply (editable before saving)</label>
        <div id="smart-replies" class="smart-replies"></div>
        <textarea id="draft-text" placeholder="AI-suggested reply will appear here, or write your own..."></textarea>
        <div class="draft-actions">
          <button class="btn-save-draft" onclick="saveDraft()">Save as Gmail Draft</button>
          <button class="btn-close-discuss" onclick="closeDiscuss()">Close</button>
        </div>
      </div>
    </div>
  `;
  updateModelAvailability(); // the toggle buttons were just re-created
  renderChatMessages();
}

function setModel(model) {
  selectedModel = model;
  highlightModel();
  prefetch = null; // warmed suggestion used the old model; re-fetch on next advance
  saveSettings({ default_model: model }); // persist; it's the primary selector now
}

function closeDiscuss() {
  discussOpen = false;
  const c = document.getElementById("discuss-container");
  if (c) c.innerHTML = "";
}

async function sendChat() {
  const input = document.getElementById("chat-input");
  const sendBtn = document.getElementById("btn-send-chat");
  const msg = input.value.trim();
  if (!msg) return;
  input.value = "";
  input.disabled = true;
  if (sendBtn) sendBtn.disabled = true;

  chatHistory.push({ role: "user", content: msg });
  renderChatMessages();

  try {
    const payload = {
      message: msg,
      model: selectedModel,
      history: chatHistory.slice(0, -1),
      email_subject: currentMessage.subject,
      email_sender: currentMessage.sender,
      email_body: currentMessage.body || currentMessage.snippet || "",
    };
    debugLog("REQ", `POST /discuss (${selectedModel})`, payload);
    const r = await fetch(`${API}/messages/${currentMessage.id}/discuss`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const text = await r.text();
    if (!r.ok) {
      debugLog("ERR", `HTTP ${r.status}`, text);
      let msg = text;
      try { msg = JSON.parse(text).detail || msg; } catch {}
      throw new Error(msg);
    }
    const data = JSON.parse(text);
    debugLog("RES", "discuss OK", { reply: data.reply?.slice(0, 200) });
    chatHistory = data.history;

    const draftMatch = data.reply.match(/\[DRAFT\]([\s\S]*?)\[\/DRAFT\]/);
    if (draftMatch) {
      const draftEl = document.getElementById("draft-text");
      if (draftEl) draftEl.value = draftMatch[1].trim();
      const last = chatHistory[chatHistory.length - 1];
      if (last?.role === "assistant") {
        last.content = data.reply.replace(/\[DRAFT\][\s\S]*?\[\/DRAFT\]/, "Draft updated in the box below.").trim();
      }
    }
    renderChatMessages();
  } catch (e) {
    chatHistory.pop();
    toast(`Error: ${e.message}`);
    renderChatMessages();
  } finally {
    input.disabled = false;
    if (sendBtn) sendBtn.disabled = false;
    input.focus();
  }
}

function chatKeydown(e) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendChat();
  }
}

function renderChatMessages() {
  const el = document.getElementById("chat-messages");
  if (!el) return;
  el.innerHTML = chatHistory
    .map(m => `<div class="chat-msg ${m.role}">${escHtml(m.content)}</div>`)
    .join("");
  el.scrollTop = el.scrollHeight;
}

async function saveDraft() {
  const body = document.getElementById("draft-text").value.trim();
  if (!body) { toast("Draft is empty"); return; }
  const subject = /^re:/i.test(currentMessage.subject.trim())
    ? currentMessage.subject
    : `Re: ${currentMessage.subject}`;
  // Prefer Reply-To (common on newsletters/support) over the From address.
  const replySrc = currentMessage.reply_to || currentMessage.sender;
  const toMatch = replySrc.match(/<(.+?)>/);
  const to = toMatch ? toMatch[1] : replySrc;
  try {
    const r = await fetch(`${API}/messages/${currentMessage.id}/draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body, to, subject,
        thread_id: currentMessage.thread_id,
        in_reply_to: currentMessage.message_id_header || "",
      }),
    });
    if (!r.ok) throw new Error(await errText(r));
    toast("Draft saved to Gmail");
    loadStats();
  } catch (e) {
    toast(`Failed: ${e.message}`);
  }
}

// ── Analytics view ────────────────────────────────────────────────────────

async function renderAnalytics() {
  setApp(`<div class="state-loading"><div class="spinner"></div></div>`);
  try {
    const r = await fetch(`${API}/analytics`);
    const data = await r.json();
    if (!data.enabled) {
      setApp(`<div class="state-empty"><h2>Analytics disabled</h2><p>Enable in Settings to see your triage stats.</p></div>`);
      return;
    }
    const streak = data.streak || {};
    const actions = data.actions || {};
    const totalActions = Object.values(actions).reduce((a, b) => a + b, 0);

    // Build action breakdown
    const actionItems = Object.entries(actions)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => {
        const pct = totalActions > 0 ? Math.round(count / totalActions * 100) : 0;
        return `<div class="stat-bar-row">
          <span class="stat-bar-label">${escHtml(name)}</span>
          <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${pct}%"></div></div>
          <span class="stat-bar-value">${count} (${pct}%)</span>
        </div>`;
      }).join("");

    // Build daily volume sparkline (simple ASCII-style bars)
    const volumes = data.daily_volumes || [];
    const maxVol = Math.max(...volumes.map(v => v.count), 1);
    const sparkBars = volumes.map(v => {
      const h = Math.round(v.count / maxVol * 40);
      const title = `${v.date}: ${v.count}`;
      return `<div class="spark-bar" style="height:${Math.max(h, 1)}px" title="${title}"></div>`;
    }).join("");

    // Hourly distribution ("when you triage")
    const hourly = data.hourly_distribution || [];
    const maxHour = Math.max(...hourly, 1);
    const hourBars = hourly.map((c, h) => {
      const pct = Math.round(c / maxHour * 100);
      return `<div class="hour-col" title="${h}:00 — ${c}">
        <div class="hour-bar" style="height:${Math.max(pct, 2)}%"></div>
        ${h % 6 === 0 ? `<span class="hour-tick">${h}</span>` : ""}
      </div>`;
    }).join("");

    // Top senders
    const senderRows = (data.top_senders || []).slice(0, 8).map(s =>
      `<div class="sender-row"><span class="sender-name">${escHtml(s.name)}</span><span class="sender-count">${s.count}</span></div>`
    ).join("");

    // Streak section
    let streakHtml = "";
    if (featureEnabled("streaks") && streak.current_streak !== undefined) {
      streakHtml = `
        <div class="analytics-card">
          <h3>Streak</h3>
          <div class="streak-display">
            <div class="streak-number">${streak.current_streak}</div>
            <div class="streak-label">day${streak.current_streak !== 1 ? "s" : ""} current</div>
          </div>
          <div class="streak-meta">Best: ${streak.best_streak} days &middot; ${streak.total_active_days} total active days</div>
        </div>`;
    }

    setApp(`
      <div class="analytics-grid">
        <div class="analytics-card">
          <h3>Overview</h3>
          <div class="stat-row"><span>Total triaged</span><strong>${data.total}</strong></div>
          <div class="stat-row"><span>Durable actions logged</span><strong>${data.audit?.total_actions ?? data.total}</strong></div>
          <div class="stat-row"><span>Avg per active day</span><strong>${data.avg_per_day}</strong></div>
          <div class="analytics-path">Stored locally in data/action_log.jsonl</div>
        </div>
        ${streakHtml}
        <div class="analytics-card full-width">
          <h3>Last 30 days</h3>
          <div class="sparkline">${sparkBars}</div>
        </div>
        <div class="analytics-card full-width">
          <h3>When you triage</h3>
          <div class="hour-chart">${hourBars}</div>
        </div>
        <div class="analytics-card">
          <h3>Actions</h3>
          ${actionItems || '<div class="muted">No data yet</div>'}
        </div>
        <div class="analytics-card">
          <h3>Top senders</h3>
          ${senderRows || '<div class="muted">No data yet</div>'}
        </div>
      </div>
    `);
  } catch (e) {
    setApp(`<div class="state-empty"><h2>Error</h2><p>${escHtml(e.message)}</p></div>`);
  }
}

// ── Settings view ─────────────────────────────────────────────────────────

async function renderSettings() {
  await loadSettings();
  const features = appSettings.features || {};
  const personaList = appSettings.persona_list || [];
  const currentPersona = appSettings.ai_persona || "default";
  const currentTheme = appSettings.theme || "dark";
  const defaultModel = appSettings.default_model || "openai";

  // Load rules
  let rules = [];
  try {
    const r = await fetch(`${API}/rules`);
    rules = await r.json();
  } catch {}

  const featureToggles = [
    { key: "analytics", label: "Triage analytics", desc: "Dashboard with stats, charts, and trends" },
    { key: "sender_reputation", label: "Sender reputation", desc: "Auto-suggest actions based on past behavior" },
    { key: "rules_engine", label: "Email rules", desc: "Auto-triage emails matching your rules" },
    { key: "streaks", label: "Triage streaks", desc: "Track daily activity streaks" },
    { key: "smart_replies", label: "Smart replies", desc: "Quick reply suggestions when discussing" },
  ];

  const togglesHtml = featureToggles.map(f => `
    <label class="toggle-row">
      <div>
        <div class="toggle-label">${f.label}</div>
        <div class="toggle-desc">${f.desc}</div>
      </div>
      <input type="checkbox" ${features[f.key] !== false ? "checked" : ""}
        onchange="toggleFeature('${f.key}', this.checked)" />
    </label>
  `).join("");

  const personaOptions = personaList.map(p =>
    `<option value="${escAttr(p.id)}" ${p.id === currentPersona ? "selected" : ""}>${escHtml(p.name)} — ${escHtml(p.description)}</option>`
  ).join("");

  const customPersonas = personaList.filter(p => !p.builtin);
  const customPersonasHtml = customPersonas.length
    ? customPersonas.map(p => `
      <div class="rule-row">
        <div class="rule-desc"><strong>${escHtml(p.name)}</strong>${p.description ? ` — ${escHtml(p.description)}` : ""}</div>
        <div class="rule-actions">
          <button class="small-btn" onclick="showEditPersona('${escAttr(p.id)}')">Edit</button>
          <button class="small-btn danger" onclick="deletePersona('${escAttr(p.id)}')">Delete</button>
        </div>
      </div>`).join("")
    : "";

  const rulesHtml = rules.length > 0
    ? rules.map(r => `
      <div class="rule-row">
        <div class="rule-desc">
          If <strong>${escHtml(r.field)}</strong> ${escHtml(r.match)} <code>${escHtml(r.value)}</code> → <strong>${escHtml(r.action)}</strong>
        </div>
        <div class="rule-actions">
          <button class="small-btn" onclick="toggleRule(${r.id}, ${!r.enabled})">${r.enabled ? "Disable" : "Enable"}</button>
          <button class="small-btn danger" onclick="deleteRule(${r.id})">Delete</button>
        </div>
      </div>`).join("")
    : '<div class="muted">No rules yet</div>';

  setApp(`
    <div class="settings-page">
      <section class="settings-section">
        <h2>Appearance</h2>
        <label class="toggle-row">
          <div>
            <div class="toggle-label">Theme</div>
            <div class="toggle-desc">Switch between dark and light mode</div>
          </div>
          <select onchange="changeTheme(this.value)">
            <option value="dark" ${currentTheme === "dark" ? "selected" : ""}>Dark</option>
            <option value="light" ${currentTheme === "light" ? "selected" : ""}>Light</option>
          </select>
        </label>
      </section>

      <section class="settings-section">
        <h2>AI</h2>
        <label class="toggle-row">
          <div>
            <div class="toggle-label">Default model</div>
            <div class="toggle-desc">Which AI backend to use by default</div>
          </div>
          <select onchange="changeDefaultModel(this.value)">
            <option value="ollama" ${defaultModel === "ollama" ? "selected" : ""}>Ollama (local)</option>
            <option value="openai" ${defaultModel === "openai" ? "selected" : ""}>OpenAI</option>
            <option value="claude" ${defaultModel === "claude" ? "selected" : ""}>Claude</option>
          </select>
        </label>
        <label class="toggle-row">
          <div>
            <div class="toggle-label">AI persona</div>
            <div class="toggle-desc">Choose the assistant's personality</div>
          </div>
          <select onchange="changePersona(this.value)">
            ${personaOptions}
          </select>
        </label>
        ${customPersonasHtml ? `<div class="persona-list">${customPersonasHtml}</div>` : ""}
        <div class="subsection-actions">
          <button class="small-btn" onclick="showCreatePersona()">Create custom persona</button>
        </div>
        <div id="persona-form-area"></div>
      </section>

      <section class="settings-section">
        <h2>Features</h2>
        ${togglesHtml}
      </section>

      <section class="settings-section" id="rules-section">
        <h2>Email rules</h2>
        ${rulesHtml}
        <div class="subsection-actions" style="margin-top:12px">
          <button class="small-btn" onclick="showAddRule()">Add rule</button>
        </div>
        <div id="rule-form-area"></div>
      </section>
    </div>
  `);
}

async function toggleFeature(key, enabled) {
  const features = { ...(appSettings.features || {}), [key]: enabled };
  await saveSettings({ features });
  toast(`${enabled ? "Enabled" : "Disabled"} ${key.replace(/_/g, " ")}`);
}

async function changeTheme(theme) {
  await saveSettings({ theme });
  applyTheme(theme);
  toast(`Theme: ${theme}`);
}

async function changeDefaultModel(model) {
  await saveSettings({ default_model: model });
  selectedModel = model;
  highlightModel();
  toast(`Default model: ${model}`);
}

async function changePersona(personaId) {
  await saveSettings({ ai_persona: personaId });
  toast("Persona updated");
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
}

// ── Persona form ──────────────────────────────────────────────────────────

let _editingPersonaId = null;

function renderPersonaForm(persona = null) {
  _editingPersonaId = persona ? persona.id : null;
  const area = document.getElementById("persona-form-area");
  if (!area) return;
  area.innerHTML = `
    <div class="inline-form">
      <input type="text" id="persona-name" placeholder="Persona name" value="${escAttr(persona?.name || "")}" />
      <input type="text" id="persona-desc" placeholder="Short description" value="${escAttr(persona?.description || "")}" />
      <textarea id="persona-prompt" placeholder="System prompt..." rows="4">${escHtml(persona?.system_prompt || "")}</textarea>
      <div class="form-actions">
        <button class="small-btn" onclick="submitPersona()">${persona ? "Save" : "Create"}</button>
        <button class="small-btn secondary" onclick="this.closest('.inline-form').remove()">Cancel</button>
      </div>
    </div>`;
  document.getElementById("persona-name").focus();
}

function showCreatePersona() {
  renderPersonaForm(null);
}

async function showEditPersona(id) {
  try {
    const p = await (await fetch(`${API}/personas/${encodeURIComponent(id)}`)).json();
    renderPersonaForm(p);
  } catch (e) {
    toast(`Failed to load persona: ${e.message}`);
  }
}

async function submitPersona() {
  const name = document.getElementById("persona-name").value.trim();
  const desc = document.getElementById("persona-desc").value.trim();
  const prompt = document.getElementById("persona-prompt").value.trim();
  if (!name || !prompt) { toast("Name and prompt required"); return; }
  const editing = _editingPersonaId;
  try {
    const r = await fetch(
      editing ? `${API}/personas/${encodeURIComponent(editing)}` : `${API}/personas`,
      {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description: desc, system_prompt: prompt }),
      });
    if (!r.ok) throw new Error(await errText(r));
    toast(editing ? "Persona saved" : "Persona created");
    renderSettings();
  } catch (e) {
    toast(`Failed: ${e.message}`);
  }
}

async function deletePersona(id) {
  try {
    const r = await fetch(`${API}/personas/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!r.ok) throw new Error(await errText(r));
    toast("Persona deleted");
    renderSettings();
  } catch (e) {
    toast(`Failed: ${e.message}`);
  }
}

// ── Rule forms ────────────────────────────────────────────────────────────

function showAddRule() {
  const area = document.getElementById("rule-form-area");
  if (!area) return;
  // Build label options for the action select
  const labelOpts = labels
    .filter(l => !["INBOX","SENT","TRASH","SPAM"].includes(l.id))
    .map(l => `<option value="label:${escAttr(l.id)}">Label: ${escHtml(l.name)}</option>`)
    .join("");

  area.innerHTML = `
    <div class="inline-form">
      <div class="form-row">
        <label>If</label>
        <select id="rule-field">
          <option value="sender">Sender</option>
          <option value="subject">Subject</option>
          <option value="body">Body</option>
        </select>
        <select id="rule-match">
          <option value="contains">contains</option>
          <option value="equals">equals</option>
          <option value="domain">domain is</option>
        </select>
        <input type="text" id="rule-value" placeholder="value..." />
      </div>
      <div class="form-row">
        <label>Then</label>
        <select id="rule-action">
          <option value="archive">Archive</option>
          <option value="mark-read">Mark read</option>
          <option value="skip">Skip</option>
          ${labelOpts}
        </select>
      </div>
      <div class="form-actions">
        <button class="small-btn" onclick="submitRule()">Add rule</button>
        <button class="small-btn secondary" onclick="this.closest('.inline-form').remove()">Cancel</button>
      </div>
    </div>`;
}

async function submitRule() {
  const field = document.getElementById("rule-field").value;
  const match = document.getElementById("rule-match").value;
  const value = document.getElementById("rule-value").value.trim();
  const ruleAction = document.getElementById("rule-action").value;
  if (!value) { toast("Value is required"); return; }
  try {
    await fetch(`${API}/rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field, match, value, action: ruleAction, enabled: true }),
    });
    toast("Rule added");
    renderSettings();
  } catch (e) {
    toast(`Failed: ${e.message}`);
  }
}

async function toggleRule(ruleId, enabled) {
  try {
    // We need to get the full rule first, then update
    const rules = await (await fetch(`${API}/rules`)).json();
    const rule = rules.find(r => r.id === ruleId);
    if (!rule) return;
    await fetch(`${API}/rules/${ruleId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...rule, enabled }),
    });
    toast(enabled ? "Rule enabled" : "Rule disabled");
    renderSettings();
  } catch (e) {
    toast(`Failed: ${e.message}`);
  }
}

async function deleteRule(ruleId) {
  try {
    await fetch(`${API}/rules/${ruleId}`, { method: "DELETE" });
    toast("Rule deleted");
    renderSettings();
  } catch (e) {
    toast(`Failed: ${e.message}`);
  }
}

// ── Utilities ──────────────────────────────────────────────────────────────

function setApp(html) {
  document.getElementById("app").innerHTML = html;
}

function disableButtons(disabled) {
  document.querySelectorAll(".btn, .btn-send, .btn-save-draft").forEach(b => b.disabled = disabled);
}

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2500);
}

// Make in-email links usable + safe: open in a new tab, drop opener access.
// Scripts stay inert because the iframe has no allow-scripts.
function prepEmailHtml(html) {
  let out = String(html).replace(/<a\s/gi, '<a target="_blank" rel="noopener noreferrer" ');
  if (!/<base\b/i.test(out)) out = '<base target="_blank">' + out;
  return out;
}

// Pull a human message out of an error response (backend sends {detail} or {error}).
async function errText(r) {
  try {
    const j = JSON.parse(await r.text());
    return j.detail || j.error || "Request failed";
  } catch { return "Request failed"; }
}

function escHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escAttr(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&#39;");
}

// ── Stats ──────────────────────────────────────────────────────────────────

async function loadStats() {
  try {
    const r = await fetch(`${API}/history/stats`);
    const stats = await r.json();
    const el = document.getElementById("status-text");
    if (el && stats.total > 0) {
      let text = `${stats.total} triaged · ${stats.audit?.total_events ?? stats.total} events logged`;
      // Streak now comes folded into /history/stats — no second request.
      if (featureEnabled("streaks") && stats.streak?.current_streak > 0) {
        text += ` · ${stats.streak.current_streak}d streak`;
      }
      el.textContent = text;
    }
  } catch {}
}

// ── Init ───────────────────────────────────────────────────────────────────

document.getElementById("label-modal").addEventListener("click", e => {
  if (e.target === e.currentTarget) closeModal();
});

// Keep Tab focus inside the open modal (accessibility).
document.getElementById("label-modal").addEventListener("keydown", e => {
  if (e.key !== "Tab") return;
  const items = e.currentTarget.querySelectorAll("button, [tabindex]:not([tabindex='-1'])");
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

document.getElementById("help-overlay").addEventListener("click", e => {
  if (e.target === e.currentTarget) toggleHelp();
});

document.getElementById("onboarding-tour").addEventListener("keydown", e => {
  if (e.key !== "Tab") return;
  const items = [...e.currentTarget.querySelectorAll("button:not(:disabled), [tabindex='0']")];
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

window.addEventListener("resize", positionTourCard);
window.addEventListener("scroll", positionTourCard, { passive: true });

// Event delegation for dynamically-rendered controls that carry data.
// Using data-* + dataset (never interpolated JS strings) avoids the XSS/quoting
// bugs of inline onclick handlers.
function handleDataAction(el, event = null) {
  const { act, arg, id } = el.dataset;
  switch (act) {
    case "rule-action": applyRuleAction(arg, !!event?.shiftKey); break;
    case "dismiss": el.closest(".suggestion-banner")?.remove(); break;
    case "label": doLabel(arg, "manual", !!event?.shiftKey); break;
    case "quick-label": doLabel(arg, "quick", !!event?.shiftKey); break;
    case "snooze": doSnooze(parseInt(arg, 10)); break;
    case "undo": doUndo(id, arg); break;
    case "wake": doWakeNow(id); break;
  }
}

function undoNewest() {
  const u = undoStack[undoStack.length - 1];
  if (u) doUndo(u.id, u.action);
}

document.addEventListener("click", e => {
  const el = e.target.closest("[data-act]");
  if (el) handleDataAction(el, e);
});

document.addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  const el = e.target.closest?.("[data-act]");
  if (el) { e.preventDefault(); handleDataAction(el, e); }
});

init();
