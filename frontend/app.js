const API = "";  // same origin

let currentMessage = null;
let labels = [];
let chatHistory = [];
let selectedModel = "openai";  // "ollama" | "openai" | "claude"
let discussOpen = false;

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
  [labels] = await Promise.all([
    fetchLabels(),
    loadNextCard(),
    loadStats(),
  ]);
}

async function fetchLabels() {
  try {
    const r = await fetch(`${API}/labels`);
    return await r.json();
  } catch { return []; }
}

// ── Card rendering ─────────────────────────────────────────────────────────

async function loadNextCard() {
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
    renderCard(data.message);
    // Set iframe srcdoc via DOM to avoid attribute escaping issues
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

function renderCard(msg) {
  const labelBadges = (msg.label_ids || [])
    .filter(id => !["UNREAD","INBOX","CATEGORY_PERSONAL","CATEGORY_UPDATES","CATEGORY_PROMOTIONS","CATEGORY_FORUMS","CATEGORY_SOCIAL"].includes(id))
    .map(id => {
      const found = labels.find(l => l.id === id);
      return `<span class="label-badge">${found ? found.name : id}</span>`;
    }).join("");

  const bodyContent = msg.body_html
    ? `<iframe class="card-body-frame" sandbox="" id="email-frame"></iframe>`
    : `<div class="card-body">${escHtml(msg.body || msg.snippet || "")}</div>`;

  setApp(`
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

// ── Keyboard shortcuts ────────────────────────────────────────────────────

document.addEventListener("keydown", (e) => {
  // Don't trigger shortcuts when typing in inputs
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!currentMessage) return;

  switch (e.key.toLowerCase()) {
    case "a": e.preventDefault(); doArchive(); break;
    case "r": e.preventDefault(); doMarkRead(); break;
    case "l": e.preventDefault(); openLabelModal(); break;
    case "z": e.preventDefault(); openSnoozeMenu(); break;
    case "s": e.preventDefault(); doSkip(); break;
    case "d": e.preventDefault(); openDiscuss(); break;
    case "escape":
      if (document.getElementById("label-modal").style.display !== "none") {
        closeModal();
      } else if (discussOpen) {
        closeDiscuss();
      }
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
    { label: "1 hour",     hours: 1 },
    { label: "3 hours",    hours: 3 },
    { label: "Tomorrow",   hours: 24 },
    { label: "Next week",  hours: 168 },
  ];
  const list = document.getElementById("label-list");
  const modal = document.getElementById("label-modal");
  document.querySelector(".modal h3").textContent = "Snooze until";
  list.innerHTML = options
    .map(o => `<div class="label-item" role="option" tabindex="0" onclick="doSnooze(${o.hours})" onkeydown="if(event.key==='Enter')doSnooze(${o.hours})">${escHtml(o.label)}</div>`)
    .join("");
  modal.style.display = "flex";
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
  // Load smart reply suggestions
  try {
    const r = await fetch(`${API}/messages/${currentMessage.id}/smart-replies`);
    const data = await r.json();
    if (data.replies?.length) {
      renderSmartReplies(data.replies);
    }
  } catch { /* smart replies are optional */ }
  // Focus the chat input after render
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
  // Remove the chips after selection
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

  // Optimistic render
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

    // Extract [DRAFT]...[/DRAFT] from reply and put it in the draft box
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
      body: JSON.stringify({
        body,
        to,
        subject,
        thread_id: currentMessage.thread_id,
      }),
    });
    if (!r.ok) throw new Error(await r.text());
    toast("Draft saved to Gmail");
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
      el.textContent = `${stats.total} emails triaged`;
    }
  } catch { /* stats are optional */ }
}

// Close modal on backdrop click or Escape
document.getElementById("label-modal").addEventListener("click", e => {
  if (e.target === e.currentTarget) closeModal();
});

init();
