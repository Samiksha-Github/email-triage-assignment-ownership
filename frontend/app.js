const API = "";

let currentMessage = null;
let currentClaimToken = null; // proves which browser assignment owns the visible card
let labels = [];
let chatHistory = [];
let selectedModel = "openai";
let discussOpen = false;
let appSettings = {};
let currentView = "triage";
let currentSuggestion = null;
let actionHistory = []; // this session's decisions, oldest first; any of them can be undone
const HISTORY_MAX = 50;
let historySeq = 0;
// Decisions are optimistic: the next email shows immediately and the Gmail change
// is sent in the background. inFlight holds those pending changes by message id,
// so the same email can't be decided twice and look-ahead fetches skip it.
const inFlight = new Map(); // message id -> Promise<boolean>
let decisionSeq = 0; // bumps on every decision; lets prefetched queue counts catch up
let dispatchingKey = null; // key code while a keyboard shortcut is being handled

// Look-ahead: the next PREFETCH_DEPTH emails (and their AI suggestions) are loaded
// before you need them, so advancing is instant even when you triage quickly.
const PREFETCH_DEPTH = 2;
let prefetchQueue = []; // [{ data, suggestion: Promise, uncounted, seq }]
let prefetchToken = 0; // bumped to discard look-ahead that no longer matches the queue
let prefetchFilling = null; // token of the fill loop currently running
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
    copy: "Archive, mark read, snooze, skip, or open a discussion. Made a wrong call? Press U, or open History (H) to undo any earlier decision — the original read or unread state comes back too.",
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
  // Settings, AI health, and labels are independent — fetch them together.
  // Labels must land before the first card so badges render names, not raw IDs.
  const [, , fetchedLabels] = await Promise.all([loadSettings(), fetchAiHealth(), fetchLabels()]);
  labels = fetchedLabels;
  renderDemoBanner();
  applyTheme(appSettings.theme || "dark");
  selectedModel = appSettings.default_model || "openai";
  highlightModel();
  updateModelAvailability();
  setIncludeReadControl(!!appSettings.queue_include_read);
  if (new URLSearchParams(location.search).get("debug") === "1") {
    const dbg = document.getElementById("nav-debug");
    if (dbg) dbg.style.display = "";
  }
  renderHistory();
  await Promise.all([loadNextCard(), loadStats(), loadSnoozedCount()]);
  updateNavHighlight();
  maybeOfferTour();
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

// Reflect the queue mode in the UI without reloading or saving (used at boot).
function setIncludeReadControl(enabled) {
  includeRead = !!enabled;
  const control = document.getElementById("include-read-toggle");
  if (control) control.checked = includeRead;
  document.body.classList.toggle("include-read-mode", includeRead);
}

function setIncludeRead(enabled) {
  setIncludeReadControl(enabled);
  saveSettings({ queue_include_read: includeRead }); // survives a reload
  resetPrefetch();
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

// First run: offer the tour in a slim bar instead of dropping a modal over the
// email the user just opened the app to read.
function maybeOfferTour() {
  if (tourHasRun()) return;
  const bar = document.getElementById("tour-offer");
  if (bar) bar.style.display = "flex";
}

function answerTourOffer(start) {
  const bar = document.getElementById("tour-offer");
  if (bar) bar.style.display = "none";
  if (start) startTour();
  else markTourComplete();
}

async function startTour() {
  const offer = document.getElementById("tour-offer");
  if (offer) offer.style.display = "none";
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
    // A decision still on its way would land after the reset and re-hide its email.
    await Promise.all([...inFlight.values()]);
    await fetch(`${API}/demo/reset`, { method: "POST" });
    actionHistory = []; // those decisions no longer exist server-side
    renderHistory();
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
  const abandonedId = currentMessage?.id;
  const abandonedClaim = currentClaimToken;
  currentView = "triage";
  currentMessage = null;
  currentClaimToken = null;
  releaseClaim(abandonedId, abandonedClaim);
  updateNavHighlight();
  setApp(`<div class="state-loading"><div class="spinner"></div></div>`);
  resetPrefetch(); // anything warmed up for the previous card is stale now
  try {
    const data = stampQueueCount(await fetchMessage(excludedIds()));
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
  const next = prefetchQueue.shift();
  if (next) {
    renderMessageData(next.data, next.suggestion);
  } else {
    loadNextCard();
  }
}

// Ids the server must not hand back: the card on screen, emails already warmed
// up, and emails whose Gmail change hasn't landed yet (so aren't "seen" server-side).
function excludedIds() {
  const ids = new Set(inFlight.keys());
  if (currentMessage) ids.add(currentMessage.id);
  for (const p of prefetchQueue) if (p.data.message) ids.add(p.data.message.id);
  return [...ids];
}

// The server's count only reflects decisions that have *landed*. Remember how
// many were still outstanding when this payload was fetched, so the header count
// can be corrected when the card is actually shown.
function stampQueueCount(data) {
  return { ...data, uncounted: inFlight.size, seq: decisionSeq };
}

function shownQueueCount(data) {
  if (data.remaining == null) return data.remaining;
  const since = decisionSeq - (data.seq ?? decisionSeq);
  return Math.max(data.remaining - (data.uncounted || 0) - since, 0);
}

function releaseClaim(messageId, claimToken) {
  if (!messageId || !claimToken) return;
  fetch(`${API}/messages/${encodeURIComponent(messageId)}/release`, {
    method: "POST",
    headers: { "X-Queue-Claim": claimToken },
  }).catch(() => {}); // a lost release is recovered by the server-side lease
}

function releasePrefetchedClaim(data) {
  releaseClaim(data?.message?.id, data?.claim_token);
}

function resetPrefetch() {
  const discarded = prefetchQueue;
  prefetchQueue = [];
  prefetchToken++;
  discarded.forEach(item => releasePrefetchedClaim(item.data));
}

async function fillPrefetch() {
  const token = prefetchToken;
  if (prefetchFilling === token) return; // a fill loop for this queue is already running
  prefetchFilling = token;
  try {
    while (token === prefetchToken && currentMessage && prefetchQueue.length < PREFETCH_DEPTH) {
      const tail = prefetchQueue[prefetchQueue.length - 1];
      if (tail && !tail.data.message) return; // already know where the inbox ends
      const data = stampQueueCount(await fetchMessage(excludedIds()));
      if (token !== prefetchToken) {
        releasePrefetchedClaim(data);
        return; // queue changed while we waited; release this result
      }
      if (data.message && excludedIds().includes(data.message.id)) {
        releasePrefetchedClaim(data);
        return; // raced a decision; do not leave an unused reservation behind
      }
      // .catch keeps a discarded suggestion (model switch / undo) from logging an unhandled rejection.
      const suggestion = data.message
        ? fetchSuggestionFor(data.message.id).catch(() => null)
        : Promise.resolve(null);
      prefetchQueue.push({ data, suggestion });
    }
  } catch {
    // Look-ahead is best effort; advancing falls back to a normal fetch.
  } finally {
    if (prefetchFilling === token) prefetchFilling = null;
  }
}

async function fetchMessage(excludeIds = []) {
  const params = new URLSearchParams();
  if (excludeIds.length) params.set("exclude", excludeIds.join(","));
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
  updateQueueCount(shownQueueCount(data));

  if (data.done || !data.message) {
    currentMessage = null; // else keydown shortcuts keep acting on the last email
    currentClaimToken = null;
    renderEmpty();
    return;
  }
  currentMessage = data.message;
  currentClaimToken = data.claim_token || null;
  cardShownAt = performance.now();
  renderCard(data.message, data.rule_match, data.sender_suggestion);
  if (data.message.body_html) renderEmailBody(data.message.body_html, false);
  attachSuggestion(suggestionPromise || fetchSuggestionFor(data.message.id), data.message.id);
  fillPrefetch();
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
      return `<span class="label-badge">${escHtml(found ? found.name : id)}</span>`;
    }).join("");

  const bodyContent = msg.body_html
    // allow-popups lets links open; NO allow-scripts, so email JS stays inert.
    ? `<div id="remote-notice" class="remote-notice" hidden>
         <span>Remote images blocked so trackers don't know you opened this.</span>
         <button class="banner-btn" onclick="loadRemoteContent()">Load images</button>
       </div>
       <iframe class="card-body-frame" sandbox="allow-popups allow-popups-to-escape-sandbox" id="email-frame" title="Email content"></iframe>`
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
    <div class="triage-layout">
    <div class="triage-main">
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
    </div>
    <aside class="triage-side" aria-label="Decide on this email">
    <div class="triage-top">
      <div id="ai-suggestion" class="ai-suggestion loading" aria-live="polite">
        <span class="ai-spinner"></span> Thinking about this one…
      </div>
      ${banners}
    </div>
    <section class="label-workbench" aria-label="File this email">
      <div class="label-workbench-head">
        <div><strong>File &amp; clear inbox</strong><span>Marks read by default. Hold <b>Shift</b> while choosing to keep unread.</span></div>
        <button class="label-more" onclick="openLabelModal()" aria-keyshortcuts="L">All labels <span class="kbd" aria-hidden="true">L</span></button>
      </div>
      <div id="quick-labels" class="quick-labels">${quickLabelsHtml()}</div>
    </section>
    <div class="actions">
      <button class="btn btn-archive" onclick="doArchive()" aria-keyshortcuts="A">Archive only<span class="kbd" aria-hidden="true">A</span></button>
      <button class="btn btn-read"    onclick="doMarkRead()" aria-keyshortcuts="R">Mark Read<span class="kbd" aria-hidden="true">R</span></button>
      <button class="btn btn-snooze"  onclick="openSnoozeMenu()" aria-keyshortcuts="Z">Snooze<span class="kbd" aria-hidden="true">Z</span></button>
      <button class="btn btn-skip"    onclick="doSkip()" aria-keyshortcuts="S">Skip<span class="kbd" aria-hidden="true">S</span></button>
      <button class="btn btn-discuss" onclick="openDiscuss()" aria-keyshortcuts="D">Discuss &amp; Draft<span class="kbd" aria-hidden="true">D</span></button>
    </div>
    <div id="discuss-container"></div>
    </aside>
    </div>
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
    <button class="ai-apply" onclick="applySuggestion(event.shiftKey)" aria-keyshortcuts="Enter">Apply <span class="kbd" aria-hidden="true">Enter</span></button>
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

// ── History & undo ─────────────────────────────────────────────────────────
//
// Every decision in this session lands in actionHistory. The undo bar shows the
// latest two; the History panel (H) lists all of them so a run of wrong calls
// can be walked back one by one, in any order.

// Keep only what the history row and the undo call need — not the HTML body.
function historySnapshot(msg) {
  return {
    id: msg.id,
    subject: msg.subject,
    sender: msg.sender,
    date: msg.date,
    snippet: msg.snippet,
    label_ids: msg.label_ids || [],
  };
}

function recordAction(id, action, msg, claimToken) {
  const entry = {
    key: ++historySeq,
    id,
    action,
    claimToken,
    at: Date.now(),
    status: "sending", // sending | done | failed
    undone: false,
    viaKey: dispatchingKey, // which shortcut did it (for stuck-key cleanup)
    msg: historySnapshot(msg),
  };
  actionHistory.push(entry);
  if (actionHistory.length > HISTORY_MAX) actionHistory.shift();
  renderHistory();
  return entry;
}

function describeAction(action) {
  const [verb, arg] = action.split(":");
  if (verb === "label") {
    const found = labels.find(l => l.id === arg);
    return `Filed in ${found ? quickLabelName(found) : "label"}`;
  }
  if (verb === "snooze") {
    const hours = Number(arg);
    return `Snoozed ${hours >= 24 ? Math.round(hours / 24) + "d" : hours + "h"}`;
  }
  return { archive: "Archived", "mark-read": "Marked read", skip: "Skipped" }[verb] || verb;
}

function fmtAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function undoableEntries() {
  return actionHistory.filter(h => !h.undone && h.status !== "failed");
}

function renderHistory() {
  renderUndoBar();
  const count = document.getElementById("history-count");
  const live = undoableEntries().length;
  if (count) count.textContent = live ? String(live) : "";
  const btn = document.getElementById("history-btn");
  if (btn) {
    btn.classList.toggle("has-items", live > 0);
    btn.classList.toggle("has-failed", actionHistory.some(h => h.status === "failed" && !h.seenFailure));
  }
  const panel = document.getElementById("history-panel");
  if (panel && !panel.hidden) renderHistoryPanel();
}

function renderUndoBar() {
  const bar = document.getElementById("undo-bar");
  if (!bar) return;
  const recent = undoableEntries().slice(-2).reverse();
  if (!recent.length) { bar.style.display = "none"; bar.innerHTML = ""; return; }
  bar.style.display = "flex";
  const more = undoableEntries().length - recent.length;
  bar.innerHTML = `<span class="undo-label">Undo &amp; go back:</span>` + recent.map((h, i) => {
    const subj = (h.msg.subject || "(no subject)").slice(0, 34);
    const rank = i === 0 ? "Most recent" : "One before";
    return `<button class="undo-btn" data-act="undo" data-entry="${h.key}" title="${escAttr(describeAction(h.action))}: ${escAttr(h.msg.subject || "")}">
      <span class="undo-rank">↶ ${escHtml(rank)} · ${escHtml(describeAction(h.action))}</span>
      <span class="undo-subj">${escHtml(subj)}</span>
    </button>`;
  }).join("") + (more > 0
    ? `<button class="undo-more" onclick="toggleHistory(true)">+${more} more <span class="kbd" aria-hidden="true">H</span></button>`
    : "");
}

function toggleHistory(force) {
  const panel = document.getElementById("history-panel");
  const btn = document.getElementById("history-btn");
  if (!panel) return;
  const open = typeof force === "boolean" ? force : panel.hidden;
  panel.hidden = !open;
  if (btn) btn.setAttribute("aria-expanded", String(open));
  if (open) {
    actionHistory.forEach(h => { if (h.status === "failed") h.seenFailure = true; });
    btn?.classList.remove("has-failed");
    renderHistoryPanel();
    panel.querySelector("button:not(:disabled)")?.focus();
  } else if (panel.contains(document.activeElement)) {
    btn?.focus();
  }
}

function renderHistoryPanel() {
  const list = document.getElementById("history-list");
  if (!list) return;
  if (!actionHistory.length) {
    list.innerHTML = `<div class="history-empty">Nothing yet. Decisions you make this session show up here, and each one can be undone.</div>`;
    return;
  }
  list.innerHTML = actionHistory.slice().reverse().map(h => {
    let side;
    if (h.undone) side = `<span class="history-undone">Undone</span>`;
    else if (h.status === "failed") side = `<span class="history-failed" title="${escAttr(h.error || "")}">Didn't go through</span>`;
    else side = `<button class="small-btn" data-act="undo" data-entry="${h.key}" aria-label="Undo: ${escAttr(describeAction(h.action))}, ${escAttr(h.msg.subject || "no subject")}">Undo</button>`;
    const note = h.status === "failed"
      ? `<div class="history-note">Still in your inbox — it will come around again.</div>`
      : h.status === "sending" ? `<div class="history-note">Saving to Gmail…</div>` : "";
    return `
    <div class="history-row ${h.undone ? "is-undone" : ""} ${h.status === "failed" ? "is-failed" : ""}" role="listitem">
      <div class="history-main">
        <div class="history-action">${escHtml(describeAction(h.action))}<span class="history-time">${escHtml(fmtAgo(h.at))}</span></div>
        <div class="history-subj">${escHtml(h.msg.subject || "(no subject)")}</div>
        <div class="history-sender">${escHtml(h.msg.sender || "")}</div>
        ${note}
      </div>
      ${side}
    </div>`;
  }).join("");
}

async function undoEntry(key, { show = true } = {}) {
  const entry = actionHistory.find(h => h.key === key);
  if (!entry || entry.undone || entry.pending) return false;
  entry.pending = true; // double-click / key bounce must not send two undos
  try {
    // An optimistic decision may still be on its way to Gmail. Undoing before it
    // lands would be overwritten by it, so wait for it first.
    if (entry.status === "sending") await entry.request;
    if (entry.status === "failed") {
      toast("That one never went through — nothing to undo");
      return false;
    }
    const r = await fetch(`${API}/messages/${encodeURIComponent(entry.id)}/undo`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Queue-Claim": entry.claimToken || "" },
      body: JSON.stringify({
        action: entry.action,
        was_unread: entry.msg.label_ids.includes("UNREAD"),
      }),
    });
    if (!r.ok) throw new Error(await errText(r));
    entry.undone = true;
    renderHistory();
    loadStats();
    if (entry.action.startsWith("snooze:")) loadSnoozedCount();
    resetPrefetch(); // undo re-queues an email; re-evaluate what's next
    if (show) {
      toast(`Undone: ${describeAction(entry.action)} — showing it again`);
      await showUndoneMessage(entry);
    }
    return true;
  } catch (e) {
    toast(`Undo failed: ${e.message}`, { error: true });
    return false;
  } finally {
    entry.pending = false;
  }
}

// Undo several decisions, newest first, then show the oldest one again — that
// is the first email the burst touched, so triage resumes exactly where it went wrong.
async function undoMany(keys) {
  const entries = keys
    .map(k => actionHistory.find(h => h.key === k))
    .filter(Boolean)
    .sort((a, b) => b.key - a.key);
  let undone = 0;
  let oldest = null;
  for (const entry of entries) {
    if (await undoEntry(entry.key, { show: false })) { undone++; oldest = entry; }
  }
  if (!undone) return;
  toast(`Undid ${undone} decision${undone === 1 ? "" : "s"}`);
  if (oldest) await showUndoneMessage(oldest);
}

// Bring the undone email back on screen so it can be re-decided. The history
// only kept a lightweight snapshot, so fetch the full body again.
async function showUndoneMessage(entry) {
  const abandonedId = currentMessage?.id;
  const abandonedClaim = currentClaimToken;
  currentMessage = null;
  currentClaimToken = null;
  releaseClaim(abandonedId, abandonedClaim);
  let msg = { ...entry.msg, body: entry.msg.snippet || "" };
  try {
    const r = await fetch(`${API}/messages/${encodeURIComponent(entry.id)}`);
    if (r.ok) msg = (await r.json()).message || msg;
  } catch {}
  try {
    const claim = await fetch(`${API}/messages/${encodeURIComponent(entry.id)}/claim`, { method: "POST" });
    if (!claim.ok) throw new Error(await errText(claim));
    const claimed = await claim.json();
    // Show the read state the email had before the decision, not after it.
    msg = { ...(claimed.message || msg), label_ids: entry.msg.label_ids };
    renderMessageData({ done: false, message: msg, claim_token: claimed.claim_token,
      rule_match: null, sender_suggestion: null });
  } catch (e) {
    toast(`The email was returned to the queue, but another tab claimed it first: ${e.message}`, { error: true });
    await loadNextCard();
  }
}

function undoNewest() {
  const latest = undoableEntries().pop();
  if (latest) undoEntry(latest.key);
  else toast("Nothing to undo");
}

// ── Stuck-key guard ────────────────────────────────────────────────────────
//
// A worn or dirty keyboard can hold a key down or chatter it. Without a guard,
// a stuck "A" archives the whole inbox in seconds. Triage shortcuts pass through
// keyGuardAllows(), which:
//   • ignores OS auto-repeat outright (holding a key never repeats an action)
//   • drops a second press of the same key inside minGapMs (contact bounce)
//   • pauses ALL shortcuts when a key
//       - is held past holdMs,
//       - sends keydown twice without a keyup in between,
//       - chatters: fastBurst.count presses inside fastBurst.windowMs (~10 Hz), or
//       - keeps going: streak.count presses in a row, each within streak.maxGapMs
// On top of that, a key can't act on a card that has been on screen for less than
// cardDwellMs — nobody can read a new email that fast, so a press that early is
// the previous press leaking through, not a decision.
// While paused, the mouse still works. Shortcuts resume by button, or on their
// own once the offending key has been released and quiet for quietMs.

const KEY_GUARD = {
  minGapMs: 120,
  holdMs: 650,
  fastBurst: { count: 3, windowMs: 350 },
  streak: { count: 5, maxGapMs: 450 }, // a bouncing key gets at most 4 decisions in
  cardDwellMs: 200,
  quietMs: 1500,
  autoResumeLimit: 2, // after this many trips in a row, only the button resumes
};

let cardShownAt = 0; // performance.now() when the current email was rendered

const keyGuard = {
  held: new Map(),     // code -> timestamp of the press
  presses: new Map(),  // code -> recent press timestamps
  streaks: new Map(),  // code -> { count, last }
  lastFire: new Map(), // code -> timestamp of the last press that ran an action
  paused: false,
  pausedKey: null,
  trips: 0,
  resumeTimer: null,
};

const GUARDED_LETTERS = new Set(["a", "r", "l", "z", "s", "d", "u", "h", "enter"]);

function guardCode(e) {
  return e.code || e.key;
}

function isGuardedKey(e) {
  if (/^(?:Digit|Numpad)[1-9]$/.test(e.code || "")) return true;
  return GUARDED_LETTERS.has((e.key || "").toLowerCase());
}

function keyDisplayName(code) {
  const m = String(code).match(/^(?:Key|Digit|Numpad)(.+)$/);
  return m ? m[1] : String(code);
}

function keyGuardAllows(e) {
  const code = guardCode(e);
  const now = performance.now();

  if (keyGuard.paused) {
    if (code === keyGuard.pausedKey) scheduleAutoResume(); // still chattering: push resume out
    return false;
  }

  if (e.repeat) {
    const since = keyGuard.held.get(code);
    if (since !== undefined && now - since > KEY_GUARD.holdMs) pauseShortcuts(code, "held down");
    return false;
  }

  if (keyGuard.held.has(code)) {
    // keydown again with no keyup: the switch never released
    pauseShortcuts(code, "pressing without releasing");
    return false;
  }
  keyGuard.held.set(code, now);

  const recent = (keyGuard.presses.get(code) || []).filter(t => now - t < KEY_GUARD.fastBurst.windowMs);
  recent.push(now);
  keyGuard.presses.set(code, recent);
  if (recent.length >= KEY_GUARD.fastBurst.count) {
    pauseShortcuts(code, "firing faster than anyone types");
    return false;
  }

  const prev = keyGuard.streaks.get(code);
  const streak = prev && now - prev.last <= KEY_GUARD.streak.maxGapMs
    ? { count: prev.count + 1, last: now }
    : { count: 1, last: now };
  keyGuard.streaks.set(code, streak);
  if (streak.count >= KEY_GUARD.streak.count) {
    pauseShortcuts(code, "firing over and over");
    return false;
  }

  const last = keyGuard.lastFire.get(code);
  if (last !== undefined && now - last < KEY_GUARD.minGapMs) return false;
  keyGuard.lastFire.set(code, now);
  return true;
}

function pauseShortcuts(code, reason) {
  if (keyGuard.paused) return;
  keyGuard.paused = true;
  keyGuard.pausedKey = code;
  keyGuard.trips++;
  debugLog("warn", `Shortcuts paused: ${code} ${reason}`);
  const banner = document.getElementById("keyguard-banner");
  if (banner) {
    document.getElementById("keyguard-key").textContent = keyDisplayName(code);
    document.getElementById("keyguard-reason").textContent = reason;
    const auto = keyGuard.trips <= KEY_GUARD.autoResumeLimit;
    document.getElementById("keyguard-auto").textContent = auto
      ? "They'll switch back on by themselves once the key has been quiet for a moment."
      : "It keeps happening, so they'll stay off until you turn them back on.";
    renderKeyguardDamage(code);
    banner.hidden = false;
  }
  document.body.classList.add("keys-paused");
  closeModal();
}

// Decisions that key made in the last few seconds, i.e. the ones the stuck key
// probably made on its own before the guard caught it.
function recentDecisionsByKey(code, windowMs = 8000) {
  const since = Date.now() - windowMs;
  return actionHistory.filter(h =>
    h.viaKey === code && h.at >= since && !h.undone && h.status !== "failed");
}

function renderKeyguardDamage(code) {
  const btn = document.getElementById("keyguard-undo");
  if (!btn) return;
  const hits = recentDecisionsByKey(code);
  btn.hidden = hits.length === 0;
  btn.textContent = `Undo ${hits.length === 1 ? "that 1 decision" : `those ${hits.length} decisions`}`;
  btn.dataset.keys = hits.map(h => h.key).join(",");
}

function undoKeyguardDamage() {
  const btn = document.getElementById("keyguard-undo");
  const keys = (btn?.dataset.keys || "").split(",").filter(Boolean).map(Number);
  if (btn) btn.hidden = true;
  if (keys.length) undoMany(keys);
}

function scheduleAutoResume() {
  clearTimeout(keyGuard.resumeTimer);
  if (keyGuard.trips > KEY_GUARD.autoResumeLimit) return;
  if (keyGuard.held.has(keyGuard.pausedKey)) return; // wait for its keyup
  keyGuard.resumeTimer = setTimeout(() => resumeShortcuts(true), KEY_GUARD.quietMs);
}

function resumeShortcuts(automatic = false) {
  clearTimeout(keyGuard.resumeTimer);
  keyGuard.paused = false;
  keyGuard.pausedKey = null;
  keyGuard.held.clear();
  keyGuard.presses.clear();
  keyGuard.streaks.clear();
  keyGuard.lastFire.clear();
  if (!automatic) keyGuard.trips = 0;
  const banner = document.getElementById("keyguard-banner");
  if (banner) banner.hidden = true;
  document.body.classList.remove("keys-paused");
  toast(automatic ? "Key released — shortcuts back on" : "Shortcuts back on");
}

document.addEventListener("keyup", e => {
  const code = guardCode(e);
  keyGuard.held.delete(code);
  if (keyGuard.paused && code === keyGuard.pausedKey) scheduleAutoResume();
});

// A keyup that happens while another window has focus never reaches us.
window.addEventListener("blur", () => keyGuard.held.clear());

// Steady typing without the key going wild resets the "keeps happening" count.
setInterval(() => {
  if (!keyGuard.paused && keyGuard.trips > 0) keyGuard.trips--;
}, 60_000);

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
  const historyOpen = !document.getElementById("history-panel").hidden;
  if (e.key === "Escape") {
    if (helpOpen) toggleHelp();
    else if (historyOpen) toggleHistory(false);
    else if (modalOpen) closeModal();
    else if (discussOpen) closeDiscuss();
    return;
  }
  // While a modal/overlay is open, don't fire triage shortcuts (label/snooze
  // items handle their own Enter via event delegation).
  if (modalOpen || helpOpen) return;

  // Enter on a focused button belongs to that button, not the AI suggestion.
  if (e.key === "Enter" && document.activeElement?.closest?.("button, a, [data-act]")) return;

  // Everything below can change mail. Nothing gets past a stuck key.
  if (isGuardedKey(e)) {
    if (!keyGuardAllows(e)) { e.preventDefault(); return; }
  } else {
    return;
  }

  if (e.key.toLowerCase() === "h") { e.preventDefault(); toggleHistory(); return; }
  if (e.key.toLowerCase() === "u") { e.preventDefault(); undoNewest(); return; }
  if (historyOpen) return; // the panel's own buttons handle Enter
  if (currentView !== "triage" || !currentMessage) return;
  if (performance.now() - cardShownAt < KEY_GUARD.cardDwellMs) return; // card too new to have been read

  // KeyboardEvent.key becomes punctuation for shifted number-row keys (for
  // example Shift+1 is "!"). Use code so 1–9 and Shift+1–9 share one path.
  const digit = e.code.match(/^(?:Digit|Numpad)([1-9])$/)?.[1];
  if (digit) {
    const quick = document.querySelector(`#quick-labels .quick-label[data-shortcut="${digit}"]`);
    if (quick) {
      e.preventDefault();
      withKey(e, () => doLabel(quick.dataset.arg, "quick", e.shiftKey));
    }
    return;
  }

  withKey(e, () => {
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
    }
  });
});

// Decisions made synchronously inside fn are tagged with the key that caused them.
function withKey(e, fn) {
  dispatchingKey = guardCode(e);
  try { fn(); } finally { dispatchingKey = null; }
}

// ── Actions ────────────────────────────────────────────────────────────────

// Decide on the email on screen: record it, show the next email right away, and
// send the Gmail change in the background. If Gmail rejects it, the history entry
// is marked failed and the email is released back into the queue.
// Resolves to whether the change landed. An email already being decided is ignored,
// which is what stops a bounce or double-click from filing it twice.
function decide(actionName, path, body, doneMessage) {
  if (!currentMessage || inFlight.has(currentMessage.id)) return Promise.resolve(false);
  const msg = currentMessage;
  const claimToken = currentClaimToken;
  if (!claimToken) {
    toast("This email assignment is no longer active. Refreshing the queue.", { error: true });
    loadNextCard();
    return Promise.resolve(false);
  }
  const entry = recordAction(msg.id, actionName, msg, claimToken);
  decisionSeq++;
  currentClaimToken = null; // ownership now travels with the in-flight action/history entry

  const request = action(`/messages/${encodeURIComponent(msg.id)}${path}`, body, claimToken)
    .then(() => {
      entry.status = "done";
      loadStats();
      return true;
    })
    .catch(e => {
      entry.status = "failed";
      entry.error = e.message;
      const subject = (msg.subject || "that email").slice(0, 60);
      const reason = e.message.replace(/[.\s]+$/, "");
      if (e.status === 409) {
        toast("This email was reassigned in another tab. Refreshing the queue.", { error: true, ms: 7000 });
        resetPrefetch();
        loadNextCard();
      } else {
        toast(`Couldn't save "${subject}" to Gmail: ${reason}. It's still in your inbox.`, { error: true, ms: 7000 });
        releaseClaim(msg.id, claimToken);
        resetPrefetch(); // look-ahead skipped it while it was in flight; let it come back
        if (currentMessage) fillPrefetch();
      }
      return false;
    })
    .finally(() => {
      inFlight.delete(msg.id);
      renderHistory();
    });
  entry.request = request;
  inFlight.set(msg.id, request);

  toast(doneMessage);
  advanceCard();
  return request;
}

function doArchive() {
  return decide("archive", "/archive", {}, "Archived");
}

function doMarkRead() {
  return decide("mark-read", "/mark-read", {}, "Marked read");
}

function doSkip() {
  return decide("skip", "/skip", {}, "Skipped");
}

function doLabel(labelId, source = "manual", keepUnread = false) {
  closeModal();
  return decide(`label:${labelId}`, "/label", {
    label_id: labelId,
    archive: true,
    mark_read: !keepUnread,
    source,
  }, `${describeAction(`label:${labelId}`)}, archived, and ${keepUnread ? "kept unread" : "marked read"}`);
}

async function action(path, body, claimToken) {
  let r;
  try {
    r = await fetch(`${API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Queue-Claim": claimToken || "" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("the app server isn't responding");
  }
  if (!r.ok) {
    const error = new Error(await errText(r));
    error.status = r.status;
    throw error;
  }
  return r.json();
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
      data-act="quick-label" data-arg="${escAttr(label.id)}" data-shortcut="${shortcut}"
      aria-label="${escAttr(quickLabelName(label) + (label.id === suggestedId ? " (AI suggestion)" : ""))}" aria-keyshortcuts="${shortcut}"
      title="${escAttr((label.description || label.name) + " — hold Shift to keep unread")}">
      <span class="label-mark" aria-hidden="true"></span>${escHtml(quickLabelName(label))}${label.id === suggestedId ? '<span class="quick-ai" aria-hidden="true">AI</span>' : ""}<span class="kbd" aria-hidden="true">${shortcut}</span>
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
  const ok = await decide(`snooze:${hours}`, "/snooze", { hours },
    `Snoozed for ${hours >= 24 ? Math.round(hours / 24) + "d" : hours + "h"}`);
  if (ok) loadSnoozedCount();
}

// ── Discuss panel ──────────────────────────────────────────────────────────

async function openDiscuss() {
  discussOpen = true;
  document.querySelector(".triage-layout")?.classList.add("is-discussing");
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
    if (!input) return;
    input.focus({ preventScroll: true });
    // The panel opens at the bottom of the decision column. On wide screens that
    // column scrolls by itself, so scroll only it — never the page, which would
    // push the email and header out of view.
    const panel = document.getElementById("discuss-container");
    const side = panel?.closest(".triage-side");
    if (side && getComputedStyle(side).overflowY === "auto") {
      side.scrollTo({ top: panel.offsetTop - 8, behavior: "smooth" });
    } else {
      panel?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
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
  resetPrefetch(); // warmed suggestions used the old model
  if (currentMessage) fillPrefetch();
  saveSettings({ default_model: model }); // persist; it's the primary selector now
}

function closeDiscuss() {
  discussOpen = false;
  document.querySelector(".triage-layout")?.classList.remove("is-discussing");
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
      headers: { "Content-Type": "application/json", "X-Queue-Claim": currentClaimToken || "" },
      body: JSON.stringify({
        body, to, subject,
        thread_id: currentMessage.thread_id,
        in_reply_to: currentMessage.message_id_header || "",
      }),
    });
    if (!r.ok) {
      const error = new Error(await errText(r));
      error.status = r.status;
      throw error;
    }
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
    { key: "block_remote_content", label: "Block remote images", desc: "Stop tracking pixels from reporting that you opened an email. Load them per message when you need them" },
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

let toastTimer = null;
function toast(msg, { error = false, ms = 2500 } = {}) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.toggle("is-error", error);
  el.setAttribute("role", error ? "alert" : "status");
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

// Make in-email links usable + safe: open in a new tab, drop opener access.
// Scripts stay inert because the iframe has no allow-scripts.
// With blockRemote, a CSP inside the frame stops every network fetch (images,
// stylesheets, fonts), so tracking pixels can't report that the email was opened.
const BLOCK_REMOTE_CSP =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'; font-src data:">`;
const REMOTE_REF = /(?:\b(?:src|background|poster|href)\s*=\s*["']?\s*(?:https?:)?\/\/)|url\(\s*["']?\s*(?:https?:)?\/\//i;

function prepEmailHtml(html, blockRemote = false) {
  let out = String(html).replace(/<a\s/gi, '<a target="_blank" rel="noopener noreferrer" ');
  if (!/<base\b/i.test(out)) out = '<base target="_blank">' + out;
  if (blockRemote) out = BLOCK_REMOTE_CSP + out;
  return out;
}

function renderEmailBody(html, allowRemote) {
  const frame = document.getElementById("email-frame");
  if (!frame) return;
  // Links (<a href>) are harmless until clicked; only count resources that load on sight.
  const loadsRemote = REMOTE_REF.test(String(html).replace(/<a\b[^>]*>/gi, ""));
  const blocking = !allowRemote && featureEnabled("block_remote_content") && loadsRemote;
  frame.srcdoc = prepEmailHtml(html, blocking);
  const notice = document.getElementById("remote-notice");
  if (notice) notice.hidden = !blocking;
}

function loadRemoteContent() {
  if (currentMessage?.body_html) renderEmailBody(currentMessage.body_html, true);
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

// Close the History panel on an outside click.
document.addEventListener("click", e => {
  const panel = document.getElementById("history-panel");
  if (!panel || panel.hidden) return;
  if (panel.contains(e.target) || e.target.closest("#history-btn, .undo-more")) return;
  if (!e.target.isConnected) return; // clicked a row that re-rendered away
  toggleHistory(false);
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
    case "undo": undoEntry(Number(el.dataset.entry)); break;
    case "wake": doWakeNow(id); break;
  }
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
