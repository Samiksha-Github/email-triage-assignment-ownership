const API = "";

let currentMessage = null;
let labels = [];
let chatHistory = [];
let selectedModel = "openai";
let discussOpen = false;
let appSettings = {};
let currentView = "triage";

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
  [labels] = await Promise.all([
    fetchLabels(),
    loadNextCard(),
    loadStats(),
  ]);
  updateNavHighlight();
}

async function fetchLabels() {
  try {
    const r = await fetch(`${API}/labels`);
    return await r.json();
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

async function loadNextCard() {
  currentView = "triage";
  updateNavHighlight();
  setApp(`<div class="state-loading"><div class="spinner"></div></div>`);
  discussOpen = false;
  chatHistory = [];

  try {
    const r = await fetch(`${API}/messages/next`);
    const data = await r.json();
    if (data.done || !data.message) {
      renderEmpty();
      return;
    }
    currentMessage = data.message;
    renderCard(data.message, data.rule_match, data.sender_suggestion);
    if (data.message.body_html) {
      const frame = document.getElementById("email-frame");
      if (frame) frame.srcdoc = data.message.body_html;
    }
  } catch (e) {
    setApp(`<div class="state-empty"><h2>Connection error</h2><p>${escHtml(e.message)}</p></div>`);
  }
}

function renderEmpty() {
  setApp(`
    <div class="state-empty">
      <h2>Inbox clear</h2>
      <p>No more unread messages. Nice work.</p>
      <button class="btn btn-archive" onclick="loadNextCard()">Check again</button>
    </div>
  `);
}

function renderCard(msg, ruleMatch, senderSuggestion) {
  const labelBadges = (msg.label_ids || [])
    .filter(id => !["UNREAD","INBOX","CATEGORY_PERSONAL","CATEGORY_UPDATES","CATEGORY_PROMOTIONS","CATEGORY_FORUMS","CATEGORY_SOCIAL"].includes(id))
    .map(id => {
      const found = labels.find(l => l.id === id);
      return `<span class="label-badge">${found ? found.name : id}</span>`;
    }).join("");

  const bodyContent = msg.body_html
    ? `<iframe class="card-body-frame" sandbox="" id="email-frame"></iframe>`
    : `<div class="card-body">${escHtml(msg.body || msg.snippet || "")}</div>`;

  // Build suggestion banners
  let banners = "";
  if (ruleMatch && featureEnabled("rules_engine")) {
    banners += `<div class="suggestion-banner rule-banner">
      <span>Rule match: auto-<strong>${escHtml(ruleMatch.action)}</strong></span>
      <button class="banner-btn" onclick="applyRuleAction('${escAttr(ruleMatch.action)}')">Apply</button>
      <button class="banner-btn secondary" onclick="this.parentElement.remove()">Dismiss</button>
    </div>`;
  }
  if (senderSuggestion && featureEnabled("sender_reputation")) {
    banners += `<div class="suggestion-banner rep-banner">
      <span>You usually <strong>${escHtml(senderSuggestion.action)}</strong> emails from this sender (${senderSuggestion.total} past)</span>
      <button class="banner-btn" onclick="applyRuleAction('${escAttr(senderSuggestion.action)}')">Apply</button>
      <button class="banner-btn secondary" onclick="this.parentElement.remove()">Dismiss</button>
    </div>`;
  }

  setApp(`
    ${banners}
    <div class="card">
      <div class="card-meta">
        <div class="card-subject">${escHtml(msg.subject)}</div>
        <div class="card-sender">${escHtml(msg.sender)}</div>
        <div class="card-date">${escHtml(msg.date)}</div>
        ${labelBadges ? `<div class="card-labels">${labelBadges}</div>` : ""}
      </div>
      ${bodyContent}
    </div>
    <div class="actions">
      <button class="btn btn-archive" onclick="doArchive()">Archive<span class="kbd">A</span></button>
      <button class="btn btn-read"    onclick="doMarkRead()">Mark Read<span class="kbd">R</span></button>
      <button class="btn btn-label"   onclick="openLabelModal()">Label<span class="kbd">L</span></button>
      <button class="btn btn-snooze"  onclick="openSnoozeMenu()">Snooze<span class="kbd">Z</span></button>
      <button class="btn btn-skip"    onclick="doSkip()">Skip<span class="kbd">S</span></button>
      <button class="btn btn-discuss" onclick="openDiscuss()">Discuss &amp; Draft<span class="kbd">D</span></button>
    </div>
    <div id="discuss-container"></div>
  `);
}

function applyRuleAction(action) {
  if (action === "archive") doArchive();
  else if (action === "mark-read") doMarkRead();
  else if (action === "skip") doSkip();
  else if (action.startsWith("label:")) doLabel(action.replace("label:", ""));
}

// ── Keyboard shortcuts ────────────────────────────────────────────────────

document.addEventListener("keydown", (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (currentView !== "triage" || !currentMessage) return;

  switch (e.key.toLowerCase()) {
    case "a": e.preventDefault(); doArchive(); break;
    case "r": e.preventDefault(); doMarkRead(); break;
    case "l": e.preventDefault(); openLabelModal(); break;
    case "z": e.preventDefault(); openSnoozeMenu(); break;
    case "s": e.preventDefault(); doSkip(); break;
    case "d": e.preventDefault(); openDiscuss(); break;
    case "escape":
      if (document.getElementById("label-modal").style.display !== "none") closeModal();
      else if (discussOpen) closeDiscuss();
      break;
  }
});

// ── Actions ────────────────────────────────────────────────────────────────

async function doArchive() {
  await action(`/messages/${currentMessage.id}/archive`, {});
  toast("Archived");
  loadNextCard();
}

async function doMarkRead() {
  await action(`/messages/${currentMessage.id}/mark-read`, {});
  toast("Marked read");
  loadNextCard();
}

async function doSkip() {
  await action(`/messages/${currentMessage.id}/skip`, {});
  toast("Skipped");
  loadNextCard();
}

async function doLabel(labelId) {
  closeModal();
  await action(`/messages/${currentMessage.id}/label`, { label_id: labelId });
  toast("Label applied");
  loadNextCard();
}

async function action(path, body) {
  disableButtons(true);
  try {
    const r = await fetch(`${API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(await r.text());
    return await r.json();
  } finally {
    disableButtons(false);
  }
}

// ── Label modal ────────────────────────────────────────────────────────────

function openLabelModal() {
  document.querySelector(".modal h3").textContent = "Apply label";
  const list = document.getElementById("label-list");
  list.innerHTML = labels
    .filter(l => !["INBOX","SENT","TRASH","SPAM"].includes(l.id))
    .map(l => `<div class="label-item" role="option" tabindex="0" onclick="doLabel('${escAttr(l.id)}')" onkeydown="if(event.key==='Enter')doLabel('${escAttr(l.id)}')">${escHtml(l.name)}</div>`)
    .join("");
  document.getElementById("label-modal").style.display = "flex";
}

function closeModal() {
  document.getElementById("label-modal").style.display = "none";
}

// ── Snooze menu ───────────────────────────────────────────────────────────

function openSnoozeMenu() {
  const options = [
    { label: "1 hour", hours: 1 },
    { label: "3 hours", hours: 3 },
    { label: "Tomorrow", hours: 24 },
    { label: "Next week", hours: 168 },
  ];
  document.querySelector(".modal h3").textContent = "Snooze until";
  const list = document.getElementById("label-list");
  list.innerHTML = options
    .map(o => `<div class="label-item" role="option" tabindex="0" onclick="doSnooze(${o.hours})" onkeydown="if(event.key==='Enter')doSnooze(${o.hours})">${escHtml(o.label)}</div>`)
    .join("");
  document.getElementById("label-modal").style.display = "flex";
}

async function doSnooze(hours) {
  closeModal();
  await action(`/messages/${currentMessage.id}/snooze`, { hours });
  toast(`Snoozed for ${hours >= 24 ? Math.round(hours / 24) + "d" : hours + "h"}`);
  loadNextCard();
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
  container.innerHTML = `
    <div class="discuss-panel">
      <div class="discuss-header">
        <h3>Discuss &amp; Draft</h3>
        <div class="model-toggle">
          <button id="btn-ollama" class="${selectedModel === "ollama" ? "active" : ""}" onclick="setModel('ollama')">Ollama</button>
          <button id="btn-openai" class="${selectedModel === "openai" ? "active" : ""}" onclick="setModel('openai')">OpenAI</button>
          <button id="btn-claude" class="${selectedModel === "claude" ? "active" : ""}" onclick="setModel('claude')">Claude</button>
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
  renderChatMessages();
}

function setModel(model) {
  selectedModel = model;
  document.getElementById("btn-ollama").className = model === "ollama" ? "active" : "";
  document.getElementById("btn-openai").className = model === "openai" ? "active" : "";
  document.getElementById("btn-claude").className = model === "claude" ? "active" : "";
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
      throw new Error(text);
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
  const subject = currentMessage.subject.startsWith("Re:")
    ? currentMessage.subject
    : `Re: ${currentMessage.subject}`;
  const toMatch = currentMessage.sender.match(/<(.+?)>/);
  const to = toMatch ? toMatch[1] : currentMessage.sender;
  try {
    const r = await fetch(`${API}/messages/${currentMessage.id}/draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, to, subject, thread_id: currentMessage.thread_id }),
    });
    if (!r.ok) throw new Error(await r.text());
    toast("Draft saved to Gmail");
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
          <div class="stat-row"><span>Avg per active day</span><strong>${data.avg_per_day}</strong></div>
        </div>
        ${streakHtml}
        <div class="analytics-card full-width">
          <h3>Last 30 days</h3>
          <div class="sparkline">${sparkBars}</div>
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

function showCreatePersona() {
  const area = document.getElementById("persona-form-area");
  if (!area) return;
  area.innerHTML = `
    <div class="inline-form">
      <input type="text" id="persona-name" placeholder="Persona name" />
      <input type="text" id="persona-desc" placeholder="Short description" />
      <textarea id="persona-prompt" placeholder="System prompt..." rows="4"></textarea>
      <div class="form-actions">
        <button class="small-btn" onclick="submitPersona()">Create</button>
        <button class="small-btn secondary" onclick="this.closest('.inline-form').remove()">Cancel</button>
      </div>
    </div>`;
}

async function submitPersona() {
  const name = document.getElementById("persona-name").value.trim();
  const desc = document.getElementById("persona-desc").value.trim();
  const prompt = document.getElementById("persona-prompt").value.trim();
  if (!name || !prompt) { toast("Name and prompt required"); return; }
  try {
    await fetch(`${API}/personas`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description: desc, system_prompt: prompt }),
    });
    toast("Persona created");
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
      let text = `${stats.total} triaged`;
      if (featureEnabled("streaks")) {
        try {
          const sr = await fetch(`${API}/analytics`);
          const ad = await sr.json();
          if (ad.streak?.current_streak > 0) {
            text += ` · ${ad.streak.current_streak}d streak`;
          }
        } catch {}
      }
      el.textContent = text;
    }
  } catch {}
}

// ── Init ───────────────────────────────────────────────────────────────────

document.getElementById("label-modal").addEventListener("click", e => {
  if (e.target === e.currentTarget) closeModal();
});

init();
