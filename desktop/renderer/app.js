/* global live */
"use strict";

const $ = (id) => document.getElementById(id);
const views = ["idle", "live", "ended", "settings", "login"];
let currentView = "idle";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function show(view) {
  for (const v of views) $(`view-${v}`).classList.toggle("hidden", v !== view);
  if (view !== "settings") currentView = view;
}

function setStatus(text, rec = false) {
  $("status").textContent = text;
  $("status").classList.toggle("rec", rec);
}

/** Error text for the Hebrew UI, without Electron's "Error invoking remote method" wrapper. */
function errText(err) {
  const raw = typeof err === "string" ? err : (err && err.message) || String(err);
  return raw.replace(/^Error invoking remote method '[^']+':\s*(\w*Error:\s*)?/, "");
}

function showError(id, err) {
  const el = $(id);
  if (!err) return el.classList.add("hidden");
  el.textContent = errText(err);
  el.classList.remove("hidden");
}

const fmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

// ------------------------------------------------------------------
// Recording one audio channel in standalone webm chunks.
// Silent chunks are dropped so speech-to-text doesn't invent words.
// ------------------------------------------------------------------

const MIME = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
const VOICE_RMS = 0.012; // level that counts as speech
let minVoicedTicks = 5; // at least ~0.5s of speech per chunk
let uploadFn = (payload) => live.uploadAudio(payload);

class ChannelRecorder {
  constructor({ track, speaker, audioCtx, meterEl, chunkMs, sessionStart, onChunk, onDead }) {
    this.track = track;
    this.stream = new MediaStream([track]);
    this.speaker = speaker;
    this.meterEl = meterEl;
    this.chunkMs = chunkMs;
    this.sessionStart = sessionStart;
    this.onChunk = onChunk;
    this.onDead = onDead;
    this.current = null;
    this.dead = false;
    this.lastVoice = Date.now();
    const src = audioCtx.createMediaStreamSource(this.stream);
    this.analyser = audioCtx.createAnalyser();
    this.analyser.fftSize = 1024;
    src.connect(this.analyser);
    this.buf = new Float32Array(this.analyser.fftSize);
    // Headset unplugged, Bluetooth dropped, sleep/resume: the track ends and this channel must be replaced.
    track.addEventListener("ended", () => {
      live.audioLog(`${speaker} track ended (${track.label})`);
      this._die();
    });
    // "mute" here means the device stopped delivering sound (not the call app's mute button).
    track.addEventListener("mute", () => live.audioLog(`${speaker} track muted by the system (${track.label})`));
    track.addEventListener("unmute", () => live.audioLog(`${speaker} track unmuted (${track.label})`));
  }

  start() {
    this.current = this._newRecorder();
    this.cycleTimer = setInterval(() => {
      try {
        const old = this.current;
        this.current = this._newRecorder(); // start the next one first so no words fall in a gap
        if (old && old.rec.state !== "inactive") old.rec.stop();
      } catch (e) {
        console.warn(`${this.speaker} recorder failed`, e);
        this._die();
      }
    }, this.chunkMs);
    this.levelTimer = setInterval(() => {
      this.analyser.getFloatTimeDomainData(this.buf);
      let sum = 0;
      for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
      const rms = Math.sqrt(sum / this.buf.length);
      if (rms > VOICE_RMS) {
        this.lastVoice = Date.now();
        if (this.current) this.current.voiced++;
      }
      this.meterEl.style.width = `${Math.min(100, rms * 600)}%`;
    }, 100);
  }

  _newRecorder() {
    const rec = new MediaRecorder(this.stream, { mimeType: MIME, audioBitsPerSecond: 32000 });
    const state = { rec, parts: [], voiced: 0, t: Date.now() - this.sessionStart };
    rec.ondataavailable = (e) => e.data && e.data.size && state.parts.push(e.data);
    rec.onstop = () => {
      if (state.voiced >= minVoicedTicks && state.parts.length) {
        this.onChunk(new Blob(state.parts, { type: MIME }), state.t, this.speaker);
      }
    };
    rec.start();
    return state;
  }

  _die() {
    if (this.dead) return;
    this.stop();
    this.dead = true;
    if (this.onDead) this.onDead(this);
  }

  /** Stops recording and emits the last partial chunk. */
  stop() {
    clearInterval(this.cycleTimer);
    clearInterval(this.levelTimer);
    this.meterEl.style.width = "0%";
    try {
      if (this.current && this.current.rec.state !== "inactive") this.current.rec.stop();
    } catch {
      // the stream is already gone
    }
    this.current = null;
  }
}

// ------------------------------------------------------------------
// Session
// ------------------------------------------------------------------

let cfg = null;
let sess = null; // the current call (see startSession)
// Calls whose final version is still being built. They finish in the background, so the next call can start right away.
const finishing = new Set();
const syncBusy = () => live.setBusy(finishing.size > 0);
let starting = false;

// ------------------------------------------------------------------
// The client field: type to search the CRM's clients and pick one, or keep a free name.
// Without a CRM (not set up on the server, an older server, no network) it is a plain text field.
// ------------------------------------------------------------------

const CLIENTS_SHOWN = 40;
const crm = {
  clients: [], // [{ id, name, contact, phone }]
  available: false,
  picked: null, // the CRM client the call will belong to
  why: "", // one quiet line under the field: why this client is selected
  auto: false, // picked for the salesperson from the calendar, not by hand
  loading: null,
  loadedAt: 0,
  matches: [],
  active: -1,
  open: false,
};

function meetingNote(client, meeting) {
  const start = meeting && meeting.start ? new Date(meeting.start) : null;
  const time = start && !Number.isNaN(start.getTime()) ? start.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }) : "";
  return time ? `לפי היומן: פגישה עם ${client.name} ב-${time}` : `לפי היומן: פגישה עם ${client.name} עכשיו`;
}

function renderClientNote() {
  const input = $("client-name");
  const note = $("client-note");
  const text = input.value.trim();
  let line = "";
  if (crm.picked) line = crm.why || `לקוח מה-CRM${crm.picked.contact ? ` · איש קשר: ${crm.picked.contact}` : ""}`;
  else if (text && crm.available && crm.clients.length) line = "השם הזה לא נבחר מה-CRM, אז השיחה לא תיקשר לכרטיס לקוח.";
  note.textContent = line;
  note.classList.toggle("hidden", !line);
  $("client-clear").classList.toggle("hidden", !input.value);
}

function closeClientList() {
  crm.open = false;
  crm.active = -1;
  $("client-list").classList.add("hidden");
  const input = $("client-name");
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
}

function setActiveClient(i) {
  crm.active = i;
  const items = $("client-list").querySelectorAll("li[role=option]");
  items.forEach((li, j) => {
    li.classList.toggle("active", j === i);
    li.setAttribute("aria-selected", j === i ? "true" : "false");
  });
  const input = $("client-name");
  if (i >= 0 && items[i]) {
    input.setAttribute("aria-activedescendant", items[i].id);
    items[i].scrollIntoView({ block: "nearest" });
  } else {
    input.removeAttribute("aria-activedescendant");
  }
}

/** Shows the clients that match what is typed (by company name or contact). `all` ignores the text. */
function openClientList(all) {
  const input = $("client-name");
  const q = all ? "" : input.value.trim().toLowerCase();
  const found = q
    ? crm.clients.filter((c) => c.name.toLowerCase().includes(q) || (c.contact || "").toLowerCase().includes(q))
    : crm.clients;
  crm.matches = found.slice(0, CLIENTS_SHOWN);
  const ul = $("client-list");
  ul.innerHTML = "";
  if (!crm.matches.length) return closeClientList();
  crm.matches.forEach((c, i) => {
    const li = document.createElement("li");
    li.id = `client-opt-${i}`;
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", "false");
    const name = document.createElement("div");
    name.className = "c-name";
    name.textContent = c.name;
    li.append(name);
    const sub = [c.contact, c.phone].filter(Boolean).join(" · ");
    if (sub) {
      const el = document.createElement("div");
      el.className = "c-sub";
      el.textContent = sub;
      li.append(el);
    }
    li.addEventListener("mousedown", (e) => e.preventDefault()); // keep the focus in the field
    li.addEventListener("click", () => pickClient(c, ""));
    ul.append(li);
  });
  if (found.length > crm.matches.length) {
    const li = document.createElement("li");
    li.className = "more";
    li.textContent = `ועוד ${found.length - crm.matches.length}. הקלד כדי לצמצם.`;
    ul.append(li);
  }
  crm.open = true;
  ul.classList.remove("hidden");
  input.setAttribute("aria-expanded", "true");
  // While typing, the first match is ready for Enter; an untouched list waits for the arrows.
  setActiveClient(q ? 0 : -1);
}

function pickClient(client, why, auto = false) {
  crm.picked = client;
  crm.why = why;
  crm.auto = auto;
  $("client-name").value = client.name;
  closeClientList();
  renderClientNote();
}

function clearClient() {
  crm.picked = null;
  crm.why = "";
  crm.auto = false;
  $("client-name").value = "";
  closeClientList();
  renderClientNote();
}

/** Fetches the CRM's clients and the client the calendar says we are meeting now. Never throws. */
function loadClients() {
  if (crm.loading) return crm.loading;
  crm.loading = (async () => {
    try {
      const conf = await live.getConfig();
      if (!conf.serverUrl) return;
      const email = String(conf.salesEmail || "").trim();
      const data = await live.api("GET", `/api/crm/clients?salesEmail=${encodeURIComponent(email)}`, undefined, 9000);
      crm.available = !!data.available;
      crm.clients = Array.isArray(data.clients) ? data.clients.filter((c) => c && c.id && c.name) : [];
      crm.loadedAt = Date.now();
      // The calendar's client goes in only while the field is still the app's to fill:
      // empty, or holding an earlier suggestion the salesperson has not touched.
      const untouched = !$("client-name").value.trim() || (crm.picked && crm.auto);
      if (currentView === "idle" && (!sess || sess.ended) && untouched) {
        const s = data.suggested;
        const client = s && crm.clients.find((c) => c.id === s.clientId);
        if (client) pickClient(client, meetingNote(client, s.meeting), true);
        else if (crm.picked && crm.auto) clearClient();
      }
    } catch {
      // No CRM behind this server, or no network: the field stays a plain name field.
      crm.available = false;
      crm.clients = [];
    } finally {
      crm.loading = null;
      renderClientNote();
    }
  })();
  return crm.loading;
}

function onClientInput() {
  const input = $("client-name");
  if (crm.picked && input.value !== crm.picked.name) {
    crm.picked = null;
    crm.why = "";
  }
  crm.auto = false;
  openClientList(false);
  renderClientNote();
}

function onClientKey(e) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    if (!crm.clients.length) return;
    e.preventDefault();
    if (!crm.open) {
      openClientList(!!crm.picked);
      if (crm.open) setActiveClient(e.key === "ArrowDown" ? 0 : crm.matches.length - 1);
      return;
    }
    const n = crm.matches.length;
    setActiveClient(e.key === "ArrowDown" ? (crm.active + 1) % n : (crm.active - 1 + n) % n);
  } else if (e.key === "Enter") {
    if (crm.open && crm.active >= 0) {
      e.preventDefault();
      pickClient(crm.matches[crm.active], "");
    } else if (!$("btn-start").disabled) {
      closeClientList();
      startSession();
    }
  } else if (e.key === "Escape" && crm.open) {
    e.preventDefault();
    closeClientList();
  }
}

async function captureMic() {
  // autoGainControl stays off: the call app (Zoom/Teams/Meet) owns the mic level, we only listen.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
  });
  const track = stream.getAudioTracks()[0];
  live.audioLog(`mic opened: ${track ? track.label : "no track"}`);
  return stream;
}

// ----- the salesperson's mic: warn when Windows has it muted or turned all the way down -----

function micSilentText(level) {
  if (!level) return "";
  for (const l of [level.comms, level.console]) {
    if (!l || l.volume < 0) continue;
    if (l.muted) return "המיקרופון שלך מושתק.";
    if (l.volume < 10) return `עוצמת המיקרופון שלך ירדה ל-${l.volume}%.`;
  }
  return "";
}

function showMicLevel(level) {
  const text = micSilentText(level);
  const box = $("mic-muted");
  if (!text || !sess || sess.ended) return box.classList.add("hidden");
  $("mic-muted-text").innerHTML = "";
  const b = document.createElement("b");
  b.textContent = text;
  $("mic-muted-text").append(b, " יכול להיות שהלקוח לא שומע אותך. צריך להעלות את העוצמה או לבטל את ההשתקה בהגדרות הקול.");
  box.classList.remove("hidden");
}

navigator.mediaDevices.addEventListener("devicechange", async () => {
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const mics = devs.filter((d) => d.kind === "audioinput").map((d) => d.label || d.deviceId.slice(0, 8));
    live.audioLog(`devices changed, microphones: ${mics.join(" | ")}`);
  } catch {
    // only for the log
  }
});

/** Computer sound = the client (Zoom / Meet / Teams output). Returns null if it can't be captured. */
async function captureLoopback() {
  try {
    const loop = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: { frameRate: 1 } });
    loop.getVideoTracks().forEach((t) => (t.enabled = false));
    if (!loop.getAudioTracks().length) {
      loop.getTracks().forEach((t) => t.stop());
      live.audioLog("computer sound: no audio track");
      return null;
    }
    live.audioLog("computer sound opened");
    return loop;
  } catch (e) {
    console.warn("loopback capture failed", e);
    return null;
  }
}

function addRecorder(s, stream, speaker) {
  const rec = new ChannelRecorder({
    track: stream.getAudioTracks()[0],
    speaker,
    audioCtx: s.audioCtx,
    meterEl: $(speaker === "client" ? "lvl-client" : "lvl-sales"),
    chunkMs: s.chunkMs,
    sessionStart: s.start,
    onChunk: (blob, t, who) => uploadChunk(s, blob, t, who),
    onDead: (r) => onChannelDead(s, r),
  });
  s.streams.push(stream);
  s.recorders.push(rec);
  rec.start();
  return rec;
}

async function startSession() {
  if (starting || (sess && !sess.ended)) return;
  starting = true;
  showError("idle-error", null);
  $("btn-start").disabled = true;
  setStatus("מתחבר לשרת…");
  let mic = null;
  let loop = null;
  try {
    cfg = await live.getConfig();
    if (!cfg.serverUrl) throw new Error("צריך להגדיר כתובת שרת (⚙ הגדרות).");

    mic = await captureMic(); // the salesperson
    loop = await captureLoopback(); // the client
    // Started from the "you are on a call" notification: the calendar's client may still be on its way.
    if (crm.loading && !crm.picked && !$("client-name").value.trim()) await Promise.race([crm.loading, sleep(3000)]);
    closeClientList();
    const picked = crm.picked;
    const clientName = picked ? picked.name : $("client-name").value.trim();
    if (forms.loading) await Promise.race([forms.loading, sleep(3000)]);
    const created = await live.api("POST", "/api/sessions", {
      templateId: pickedFormId(),
      clientName,
      crmClientId: picked ? picked.id : undefined,
      salesEmail: String(cfg.salesEmail || "").trim() || undefined,
    });

    const start = Date.now();
    const s = {
      id: created.id,
      publicUrl: created.publicUrl,
      editUrl: created.editUrl || "", // empty on a server from before editing existed
      kind: created.kind === "form" ? "form" : "workplan",
      formName: created.formName || "",
      start,
      audioCtx: new AudioContext(),
      chunkMs: Math.max(8, Number(cfg.chunkSeconds) || 20) * 1000,
      streams: [],
      recorders: [],
      inflight: new Set(), // upload promises still running
      waiting: 0, // chunks waiting to be resent
      lastAnalyze: Date.now(),
      analyzing: false,
      rerunAfter: false,
      ended: false,
      finalizing: false,
    };
    sess = s;
    live.saveHistory({
      id: s.id,
      publicUrl: s.publicUrl,
      editUrl: s.editUrl,
      clientName: created.clientName || clientName,
      crmClientId: picked ? picked.id : undefined,
      kind: s.kind,
      formName: s.formName || undefined,
      startedAt: start,
    });
    addRecorder(s, mic, "sales");
    if (loop) addRecorder(s, loop, "client");
    mic = loop = null; // owned by the session now

    // Fresh screen for this call.
    showError("live-error", null);
    $("loopback-warn").classList.toggle("hidden", s.recorders.length === 2);
    $("device-warn").classList.add("hidden");
    $("mic-muted").classList.add("hidden");
    $("call-ended-banner").classList.add("hidden");
    $("note-status").classList.add("hidden");
    $("btn-end").disabled = false; // the previous call may still be finishing in the background
    $("timer").textContent = "00:00";
    $("next-update").textContent = "";
    updateQueueInfo(s);
    $("public-url").textContent = s.publicUrl;
    $("link-label").textContent = `הקישור ל${noun(s).slice(1)} (הועתק ללוח)`;
    $("note").placeholder = `תיקון או מיקוד ל${noun(s).slice(1)}…`;
    // A form: the private panel asks for what is still missing; there is no ROI to show.
    $("ins-roi-group").classList.toggle("hidden", s.kind === "form");
    $("ins-risks-title").textContent = s.kind === "form" ? "לא ברור או סותר, כדאי לוודא" : "סיכונים ודברים לא לפתח";
    const shownName = created.clientName || clientName;
    $("live-client").textContent = shownName ? `לקוח: ${shownName}${picked ? " · מקושר לכרטיס ב-CRM" : ""}` : "";
    $("live-client").classList.toggle("hidden", !shownName);
    $("transcript").innerHTML = "";
    resetInsights();

    await live.setRecording(true);
    await live.copy(s.publicUrl);
    show("live");
    setStatus("מקשיב לשיחה", true);
    live.getMicLevel().then(showMicLevel).catch(() => {});
    s.ticker = setInterval(tick, 1000);
  } catch (e) {
    console.error(e);
    [mic, loop].forEach((st) => st && st.getTracks().forEach((t) => t.stop()));
    const msg =
      e && e.name === "NotAllowedError"
        ? "אין הרשאה למיקרופון. צריך לאשר גישה למיקרופון בהגדרות הפרטיות של Windows."
        : errText(e);
    showError("idle-error", msg);
    setStatus("מוכן");
  } finally {
    starting = false;
    $("btn-start").disabled = false;
  }
}

/** A channel's device went away: show it, and keep trying to get it back while the call is on. */
async function onChannelDead(s, rec) {
  if (s.ended) return;
  s.recorders = s.recorders.filter((r) => r !== rec);
  const who = rec.speaker === "client" ? "סאונד המחשב (הלקוח)" : "המיקרופון";
  const warn = $("device-warn");
  warn.innerHTML = `<div><b>${who} התנתק.</b> מנסה להתחבר מחדש…</div>`;
  warn.classList.remove("hidden");
  for (let attempt = 0; !s.ended; attempt++) {
    await sleep(attempt === 0 ? 1500 : 5000);
    if (s.ended) return;
    try {
      const stream = rec.speaker === "client" ? await captureLoopback() : await captureMic();
      if (!stream) continue;
      if (s.ended) return stream.getTracks().forEach((t) => t.stop());
      addRecorder(s, stream, rec.speaker);
      warn.classList.add("hidden");
      if (rec.speaker === "client") $("loopback-warn").classList.add("hidden");
      return;
    } catch (e) {
      console.warn("reconnect failed", e);
    }
  }
}

async function retryLoopback() {
  const s = sess;
  if (!s || s.ended) return;
  $("btn-loopback-retry").disabled = true;
  try {
    const loop = await captureLoopback();
    if (loop && !s.ended && !s.recorders.some((r) => r.speaker === "client")) {
      addRecorder(s, loop, "client");
      $("loopback-warn").classList.add("hidden");
    } else if (loop) {
      loop.getTracks().forEach((t) => t.stop());
    }
  } finally {
    $("btn-loopback-retry").disabled = false;
  }
}

// ----- uploads: retried with backoff so a Wi-Fi blip doesn't lose the client's words -----

const RETRY_DELAYS = [2000, 5000, 10000, 15000, 15000, 15000, 15000, 15000];

function updateQueueInfo(s) {
  const el = $("queue-info");
  if (s !== sess) return;
  el.textContent = s.waiting ? `${s.waiting} קטעים ממתינים לשליחה (אין חיבור יציב)` : "";
  el.classList.toggle("hidden", !s.waiting);
}

function uploadChunk(s, blob, t, speaker) {
  const p = (async () => {
    const buffer = await blob.arrayBuffer();
    let waitingCounted = false;
    try {
      for (let attempt = 0; ; attempt++) {
        let res;
        try {
          res = await uploadFn({ sessionId: s.id, speaker, t, buffer, mime: blob.type });
        } catch (e) {
          res = { ok: false, status: 0, error: errText(e) };
        }
        if (res.ok !== false) {
          if (res.text && s === sess) addSegment(speaker, res.text);
          if (s === sess) showError("live-error", null);
          return;
        }
        const retryable = !res.status || res.status >= 500 || res.status === 408 || res.status === 429;
        if (!retryable || attempt >= RETRY_DELAYS.length) {
          if (s === sess) showError("live-error", `קטע מהשיחה לא תומלל: ${res.error}`);
          return;
        }
        if (!waitingCounted) {
          waitingCounted = true;
          s.waiting++;
          updateQueueInfo(s);
        }
        await sleep(RETRY_DELAYS[attempt]);
      }
    } finally {
      if (waitingCounted) {
        s.waiting--;
        updateQueueInfo(s);
      }
    }
  })();
  s.inflight.add(p);
  p.finally(() => s.inflight.delete(p));
}

function addSegment(speaker, text) {
  const box = $("transcript");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const div = document.createElement("div");
  div.className = `seg ${speaker}`;
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = speaker === "client" ? "לקוח:" : "אני:";
  div.append(who, document.createTextNode(text));
  box.append(div);
  if (atBottom) box.scrollTop = box.scrollHeight;
}

function tick() {
  const s = sess;
  if (!s || s.ended) return;
  $("timer").textContent = fmt(Date.now() - s.start);
  const every = Math.max(30, Number(cfg.analyzeEverySeconds) || 120) * 1000;
  const left = every - (Date.now() - s.lastAnalyze);
  if (s.analyzing) $("next-update").textContent = `ה-AI מעדכן את ${noun(s)}…`;
  else $("next-update").textContent = `עדכון הבא בעוד ${fmt(left)}`;
  if (left <= 0 && !s.analyzing) runAnalyze(false);
}

async function runAnalyze(force) {
  const s = sess;
  if (!s || s.ended) return;
  if (s.analyzing) {
    // A note or "update now" while an update runs: do one more pass right after it.
    if (force) s.rerunAfter = true;
    return;
  }
  s.analyzing = true;
  s.lastAnalyze = Date.now();
  $("btn-update").disabled = true;
  let busy = false;
  try {
    const res = await live.api("POST", `/api/sessions/${s.id}/analyze`, { force: !!force });
    if (s !== sess) return;
    if (res.insights) renderInsights(res.insights, res.progress);
    rememberPlanName(s, res.plan);
    busy = res.status === 409;
    if (res.error) showError("live-error", `עדכון ${noun(s)} נכשל: ${res.error}`);
    else if (!busy) showError("live-error", null);
  } catch (e) {
    if (s === sess) showError("live-error", `עדכון ${noun(s)} נכשל: ${errText(e)}`);
  } finally {
    s.analyzing = false;
    s.lastAnalyze = Date.now();
    if (s === sess) $("btn-update").disabled = false;
    if (s === sess && !s.ended) {
      $("note-status").classList.add("hidden");
      if (s.rerunAfter || (busy && force)) {
        s.rerunAfter = false;
        setTimeout(() => runAnalyze(true), busy ? 10000 : 0);
      }
    }
  }
}

async function sendNote() {
  const s = sess;
  const text = $("note").value.trim();
  if (!text || !s || s.ended) return;
  $("btn-note").disabled = true;
  try {
    await live.api("POST", `/api/sessions/${s.id}/note`, { text });
    $("note").value = "";
    const ns = $("note-status");
    ns.textContent = s.analyzing ? "ההערה תיכנס בעדכון שמיד אחרי העדכון הנוכחי" : `ההערה נשלחה, מעדכן את ${noun(s)}…`;
    ns.classList.remove("hidden");
    runAnalyze(true);
  } catch (e) {
    showError("live-error", errText(e));
  } finally {
    $("btn-note").disabled = false;
  }
}

/** Ends the current call. Returns a promise that settles when the final version is done (also on repeat calls). */
function endSession() {
  const s = sess;
  if (!s) return Promise.resolve();
  if (s.ended) return s.endPromise || Promise.resolve();
  s.ended = true;
  s.endPromise = finishCall(s);
  return s.endPromise;
}

async function finishCall(s) {
  s.finalizing = true;
  finishing.add(s);
  syncBusy();
  clearInterval(s.ticker);
  $("btn-end").disabled = true;
  s.recorders.forEach((r) => r.stop());
  $("mic-muted").classList.add("hidden");
  setStatus("מסיים…");
  $("ended-url").textContent = s.publicUrl;
  $("ended-msg").textContent = `מתמלל את הדקות האחרונות ומכין את הגרסה הסופית של ${noun(s)}… אפשר כבר להתחיל שיחה חדשה, זה ימשיך ברקע.`;
  $("btn-retry-final").classList.add("hidden");
  show("ended");

  await sleep(400); // let the last chunks fire onstop
  cleanupStreams(s); // the recorders are done with the mic and the computer sound
  // Leave the tray's "recording" alone when the next call is already on.
  if (!sess || sess === s || sess.ended) await live.setRecording(false);

  try {
    // Give queued uploads up to 90s to get through.
    await Promise.race([Promise.allSettled([...s.inflight]), sleep(90000)]);
    // An update may still be running; the final pass needs the lock, so wait for it (up to 5 minutes).
    for (let i = 0; i < 300 && s.analyzing; i++) await sleep(1000);
    live.saveHistory({ id: s.id, endedAt: Date.now() });
    await finalizeSession(s);
  } finally {
    s.finalizing = false;
    finishing.delete(s);
    syncBusy();
    if (s === sess) {
      setStatus("מוכן");
      $("btn-end").disabled = false;
    } else if (currentView === "idle") {
      renderHistory();
    }
  }
}

/** Asks the server for the final version, waiting while another update holds the lock. */
async function finalizeSession(s) {
  // The salesperson may have moved on to the next call: then the end screen belongs to that one.
  const here = () => s === sess;
  const msg = { set textContent(t) { if (here()) $("ended-msg").textContent = t; } };
  const offerRetry = () => here() && $("btn-retry-final").classList.remove("hidden");
  const deadline = Date.now() + 5 * 60 * 1000;
  let errors = 0;
  for (;;) {
    let res;
    try {
      res = await live.api("POST", `/api/sessions/${s.id}/analyze`, { final: true });
    } catch (e) {
      res = { error: errText(e) };
    }
    if (res.status === 409 || res.busy) {
      if (Date.now() < deadline) {
        msg.textContent = "ה-AI מסיים עדכון קודם, ואז יכין את הגרסה הסופית…";
        await sleep(5000);
        continue;
      }
      msg.textContent = "הגרסה הסופית עדיין בעבודה. הקישור יתעדכן לבד, ואפשר לנסות שוב.";
      offerRetry();
      return;
    }
    if (res.error) {
      // A temporary server or network problem: try a few more times before asking the salesperson.
      if (errors++ < 3 && Date.now() < deadline && !/להתחבר|לא נמצאה/.test(res.error)) {
        msg.textContent = "תקלה זמנית, מנסה שוב ליצור את הגרסה הסופית…";
        await sleep(10000);
        continue;
      }
      const reason = res.error.replace(/[,.]?\s*(מנסה שוב|בודק שוב בעוד רגע)\.?/, "");
      msg.textContent = `הגרסה הסופית לא נוצרה (${reason}). הקישור מציג את הגרסה האחרונה.`;
      offerRetry();
      return;
    }
    if (!res.plan) {
      msg.textContent =
        s.kind === "form"
          ? "לא נקלט מספיק דיבור כדי למלא את הטופס. כדאי לבדוק את המיקרופון ואת הקליטה של הלקוח."
          : "לא נקלט מספיק דיבור עסקי כדי לבנות תוכנית. כדאי לבדוק את המיקרופון ואת הקליטה של הלקוח.";
      return;
    }
    if (res.insights && here()) renderInsights(res.insights, res.progress);
    rememberPlanName(s, res.plan);
    live.saveHistory({ id: s.id, final: true });
    msg.textContent =
      s.kind === "form"
        ? `הגרסה הסופית מוכנה${res.progress ? ` (מולאו ${res.progress.filled} מתוך ${res.progress.total} שדות)` : ""}. זה הקישור לטופס המלא.`
        : "הגרסה הסופית מוכנה. זה הקישור לתוכנית, גם בשביל המתכנת.";
    return;
  }
}

function retryFinal() {
  const s = sess;
  if (!s || s.finalizing) return;
  s.endPromise = (async () => {
    s.finalizing = true;
    finishing.add(s);
    syncBusy();
    $("btn-retry-final").classList.add("hidden");
    $("ended-msg").textContent = "מנסה שוב ליצור את הגרסה הסופית…";
    try {
      await finalizeSession(s);
    } finally {
      s.finalizing = false;
      finishing.delete(s);
      syncBusy();
    }
  })();
}

function cleanupStreams(s) {
  if (!s) return;
  for (const st of s.streams) st.getTracks().forEach((t) => t.stop());
  s.streams = [];
  if (s.audioCtx && s.audioCtx.state !== "closed") s.audioCtx.close();
}

// ------------------------------------------------------------------
// Private insights panel
// ------------------------------------------------------------------

function fillList(id, items) {
  const ul = $(id);
  ul.innerHTML = "";
  for (const text of items || []) {
    const li = document.createElement("li");
    li.textContent = text;
    ul.append(li);
  }
  if (!ul.children.length) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = "—";
    ul.append(li);
  }
}

function renderInsights(ins, progress) {
  fillList("ins-questions", ins.questions);
  fillList("ins-roi", ins.roi);
  fillList("ins-risks", ins.risks);
  // A form shows how much of it is filled; the work plan shows how sure the AI is.
  const label = progress
    ? `מולאו ${progress.filled} מתוך ${progress.total} שדות`
    : { low: "ביטחון נמוך", medium: "ביטחון בינוני", high: "ביטחון גבוה" }[ins.confidence] || "";
  $("confidence").textContent = label ? `· ${label}` : "";
}

function resetInsights() {
  $("ins-questions").innerHTML = '<li class="muted">יופיע אחרי העדכון הראשון</li>';
  $("ins-roi").innerHTML = "";
  $("ins-risks").innerHTML = "";
  $("confidence").textContent = "";
}

// ------------------------------------------------------------------
// Recent calls (kept on this computer, so a lost link is one click away)
// ------------------------------------------------------------------

const HISTORY_SHOWN = 8;
let historyAll = false;
const historyChecked = new Set(); // calls whose name/status were refreshed from the server this run

function rememberPlanName(s, plan) {
  const name = plan && plan.clientName && String(plan.clientName).trim();
  if (name && name !== s.planName) {
    s.planName = name;
    live.saveHistory({ id: s.id, planName: name });
  }
}

const historyName = (h) => h.clientName || h.planName || "לקוח ללא שם";

/**
 * Opens the edit page of a call in the browser. Calls saved before editing existed have no edit link
 * yet: the server makes one the first time it is asked, and it is kept with the call from then on.
 */
async function openEdit(entry, btn) {
  let url = entry.editUrl;
  if (!url) {
    const label = btn.textContent;
    btn.disabled = true;
    try {
      const data = await live.api("GET", `/api/sessions/${entry.id}`, undefined, 20000);
      url = data.editUrl || "";
      if (url) {
        entry.editUrl = url;
        await live.saveHistory({ id: entry.id, editUrl: url });
      }
    } catch {
      url = "";
    } finally {
      btn.disabled = false;
    }
    if (!url) {
      btn.textContent = "לא זמין כרגע";
      setTimeout(() => (btn.textContent = label), 2000);
      return;
    }
  }
  live.openExternal(url);
}

/** Saves the call's document to the Downloads folder as a PDF; the button tells how it went. */
async function savePdf(entry, btn) {
  btn.disabled = true;
  btn.textContent = "מכין PDF…";
  const res = await live.savePdf(entry.id).catch(() => ({ ok: false }));
  btn.disabled = false;
  btn.textContent = res.ok ? "נשמר בהורדות ✓" : "ההורדה נכשלה";
  setTimeout(() => (btn.textContent = PDF_LABEL), 2500);
}
const PDF_LABEL = "הורד PDF";

function historyMeta(h) {
  const d = new Date(h.startedAt);
  const day = d.toLocaleDateString("he-IL", { weekday: "short", day: "numeric", month: "numeric" });
  const time = d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
  const parts = [`${day} · ${time}`];
  if (h.endedAt && h.endedAt > h.startedAt) parts.push(`${Math.max(1, Math.round((h.endedAt - h.startedAt) / 60000))} דק'`);
  return parts.join(" · ");
}

async function renderHistory() {
  let list = [];
  try {
    list = await live.listHistory();
  } catch {
    list = [];
  }
  const panel = $("history-panel");
  panel.classList.toggle("hidden", !list.length);
  if (!list.length) return;

  const search = $("history-search");
  search.classList.toggle("hidden", list.length <= HISTORY_SHOWN);
  const q = search.value.trim().toLowerCase();
  const matches = q ? list.filter((h) => historyName(h).toLowerCase().includes(q)) : list;
  const shown = historyAll || q ? matches : matches.slice(0, HISTORY_SHOWN);

  const ul = $("history-list");
  ul.innerHTML = "";
  for (const h of shown) {
    const li = document.createElement("li");
    const text = document.createElement("div");
    text.className = "h-text";
    const name = document.createElement("div");
    name.className = "h-name";
    name.textContent = historyName(h);
    name.title = h.publicUrl;
    const meta = document.createElement("div");
    meta.className = "h-meta";
    meta.textContent = historyMeta(h);
    text.append(name, meta);

    const open = document.createElement("button");
    open.textContent = "פתח";
    open.addEventListener("click", () => live.openExternal(h.publicUrl));
    const copy = document.createElement("button");
    copy.textContent = "העתק קישור";
    copy.addEventListener("click", async () => {
      await live.copy(h.publicUrl);
      copy.textContent = "הועתק ✓";
      setTimeout(() => (copy.textContent = "העתק קישור"), 1500);
    });
    const edit = document.createElement("button");
    edit.textContent = "עריכה";
    edit.addEventListener("click", () => openEdit(h, edit));
    const pdf = document.createElement("button");
    pdf.textContent = PDF_LABEL;
    pdf.addEventListener("click", () => savePdf(h, pdf));
    li.append(text, open, pdf, copy, edit);
    ul.append(li);
  }
  if (!shown.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "לא נמצאה שיחה בשם הזה";
    ul.append(li);
  }
  $("btn-history-more").classList.toggle("hidden", historyAll || !!q || matches.length <= HISTORY_SHOWN);

  refreshHistoryNames(list.slice(0, 20));
}

/** The client's name is often learned during the call; pick it up from the server for calls listed without one. */
async function refreshHistoryNames(list) {
  const todo = list.filter((h) => !historyChecked.has(h.id) && (!h.planName || !h.final));
  if (!todo.length) return;
  todo.forEach((h) => historyChecked.add(h.id));
  let changed = false;
  await Promise.all(
    todo.map(async (h) => {
      try {
        const data = await live.api("GET", `/api/live/${h.id}`);
        const planName = (data.plan && data.plan.clientName) || data.clientName || "";
        const final = data.status === "ended" && !!(data.plan || (data.values && Object.keys(data.values).length));
        if ((planName && planName !== h.planName) || (final && !h.final)) {
          await live.saveHistory({ id: h.id, planName, final: final || undefined });
          changed = true;
        }
      } catch {
        // offline, or the call expired on the server; keep what we have
      }
    }),
  );
  if (changed && currentView === "idle") renderHistory();
}

// ------------------------------------------------------------------
// Settings
// ------------------------------------------------------------------

async function openSettings() {
  cfg = await live.getConfig();
  $("cfg-server").value = cfg.serverUrl || "";
  renderAccount();
  $("cfg-email").value = cfg.salesEmail || "";
  $("cfg-every").value = cfg.analyzeEverySeconds || 120;
  $("cfg-mic").checked = !!cfg.micAlerts;
  $("cfg-login").checked = !!cfg.openAtLogin;
  $("version").textContent = `גרסה ${await live.version()} · מתעדכנת אוטומטית`;
  show("settings");
}

async function saveSettings() {
  cfg = await live.setConfig({
    serverUrl: $("cfg-server").value.trim().replace(/\/+$/, ""),
    salesEmail: $("cfg-email").value.trim(),
    analyzeEverySeconds: Math.min(900, Math.max(30, Number($("cfg-every").value) || 120)),
    micAlerts: $("cfg-mic").checked,
    openAtLogin: $("cfg-login").checked,
  });
  show(currentView);
  if (currentView === "idle") {
    loadClients(); // a new server or email changes what the CRM answers
    loadForms();
  }
}

// ------------------------------------------------------------------
// Signing in: a username and password from the admin. Apps installed with the old shared code keep it.
// ------------------------------------------------------------------

/** "Signed in as dana · ICON" in the settings, with the matching button. */
function renderAccount() {
  const line = $("account-line");
  const btn = $("btn-logout");
  if (cfg.userName) {
    // <bdi> keeps a Latin username and a Hebrew organization name in the right order.
    const bdi = (t) => Object.assign(document.createElement("bdi"), { textContent: t });
    line.replaceChildren("מחובר בתור ", bdi(cfg.userName), ...(cfg.orgName ? [" · ", bdi(cfg.orgName)] : []));
    btn.textContent = "התנתק";
  } else if (cfg.appToken) {
    line.textContent = "מחובר עם קוד גישה";
    btn.textContent = "התחבר עם שם משתמש";
  } else {
    line.textContent = "לא מחובר";
    btn.textContent = "התחבר";
  }
  btn.disabled = !!sess && !sess.ended;
  btn.title = btn.disabled ? "אפשר להתנתק אחרי שהשיחה מסתיימת" : "";
}

function showLogin(message) {
  $("login-server").value = cfg.serverUrl || "";
  $("login-more").classList.toggle("hidden", !!cfg.serverUrl);
  showError("login-error", message || null);
  show("login");
  (($("login-user").value ? $("login-pass") : $("login-user")) || {}).focus();
}

async function login() {
  const username = $("login-user").value.trim();
  const password = $("login-pass").value;
  if (!username || !password) return showError("login-error", "צריך שם משתמש וסיסמה.");
  const btn = $("btn-login");
  btn.disabled = true;
  btn.textContent = "מתחבר…";
  showError("login-error", null);
  try {
    const server = $("login-server").value.trim().replace(/\/+$/, "");
    if (server && server !== cfg.serverUrl) cfg = await live.setConfig({ serverUrl: server });
    if (!cfg.serverUrl) throw new Error("חסרה כתובת השרת.");
    const r = await live.api("POST", "/api/auth/login", { username, password }, 20000);
    if (!r.token) throw new Error("השרת לא מכיר התחברות עם שם משתמש. פנו למנהל.");
    cfg = await live.setConfig({ appToken: r.token, userName: r.username, orgName: r.orgName || "" });
    $("login-pass").value = "";
    clearClient();
    show("idle");
    renderHistory();
    loadClients();
    forms.loading = null;
    loadForms();
    takeCrmLaunch(); // the CRM's link opened the app before signing in
  } catch (e) {
    showError("login-error", e);
  } finally {
    btn.disabled = false;
    btn.textContent = "התחבר";
  }
}

async function logout() {
  if (sess && !sess.ended) return;
  if (cfg.userName) {
    try {
      await live.api("POST", "/api/auth/logout", {}, 8000);
    } catch {
      // Offline: the token stays valid on the server until the admin changes the password. Nothing else to do.
    }
  }
  cfg = await live.setConfig({ appToken: "", userName: "", orgName: "" });
  forms.list = [];
  forms.supported = false;
  renderForms();
  $("login-user").value = "";
  showLogin();
}

/** On start: still signed in? A deleted user or a new password lands on the sign-in screen. An older server has no /api/auth/me. */
async function checkSignIn() {
  try {
    const me = await live.api("GET", "/api/auth/me", undefined, 9000);
    if (me.orgName && me.orgName !== cfg.orgName) cfg = await live.setConfig({ orgName: me.orgName });
  } catch (e) {
    if (/להתחבר/.test(errText(e)) && !sess && currentView === "idle") {
      if (cfg.userName) $("login-user").value = cfg.userName;
      showLogin("החיבור פג. התחברו שוב.");
    }
  }
}

// ------------------------------------------------------------------
// What the call fills: the organization's forms (servers from before forms have none: the work plan, as always)
// ------------------------------------------------------------------

const forms = { list: [], defaultId: null, loading: null };
const FORM_KEY = "pickedForm";

/** What the call is filling, in the app's sentences. */
const noun = (s) => (s && s.kind === "form" ? "הטופס" : "התוכנית");

function pickedFormId() {
  const sel = $("form-pick");
  if (forms.list.length > 1) return sel.value || undefined;
  return forms.list[0] ? forms.list[0].id : undefined;
}

function renderForms() {
  const field = $("form-field");
  field.classList.toggle("hidden", !forms.list.length && !forms.supported);
  const sel = $("form-pick");
  const one = $("form-one");
  const many = forms.list.length > 1;
  sel.classList.toggle("hidden", !many);
  one.classList.toggle("hidden", many);
  one.textContent = forms.list[0] ? forms.list[0].name : "עוד אין טופס. העלו אחד ב\"ניהול טפסים\".";
  if (!many) return;
  const keep = sel.value || localStorage.getItem(FORM_KEY);
  sel.innerHTML = "";
  for (const f of forms.list) {
    const o = document.createElement("option");
    o.value = f.id;
    o.textContent = f.isDefault ? `${f.name} (ברירת מחדל)` : f.name;
    sel.append(o);
  }
  sel.value = forms.list.some((f) => f.id === keep) ? keep : forms.defaultId || forms.list[0].id;
}

/** The forms this organization can fill. An older server has none, and the app works as it always did. Never throws. */
function loadForms() {
  if (forms.loading) return forms.loading;
  forms.loading = (async () => {
    try {
      const conf = await live.getConfig();
      if (!conf.serverUrl || !conf.appToken) return;
      const data = await live.api("GET", "/api/templates", undefined, 9000);
      forms.list = Array.isArray(data.templates) ? data.templates : [];
      forms.defaultId = data.defaultId || null;
      forms.supported = true;
    } catch {
      forms.list = [];
      forms.supported = false;
    } finally {
      forms.loading = null;
      renderForms();
    }
  })();
  return forms.loading;
}

async function openFormsManager() {
  const btn = $("btn-forms");
  btn.disabled = true;
  showError("idle-error", null);
  try {
    const { url } = await live.api("POST", "/api/templates/manage-link", {}, 15000);
    live.openExternal(url);
  } catch (e) {
    showError("idle-error", `לא הצלחתי לפתוח את ניהול הטפסים: ${errText(e)}`);
  } finally {
    btn.disabled = false;
  }
}

// ------------------------------------------------------------------
// Wiring
// ------------------------------------------------------------------

$("btn-start").addEventListener("click", startSession);
$("client-name").addEventListener("keydown", onClientKey);
$("client-name").addEventListener("input", onClientInput);
$("client-name").addEventListener("focus", () => crm.clients.length && !crm.open && openClientList(!!crm.picked));
$("client-name").addEventListener("click", () => crm.clients.length && !crm.open && openClientList(!!crm.picked));
$("client-name").addEventListener("blur", () => setTimeout(closeClientList, 120));
$("client-clear").addEventListener("click", () => {
  clearClient();
  $("client-name").focus();
});
$("btn-update").addEventListener("click", () => runAnalyze(true));
$("btn-note").addEventListener("click", sendNote);
$("note").addEventListener("keydown", (e) => e.key === "Enter" && !$("btn-note").disabled && sendNote());
$("btn-end").addEventListener("click", endSession);
$("btn-end-from-banner").addEventListener("click", endSession);
$("btn-keep").addEventListener("click", () => $("call-ended-banner").classList.add("hidden"));
$("btn-loopback-retry").addEventListener("click", retryLoopback);
$("btn-retry-final").addEventListener("click", retryFinal);
$("btn-copy").addEventListener("click", () => sess && live.copy(sess.publicUrl));
$("btn-open").addEventListener("click", () => sess && live.openExternal(sess.publicUrl));
$("btn-copy2").addEventListener("click", () => sess && live.copy(sess.publicUrl));
$("btn-open2").addEventListener("click", () => sess && live.openExternal(sess.publicUrl));
$("btn-pdf").addEventListener("click", () => sess && savePdf(sess, $("btn-pdf")));
$("btn-pdf2").addEventListener("click", () => sess && savePdf(sess, $("btn-pdf2")));
$("btn-edit").addEventListener("click", () => sess && openEdit(sess, $("btn-edit")));
$("btn-edit2").addEventListener("click", () => sess && openEdit(sess, $("btn-edit2")));
$("btn-new").addEventListener("click", () => {
  sess = null; // a call still finishing carries on in the background
  setStatus("מוכן");
  clearClient();
  $("mic-banner").classList.add("hidden");
  showError("idle-error", null);
  show("idle");
  renderHistory();
  loadClients();
  loadForms();
});
$("history-search").addEventListener("input", renderHistory);
$("form-pick").addEventListener("change", () => localStorage.setItem(FORM_KEY, $("form-pick").value));
$("btn-forms").addEventListener("click", openFormsManager);
$("btn-history-more").addEventListener("click", () => {
  historyAll = true;
  renderHistory();
});
$("btn-settings").addEventListener("click", openSettings);
$("btn-save").addEventListener("click", saveSettings);
$("btn-cancel").addEventListener("click", () => show(currentView));
$("btn-logout").addEventListener("click", logout);
$("btn-login").addEventListener("click", login);
for (const id of ["login-user", "login-pass", "login-server"]) {
  $(id).addEventListener("keydown", (e) => {
    if (e.key === "Enter") login();
  });
}

// Clicking the "looks like you're on a call" notification starts listening right away.
live.onPromptStart(({ autoStart } = {}) => {
  // Still on the previous call's end screen: the new call starts now, the previous one finishes in the background.
  if (autoStart && currentView === "ended") {
    sess = null;
    setStatus("מוכן");
    clearClient();
    showError("idle-error", null);
    show("idle");
    renderHistory();
  }
  if (currentView !== "idle") return;
  // A call is starting: ask the CRM who the calendar says it is with (startSession waits a moment for it).
  if (!sess && !starting) loadClients();
  if (autoStart) return startSession();
  $("mic-banner").classList.remove("hidden");
  $("client-name").focus();
});
// "Join the meeting" in the CRM: start listening right away, with the meeting's client picked.
// A request that comes while signing in waits for the sign-in; one during a call is dropped.
let launching = false;
async function takeCrmLaunch() {
  if (launching || currentView === "login") return;
  const req = await live.takeLaunch();
  if (!req) return;
  if (currentView === "ended") {
    sess = null;
    setStatus("מוכן");
    showError("idle-error", null);
    show("idle");
    renderHistory();
  }
  if (currentView !== "idle" || starting || (sess && !sess.ended)) return;
  launching = true;
  try {
    clearClient();
    await loadClients();
    if (req.client) {
      const client = crm.clients.find((c) => c.id === req.client) || { id: req.client, name: req.name || "לקוח מה-CRM", contact: "", phone: "" };
      pickClient(client, `מה-CRM: ${req.subject && req.subject !== client.name ? `${req.subject} · ` : ""}פגישה עם ${client.name}`);
    } else if (req.name) {
      $("client-name").value = req.name;
      renderClientNote();
    }
    await startSession();
  } finally {
    launching = false;
  }
}
live.onCrmLaunch(takeCrmLaunch);

// Back in the window after a while: the calendar may point at another client by now.
window.addEventListener("focus", () => {
  if (currentView === "idle" && !sess && !starting && Date.now() - crm.loadedAt > 60000) {
    loadClients();
    loadForms(); // a form added in the manager shows up when coming back to the app
  }
});
live.onMicLevel(showMicLevel);
$("btn-sound-settings").addEventListener("click", () => live.openSoundSettings());
live.onMicActive(({ active }) => {
  if (currentView === "idle") $("mic-banner").classList.toggle("hidden", !active);
});
// Zoom/Meet released the mic a while ago but we're still recording: offer to end.
live.onCallMaybeEnded(() => {
  if (sess && !sess.ended && currentView === "live") $("call-ended-banner").classList.remove("hidden");
});
// Tray "exit" during a call: finish properly first.
live.onEndAndQuit(async () => {
  try {
    if (sess) await endSession(); // also waits for a call that is already finishing
    // and for earlier calls still finishing in the background
    await Promise.allSettled([...finishing].map((x) => x.endPromise));
  } finally {
    live.quit();
  }
});

(async () => {
  cfg = await live.getConfig();
  if (new URLSearchParams(location.search).has("selftest")) return runSelfTest();
  renderHistory();
  if (!cfg.serverUrl || !cfg.appToken) showLogin();
  else {
    loadClients();
    loadForms();
    await checkSignIn();
    takeCrmLaunch(); // opened by the CRM's link
  }
})();

/** Records ~20s (uploading every chunk, even silence), ends the session, reports and quits. */
async function runSelfTest() {
  const report = { chunks: { sales: 0, client: 0 }, uploads: 0, uploadErrors: [] };
  minVoicedTicks = 0; // upload even silent chunks
  uploadFn = async (payload) => {
    report.chunks[payload.speaker]++;
    const r = await live.uploadAudio(payload);
    if (r.ok === false) report.uploadErrors.push(String(r.error).slice(0, 160));
    else report.uploads++;
    return r;
  };
  $("client-name").value = "בדיקה עצמית";
  await startSession();
  report.sessionId = sess && sess.id;
  report.loopback = !!(sess && sess.recorders.length === 2);
  report.startError = $("idle-error").classList.contains("hidden") ? null : $("idle-error").textContent;
  if (!sess) return live.selfTestDone(report);
  await sleep(25000);
  await endSession();
  report.endedMessage = $("ended-msg").textContent;
  live.selfTestDone(report);
}
