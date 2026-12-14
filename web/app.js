const state = {
  isListening: false,
  currentId: "",
  committedText: "",
  liveInterim: "",
  autoRecoveries: 0,
  startTime: null,
  recognition: null,
  restarting: false,
  audioStream: null,
  rafId: null,
  settings: { autoPunctuate: true, language: "en-US", replacements: {} },
  notes: [],
};

const els = {
  orb: document.getElementById("mic-orb"),
  orbLabel: document.getElementById("mic-orb-label"),
  statusPill: document.getElementById("status-pill"),
  waveform: document.getElementById("waveform"),
  transcript: document.getElementById("transcript"),
  interimBanner: document.getElementById("interim-banner"),
  interimText: document.getElementById("interim-text"),
  noteTitle: document.getElementById("note-title"),
  notesList: document.getElementById("notes-list"),
  langSelect: document.getElementById("lang-select"),
  chkPunct: document.getElementById("chk-punct"),
  statWords: document.getElementById("stat-words"),
  statWpm: document.getElementById("stat-wpm"),
  statRestarts: document.getElementById("stat-restarts"),
  rulesGrid: document.getElementById("rules-grid"),
  btnTheme: document.getElementById("btn-theme"),
  btnCopy: document.getElementById("btn-copy"),
  btnExportTxt: document.getElementById("btn-export-txt"),
  btnExportMd: document.getElementById("btn-export-md"),
  btnSave: document.getElementById("btn-save"),
  btnClear: document.getElementById("btn-clear"),
  btnNew: document.getElementById("btn-new"),
  btnAddRule: document.getElementById("btn-add-rule"),
};

function applyTransforms(text) {
  let out = text;
  if (state.settings.autoPunctuate) {
    out = out
      .replace(/\b(new paragraph)\b/gi, "\n\n")
      .replace(/\b(new line)\b/gi, "\n")
      .replace(/\s*\b(period|full stop)\b/gi, ".")
      .replace(/\s*\b(comma)\b/gi, ",")
      .replace(/\s*\b(question mark)\b/gi, "?")
      .replace(/\s*\b(exclamation mark|exclamation point)\b/gi, "!");
  }
  const rules = state.settings.replacements || {};
  for (const [wrong, right] of Object.entries(rules)) {
    if (!wrong) continue;
    const escaped = wrong.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`\\b${escaped}\\b`, "gi"), right);
  }
  return out.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
}

function updateMetrics() {
  const txt = els.transcript.value.trim();
  const words = txt ? txt.split(/\s+/).length : 0;
  els.statWords.textContent = String(words);
  els.statRestarts.textContent = String(state.autoRecoveries);
  if (state.startTime && words > 0) {
    const mins = Math.max((Date.now() - state.startTime) / 60000, 0.1);
    els.statWpm.textContent = String(Math.round(words / mins));
  } else {
    els.statWpm.textContent = "0";
  }
}

function renderRules() {
  els.rulesGrid.innerHTML = "";
  for (const [from, to] of Object.entries(state.settings.replacements || {})) {
    const chip = document.createElement("span");
    chip.className = "rule-chip";
    chip.innerHTML = `<span>"${from}" -> <strong>${to}</strong></span><button type="button" title="Remove">×</button>`;
    chip.querySelector("button").addEventListener("click", async () => {
      delete state.settings.replacements[from];
      renderRules();
      await saveSettings();
    });
    els.rulesGrid.appendChild(chip);
  }
}

async function saveSettings() {
  await fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(state.settings),
  });
}

async function loadNotes() {
  try {
    const res = await fetch("/api/notes");
    const data = await res.json();
    state.notes = data.notes || [];
  } catch (_e) {
    state.notes = [];
  }
  els.notesList.innerHTML = "";
  for (const n of state.notes) {
    const row = document.createElement("div");
    row.className = "note-item";
    row.innerHTML = `<span>${n.title} (${n.wordCount}w)</span><button class="mini-btn" type="button">×</button>`;
    row.addEventListener("click", (ev) => {
      if (ev.target.tagName === "BUTTON") return;
      state.currentId = n.id;
      els.noteTitle.value = n.title;
      els.transcript.value = n.content;
      state.committedText = n.content;
      updateMetrics();
    });
    row.querySelector("button").addEventListener("click", async () => {
      await fetch(`/api/notes?id=${encodeURIComponent(n.id)}`, { method: "DELETE" });
      loadNotes();
    });
    els.notesList.appendChild(row);
  }
}

async function startWaveform() {
  const ctx = els.waveform.getContext("2d");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  try {
    state.audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createMediaStreamSource(state.audioStream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 64;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);

    function draw() {
      if (!state.isListening) {
        ctx.clearRect(0, 0, els.waveform.width, els.waveform.height);
        return;
      }
      state.rafId = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(data);
      ctx.clearRect(0, 0, els.waveform.width, els.waveform.height);
      const barW = els.waveform.width / data.length;
      for (let i = 0; i < data.length; i++) {
        const h = Math.max(4, (data[i] / 255) * els.waveform.height);
        ctx.fillStyle = i % 2 === 0 ? "#06b6d4" : "#8b5cf6";
        ctx.fillRect(i * barW, (els.waveform.height - h) / 2, barW - 2, h);
      }
    }
    draw();
  } catch (_e) {
    // Fallback cleanly without blocking dictation
  }
}

function stopWaveform() {
  if (state.rafId) cancelAnimationFrame(state.rafId);
  if (state.audioStream) {
    state.audioStream.getTracks().forEach((t) => t.stop());
    state.audioStream = null;
  }
}

function initSpeech() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    els.statusPill.textContent = "Speech API unavailable in this browser";
    return;
  }

  function createAndStart() {
    if (!state.isListening) return;
    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = state.settings.language || "en-US";
    state.recognition = rec;

    rec.onresult = (event) => {
      let newlyFinal = "";
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          newlyFinal += chunk + " ";
        } else {
          interim += chunk;
        }
      }
      if (newlyFinal.trim()) {
        const transformed = applyTransforms(newlyFinal);
        state.committedText = (state.committedText + " " + transformed).trim();
        state.liveInterim = "";
      } else {
        state.liveInterim = interim.trim();
      }

      els.transcript.value = state.committedText + (state.liveInterim ? " " + state.liveInterim : "");
      if (state.liveInterim) {
        els.interimBanner.classList.remove("hidden");
        els.interimText.textContent = state.liveInterim;
      } else {
        els.interimBanner.classList.add("hidden");
      }
      updateMetrics();
    };

    rec.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        stopDictation(`Microphone permission denied (${event.error})`);
        return;
      }
      els.statusPill.textContent = `Recovering stream (${event.error})...`;
    };

    rec.onend = () => {
      // Commit any lingering interim words so fast speech never drops phrases on engine reset
      if (state.liveInterim) {
        state.committedText = (state.committedText + " " + applyTransforms(state.liveInterim)).trim();
        state.liveInterim = "";
        els.transcript.value = state.committedText;
      }
      if (state.isListening && !state.restarting) {
        state.restarting = true;
        state.autoRecoveries += 1;
        updateMetrics();
        setTimeout(() => {
          state.restarting = false;
          if (state.isListening) createAndStart();
        }, 120);
      }
    };

    try {
      rec.start();
    } catch (_e) {
      setTimeout(() => { if (state.isListening) createAndStart(); }, 250);
    }
  }

  state._startEngine = createAndStart;
}

function startDictation() {
  if (!state._startEngine) return;
  state.committedText = els.transcript.value.trim();
  state.liveInterim = "";
  state.isListening = true;
  state.startTime = state.startTime || Date.now();
  els.orb.classList.add("active");
  els.orbLabel.textContent = "Listening Continuously (Click to Stop)";
  els.statusPill.classList.add("live");
  els.statusPill.textContent = "LIVE · Fast-speech buffer active";
  startWaveform();
  state._startEngine();
}

function stopDictation(reason) {
  state.isListening = false;
  els.orb.classList.remove("active");
  els.orbLabel.textContent = "Start Continuous Dictation";
  els.statusPill.classList.remove("live");
  els.statusPill.textContent = reason || "Paused · Transcript ready";
  els.interimBanner.classList.add("hidden");
  stopWaveform();
  if (state.recognition) {
    try { state.recognition.stop(); } catch (_e) {}
  }
}

function downloadFile(filename, content) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function init() {
  if (localStorage.getItem("voxpulse-theme") === "light") document.body.classList.add("light");
  try {
    const cfg = await (await fetch("/api/settings")).json();
    state.settings = { ...state.settings, ...cfg };
    els.langSelect.value = state.settings.language || "en-US";
    els.chkPunct.checked = state.settings.autoPunctuate !== false;
  } catch (_e) {}

  renderRules();
  loadNotes();
  initSpeech();

  els.orb.addEventListener("click", () => (state.isListening ? stopDictation() : startDictation()));
  els.transcript.addEventListener("input", () => {
    state.committedText = els.transcript.value;
    updateMetrics();
  });

  els.btnTheme.addEventListener("click", () => {
    document.body.classList.toggle("light");
    localStorage.setItem("voxpulse-theme", document.body.classList.contains("light") ? "light" : "dark");
  });

  els.langSelect.addEventListener("change", () => {
    state.settings.language = els.langSelect.value;
    saveSettings();
    if (state.isListening && state.recognition) {
      try { state.recognition.stop(); } catch (_e) {}
    }
  });

  els.chkPunct.addEventListener("change", () => {
    state.settings.autoPunctuate = els.chkPunct.checked;
    saveSettings();
  });

  els.btnCopy.addEventListener("click", async () => {
    await navigator.clipboard.writeText(els.transcript.value);
    els.statusPill.textContent = "Copied transcript to clipboard!";
  });

  els.btnExportTxt.addEventListener("click", () => downloadFile("voxpulse-transcript.txt", els.transcript.value));
  els.btnExportMd.addEventListener("click", () => downloadFile("voxpulse-transcript.md", `# ${els.noteTitle.value}\n\n${els.transcript.value}`));

  els.btnSave.addEventListener("click", async () => {
    const content = els.transcript.value.trim();
    const words = content ? content.split(/\s+/).length : 0;
    const res = await fetch("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        title: els.noteTitle.value.trim() || "Voice Session",
        content,
        language: state.settings.language,
        wordCount: words,
      }),
    });
    const data = await res.json();
    if (data.note) state.currentId = data.note.id;
    els.statusPill.textContent = "Session saved!";
    loadNotes();
  });

  els.btnClear.addEventListener("click", () => {
    els.transcript.value = "";
    state.committedText = "";
    state.liveInterim = "";
    updateMetrics();
  });

  els.btnNew.addEventListener("click", () => {
    state.currentId = "";
    els.noteTitle.value = "Voice Session " + new Date().toLocaleTimeString();
    els.transcript.value = "";
    state.committedText = "";
    updateMetrics();
  });

  els.btnAddRule.addEventListener("click", async () => {
    const wrong = prompt("Spoken phrase to replace (e.g. 'get up'):");
    if (!wrong) return;
    const right = prompt(`Replace "${wrong}" with:`);
    if (right === null) return;
    state.settings.replacements[wrong.trim().toLowerCase()] = right.trim();
    renderRules();
    await saveSettings();
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
}

init();
