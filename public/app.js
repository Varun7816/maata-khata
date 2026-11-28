// Maata Khata front end: hold-to-talk, spoken read-back, confirm by voice or tap.
(() => {
  const $ = (id) => document.getElementById(id);
  const state = {
    health: null,
    pending: null, // entry waiting for "sare", or a half-understood one waiting for more info
    failures: 0, // after 2 misunderstandings in a row, show the manual keypad
    mode: 'type', // 'sarvam' (record audio), 'browser' (Web Speech API) or 'type'
    customers: [],
    manualCustomer: null,
  };

  const TYPE_LABEL = { credit: 'అప్పు · Credit', payment: 'ఇచ్చారు · Paid', cash_sale: 'నగదు · Cash sale' };
  const rupee = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(path, opts = {}) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error || res.statusText), { status: res.status, body: json });
    return json;
  }

  // ---------- Feedback: voice, chime, vibration ----------
  let audioCtx;
  function chime(ok = true) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = ok ? 880 : 300;
      g.gain.setValueAtTime(0.15, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.25);
      o.connect(g).connect(audioCtx.destination);
      o.start();
      o.stop(audioCtx.currentTime + 0.25);
    } catch { /* sound is a nice-to-have */ }
    if (navigator.vibrate) navigator.vibrate(ok ? 60 : [40, 60, 40]);
  }

  let currentAudio;
  async function speak(text) {
    if (!text) return;
    if (currentAudio) currentAudio.pause();
    if (state.health && state.health.sarvam) {
      try {
        const { audio } = await api('/api/tts', { method: 'POST', body: JSON.stringify({ text }) });
        if (audio) {
          currentAudio = new Audio(`data:audio/wav;base64,${audio}`);
          await currentAudio.play();
          return;
        }
      } catch { /* fall back to the browser voice */ }
    }
    if ('speechSynthesis' in window) {
      const voices = speechSynthesis.getVoices();
      const te = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('te'));
      if (!te) return; // no Telugu voice on this phone: the screen and vibration carry the reply
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'te-IN';
      u.voice = te;
      u.rate = 0.95;
      speechSynthesis.speak(u);
    }
  }

  // ---------- Showing results ----------
  function showReply(reply, options = []) {
    $('replyBox').classList.toggle('hidden', !reply);
    if (!reply) return;
    $('replyTe').textContent = reply.te;
    $('replyEn').textContent = reply.en;
    $('options').innerHTML = options.map((c) => `<button data-name="${esc(c.name)}">${esc(c.name)}</button>`).join('');
  }

  function showConfirm(r, unusual) {
    const card = $('confirmCard');
    if (!r) { card.classList.add('hidden'); return; }
    $('cName').textContent = r.customer ? r.customer.name : `${r.newCustomerName} (కొత్త · new)`;
    $('cType').textContent = TYPE_LABEL[r.intent] || r.intent;
    $('cAmount').textContent = rupee(r.amount);
    $('cAmount').style.color = unusual ? 'var(--credit)' : '';
    const items = (r.items || []).map((i) => `${i.qty} ${i.unit} ${i.name}`.trim()).join(', ');
    $('cItemsRow').classList.toggle('hidden', !items);
    $('cItems').textContent = items;
    $('cDueRow').classList.toggle('hidden', !r.dueDate);
    $('cDue').textContent = r.dueDate ? `${r.dueDate}${r.dueLabel ? ` (${r.dueLabel})` : ''}` : '';
    card.classList.remove('hidden');
  }

  function showData(resp) {
    const card = $('dataCard');
    if (resp.state !== 'answer' || !resp.data) { card.classList.add('hidden'); return; }
    let html = '';
    if (resp.data.entries) {
      html = `<h3>${esc(resp.data.customer.name)} · ${rupee(resp.data.balance)}</h3><ul class="list small">${resp.data.entries.map(entryRow).join('')}</ul>`;
    } else if (resp.data.list) {
      html = `<ul class="list small">${resp.data.list.map((c) => `<li><span class="who">${esc(c.name)}</span><span class="amt credit">${rupee(c.balance)}</span></li>`).join('')}</ul>`;
    } else if (resp.data.totals) {
      const t = resp.data.totals;
      html = `<div class="row"><span>అప్పు</span><b>${rupee(t.credit)}</b></div><div class="row"><span>వచ్చింది</span><b>${rupee(t.received)}</b></div><div class="row"><span>నగదు</span><b>${rupee(t.cashSales)}</b></div>`;
    }
    card.innerHTML = html;
    card.classList.remove('hidden');
  }

  function entryRow(e) {
    const when = new Date(e.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const sign = e.intent === 'payment' ? '−' : e.intent === 'credit' ? '+' : '';
    return `<li><div><div class="who">${esc(e.customer ? e.customer.name : TYPE_LABEL[e.intent])}</div>
      <div class="sub">${esc(TYPE_LABEL[e.intent])} · ${when}${e.raw && e.raw !== 'seed' ? ` · “${esc(e.raw)}”` : ''}</div></div>
      <div><span class="amt ${e.intent}">${sign}${rupee(e.amount)}</span>${e.customer ? ` <button data-undo="${e.id}">తీసివేయి</button>` : ''}</div></li>`;
  }

  /** One place that moves the conversation forward after the server answers. */
  function handle(resp) {
    if (resp.transcript !== undefined) setHeard(resp.transcript ? `“${resp.transcript}”` : '…');
    const r = resp.result;
    showData(resp);
    switch (resp.state) {
      case 'confirm':
        state.pending = r;
        state.failures = 0;
        showConfirm(r, resp.unusualAmount);
        showReply(resp.reply);
        break;
      case 'needs_info':
        // Keep a half-understood entry so the next words ("120 rupayalu", "Ramesh") can complete it.
        if (r && (r.intent !== 'unknown' || r.customer || r.amount !== null)) state.pending = r;
        state.failures += 1;
        showConfirm(null);
        showReply(resp.reply, (r && r.customerOptions) || []);
        chime(false);
        break;
      case 'saved':
        state.pending = null;
        state.failures = 0;
        showConfirm(null);
        showReply(resp.reply);
        chime(true);
        refresh();
        break;
      case 'cancelled':
        showConfirm(null);
        showReply(resp.reply);
        break;
      default:
        state.failures = 0;
        showConfirm(null);
        showReply(resp.reply);
    }
    $('manualCard').classList.toggle('hidden', state.failures < 2);
    if (resp.reply) speak(resp.reply.te);
  }

  function setHeard(text, live = false) {
    $('heard').textContent = text;
    $('heard').classList.toggle('live', live);
  }

  async function sendText(text) {
    if (!text || !text.trim()) return handle({ state: 'needs_info', transcript: '', reply: { te: 'సరిగ్గా వినపడలేదు, మళ్ళీ చెప్పండి.', en: "Didn't hear clearly. Please say it again." } });
    setHeard(`“${text}”`);
    busy(true);
    try {
      handle(await api('/api/understand', { method: 'POST', body: JSON.stringify({ text, pending: state.pending }) }));
    } catch (err) {
      showReply({ te: 'ఏదో తప్పు జరిగింది, మళ్ళీ ప్రయత్నించండి.', en: `Something went wrong: ${err.message}` });
    } finally { busy(false); }
  }

  // ---------- Listening ----------
  const mic = $('mic');
  const busy = (on) => { mic.classList.toggle('busy', on); $('micLabel').textContent = on ? 'ఆలోచిస్తోంది…' : 'మాట్లాడండి'; };
  const listening = (on) => { mic.classList.toggle('listening', on); $('micLabel').textContent = on ? 'వింటోంది… ఆపడానికి నొక్కండి' : 'మాట్లాడండి'; };

  // Mode 1: record audio and let Sarvam transcribe (needs SARVAM_API_KEY on the server).
  const recorder = { media: null, chunks: [], stream: null, started: 0, timer: null, silenceTimer: null };
  async function startRecording() {
    recorder.stream = await navigator.mediaDevices.getUserMedia({
      audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true },
    });
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
    recorder.media = new MediaRecorder(recorder.stream, mime ? { mimeType: mime } : undefined);
    recorder.chunks = [];
    recorder.media.ondataavailable = (e) => e.data.size && recorder.chunks.push(e.data);
    recorder.media.onstop = uploadRecording;
    recorder.media.start();
    recorder.started = Date.now();
    recorder.timer = setTimeout(stopRecording, 15000); // hard cap: 15 seconds
    watchSilence(recorder.stream);
    listening(true);
  }

  // Stop by itself after 1.5 s of quiet once the person has started speaking.
  function watchSilence(stream) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      let heardVoice = false;
      let quietSince = 0;
      const tick = () => {
        if (!recorder.media || recorder.media.state !== 'recording') return;
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        const rms = Math.sqrt(sum / buf.length);
        if (rms > 0.04) { heardVoice = true; quietSince = 0; }
        else if (heardVoice) {
          quietSince = quietSince || Date.now();
          if (Date.now() - quietSince > 1500) return stopRecording();
        }
        requestAnimationFrame(tick);
      };
      tick();
    } catch { /* silence detection is optional; hold-to-talk still works */ }
  }

  function stopRecording() {
    active = false;
    clearTimeout(recorder.timer);
    if (recorder.media && recorder.media.state === 'recording') recorder.media.stop();
    if (recorder.stream) recorder.stream.getTracks().forEach((t) => t.stop());
    listening(false);
  }

  async function uploadRecording() {
    const tooShort = Date.now() - recorder.started < 500;
    const blob = new Blob(recorder.chunks, { type: recorder.media.mimeType || 'audio/webm' });
    recorder.media = null;
    if (tooShort) return setHeard('మైక్ నొక్కి పట్టుకుని మాట్లాడండి');
    busy(true);
    try {
      const res = await fetch('/api/voice', {
        method: 'POST',
        headers: { 'Content-Type': blob.type, 'x-pending': encodeURIComponent(JSON.stringify(state.pending || null)) },
        body: blob,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || json.error);
      handle(json);
    } catch (err) {
      showReply({ te: 'ఇంటర్నెట్ సమస్య. టైప్ చేయండి లేదా మళ్ళీ చెప్పండి.', en: `Could not reach speech service: ${err.message}` });
      state.failures += 1;
      $('manualCard').classList.toggle('hidden', state.failures < 2);
    } finally { busy(false); }
  }

  // Mode 2: the browser's own speech recognition (Chrome/Edge support te-IN), no key needed.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const SR_ERRORS = {
    'no-speech': { te: 'ఏమీ వినపడలేదు. మైక్ దగ్గరగా గట్టిగా చెప్పండి.', en: 'No speech heard. Speak a little louder, closer to the mic.' },
    'audio-capture': { te: 'మైక్ దొరకలేదు.', en: 'No microphone found. Check that a mic is connected and selected.' },
    'not-allowed': { te: 'మైక్ అనుమతి ఇవ్వండి.', en: 'Microphone blocked. Click the 🔒 icon in the address bar and allow the microphone.' },
    'service-not-allowed': { te: 'ఈ బ్రౌజర్‌లో వాయిస్ పని చేయదు. Chrome వాడండి.', en: 'This browser blocks speech recognition. Please use Google Chrome.' },
    'language-not-supported': { te: 'ఈ బ్రౌజర్‌లో తెలుగు వాయిస్ లేదు. Chrome వాడండి.', en: 'Telugu speech is not supported in this browser. Please use Google Chrome.' },
    network: { te: 'ఇంటర్నెట్ కావాలి.', en: 'Browser speech needs internet. Check your connection.' },
  };
  let recog = null;
  let finalText = '';
  let interimText = '';
  let recogError = null;
  function startBrowserListening() {
    recog = new SR();
    recog.lang = 'te-IN';
    recog.interimResults = true;
    recog.continuous = false; // Chrome stops by itself when the person pauses
    recog.maxAlternatives = 1;
    finalText = '';
    interimText = '';
    recogError = null;
    recog.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      interimText = interim;
      setHeard(finalText + interim, true);
    };
    recog.onerror = (e) => { if (e.error !== 'aborted') recogError = e.error; };
    recog.onend = () => {
      active = false;
      listening(false);
      recog = null;
      // Releasing early can leave words that were heard but not yet "final": keep them.
      const text = (finalText || interimText).trim();
      if (text) return sendText(text);
      const msg = SR_ERRORS[recogError] || SR_ERRORS['no-speech'];
      setHeard('…');
      showReply(msg);
      chime(false);
    };
    recog.start();
    listening(true);
  }

  // Tap to start (it stops by itself when you pause), or press and hold, then release.
  let pressedAt = 0;
  let active = false;
  async function micDown(e) {
    e.preventDefault();
    if (mic.classList.contains('busy')) return;
    if (active) { stopListening(); return; } // second tap stops
    if (currentAudio) currentAudio.pause();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    pressedAt = Date.now();
    try {
      if (state.mode === 'sarvam') { await startRecording(); active = true; }
      else if (state.mode === 'browser') { startBrowserListening(); active = true; }
      else {
        showReply({ te: 'ఈ బ్రౌజర్‌లో మైక్ లేదు. కింద టైప్ చేయండి.', en: 'Voice is not available in this browser. Use Google Chrome, or type below.' });
        $('typeInput').focus();
      }
    } catch (err) {
      active = false;
      listening(false);
      showReply({ te: 'మైక్ అనుమతి ఇవ్వండి.', en: `Please allow microphone access (${err.message}).` });
    }
  }
  function micUp() {
    // A long press means "hold to talk": stop on release. A quick tap keeps listening.
    if (active && Date.now() - pressedAt > 700) stopListening();
  }
  function stopListening() {
    active = false;
    if (state.mode === 'sarvam') stopRecording();
    else if (recog) recog.stop();
  }
  mic.addEventListener('pointerdown', micDown);
  mic.addEventListener('pointerup', micUp);
  mic.addEventListener('pointercancel', micUp);
  mic.addEventListener('contextmenu', (e) => e.preventDefault());
  // Keyboard: hold Space to talk (handy for demos on a laptop).
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat && document.activeElement.tagName !== 'INPUT') micDown(e);
  });
  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && document.activeElement.tagName !== 'INPUT') micUp();
  });

  // ---------- Buttons ----------
  $('btnYes').addEventListener('click', () => sendText('sare'));
  $('btnNo').addEventListener('click', () => sendText('kaadu'));
  $('options').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) sendText(b.dataset.name); });
  $('typeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('typeInput').value;
    $('typeInput').value = '';
    sendText(v);
  });

  document.body.addEventListener('click', async (e) => {
    const undo = e.target.closest('[data-undo]');
    if (!undo) return;
    if (!confirm('ఈ నమోదు తీసివేయాలా? · Remove this entry?')) return;
    await api(`/api/entries/${undo.dataset.undo}`, { method: 'DELETE' });
    refresh();
  });

  // Manual fallback: customer chips + amount keypad.
  $('manualCustomers').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.manualCustomer = Number(b.dataset.id);
    [...$('manualCustomers').children].forEach((x) => x.classList.toggle('on', x === b));
  });
  $('manualCard').querySelectorAll('[data-intent]').forEach((btn) => btn.addEventListener('click', async () => {
    const amount = Number($('manualAmount').value);
    if (!state.manualCustomer || !amount) return showReply({ te: 'కస్టమర్, మొత్తం ఎంచుకోండి.', en: 'Pick a customer and enter an amount.' });
    handle(await api('/api/entries', { method: 'POST', body: JSON.stringify({ customerId: state.manualCustomer, amount, intent: btn.dataset.intent }) }));
    $('manualAmount').value = '';
  }));

  // ---------- Tabs and lists ----------
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${b.dataset.view}`));
    refresh();
  }));

  function renderCustomers() {
    const q = $('search').value.trim().toLowerCase();
    const list = state.customers.filter((c) => !q || c.name.toLowerCase().includes(q) || (c.latin || '').toLowerCase().includes(q));
    $('customers').innerHTML = list.map((c) => `<li data-cid="${c.id}"><div><div class="who">${esc(c.name)}</div><div class="sub">${esc(c.latin || '')}${c.phone ? ` · ${esc(c.phone)}` : ''}</div></div><span class="amt ${c.balance > 0 ? 'credit' : 'payment'}">${rupee(c.balance)}</span></li>`).join('');
    $('manualCustomers').innerHTML = state.customers.slice(0, 8).map((c) => `<button type="button" data-id="${c.id}" class="${state.manualCustomer === c.id ? 'on' : ''}">${esc(c.name)}</button>`).join('');
  }
  $('search').addEventListener('input', renderCustomers);

  let openCustomer = null;
  $('customers').addEventListener('click', async (e) => {
    const li = e.target.closest('[data-cid]');
    if (!li) return;
    const d = await api(`/api/customers/${li.dataset.cid}`);
    openCustomer = d.customer;
    $('dName').textContent = `${d.customer.name}  ${d.customer.latin ? `(${d.customer.latin})` : ''}`;
    $('dBalance').textContent = d.balance > 0 ? `బాకీ ${rupee(d.balance)}` : 'బాకీ లేదు · Nothing owed';
    $('dPhone').value = d.customer.phone || '';
    $('dEntries').innerHTML = d.entries.map((x) => entryRow({ ...x, customer: null })).join('') || '<li>ఇంకా నమోదులు లేవు</li>';
    $('customerDialog').showModal();
  });
  $('customerDialog').addEventListener('close', async () => {
    if (openCustomer && $('dPhone').value !== (openCustomer.phone || '')) {
      await api(`/api/customers/${openCustomer.id}`, { method: 'PATCH', body: JSON.stringify({ phone: $('dPhone').value }) });
      refresh();
    }
    openCustomer = null;
  });

  async function refresh() {
    const [summary, customers, reminders] = await Promise.all([api('/api/summary'), api('/api/customers'), api('/api/reminders')]);
    $('tCredit').textContent = rupee(summary.totals.credit);
    $('tReceived').textContent = rupee(summary.totals.received);
    $('recent').innerHTML = summary.recent.map(entryRow).join('') || '<li>ఇంకా నమోదులు లేవు · No entries yet</li>';
    state.customers = customers.customers;
    renderCustomers();
    const rem = reminders.reminders;
    $('remCount').textContent = rem.length;
    $('remCount').classList.toggle('hidden', !rem.length);
    $('reminders').innerHTML = rem.map((c) => `<li><div><div class="who">${esc(c.name)} · ${rupee(c.balance)}</div><div class="sub">${c.daysLate} రోజులు ఆలస్యం · ${c.daysLate} days late${c.phone ? '' : ' · no phone saved'}</div></div><a class="wa" href="${esc(c.whatsapp)}" target="_blank" rel="noopener">WhatsApp</a></li>`).join('') || '<li>గడువు దాటిన బాకీలు లేవు 🎉 · Nothing overdue</li>';
  }

  // ---------- Start ----------
  async function init() {
    state.health = await api('/api/health');
    $('shopName').textContent = state.health.shopName;
    const badge = $('modeBadge');
    const canRecord = !!(navigator.mediaDevices && window.MediaRecorder);
    if (state.health.sarvam && canRecord) {
      state.mode = 'sarvam';
      badge.textContent = 'Sarvam వాయిస్ ✓';
      badge.className = 'badge ok';
    } else if (SR) {
      state.mode = 'browser';
      const isChromium = /Chrome|Edg\//.test(navigator.userAgent) && !/OPR|Brave/.test(navigator.userAgent);
      if (!isChromium) {
        showReply({ te: 'తెలుగు వాయిస్ కోసం Google Chrome వాడండి.', en: 'For Telugu voice, open this page in Google Chrome. Safari and Firefox may not recognise Telugu.' });
      }
      badge.textContent = 'బ్రౌజర్ వాయిస్ · key not set';
      badge.className = 'badge warn';
      badge.title = state.health.keyMessage || '';
    } else {
      state.mode = 'type';
      badge.textContent = 'టైప్ మోడ్ · key not set';
      badge.className = 'badge warn';
    }
    if ('speechSynthesis' in window) speechSynthesis.getVoices(); // warm up the voice list
    await refresh();
  }
  init().catch((err) => showReply({ te: 'సర్వర్ అందుబాటులో లేదు.', en: `Server not reachable: ${err.message}` }));
})();
