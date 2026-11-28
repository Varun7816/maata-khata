const WA_ICON = '<svg class="wa-ico" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>';
// Maata Khata front end: speak, hear it back, confirm, and keep proof of every entry.
(() => {
  const $ = (id) => document.getElementById(id);
  const state = {
    health: null,
    pending: null, // entry waiting for "sare", or a half-understood one waiting for more words
    failures: 0, // after 2 misunderstandings in a row, show the hand-entry panel
    mode: 'type', // 'sarvam' (record audio for the server), 'browser' (Web Speech API) or 'type'
    customers: [],
    manualCustomer: null,
    hint: null, // 'stock' while adding new stock from the Stock screen
    talkAt: 'home', // which screen the conversation is shown on
    lastAudio: null, // most recent recording
    entryAudio: null, // recording of the sentence that created the pending entry
  };

  const TYPE_TE = { credit: 'అప్పు', payment: 'జమ', cash_sale: 'నగదు అమ్మకం' };
  const rupee = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (iso) => {
    const d = new Date(iso);
    return `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}<br>${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
  };
  const fmtDate = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  // First letter of a name, keeping Telugu vowel signs with their consonant ("సు" not "స").
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('te', { granularity: 'grapheme' }) : null;
  const initial = (name) => {
    const s = String(name || '?').trim();
    return seg ? (seg.segment(s)[Symbol.iterator]().next().value || { segment: '?' }).segment : Array.from(s)[0];
  };
  const avatar = (name, cls = '') => `<span class="av ${cls}" aria-hidden="true">${esc(initial(name))}</span>`;
  const itemText = (i) => `${i.qty ? `${i.qty}${i.unit ? ` ${i.unit}` : ''} ` : ''}${i.name}`;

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
      const te = speechSynthesis.getVoices().find((v) => v.lang && v.lang.toLowerCase().startsWith('te'));
      if (!te) return; // no Telugu voice on this device: the screen and vibration carry the reply
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'te-IN';
      u.voice = te;
      u.rate = 0.95;
      speechSynthesis.speak(u);
    }
  }

  // ---------- Showing results ----------
  function showReply(reply, options = [], newName = null, choices = []) {
    $('replyBox').classList.toggle('hidden', !reply);
    if (!reply) return;
    $('replyTe').textContent = reply.te;
    $('replyEn').textContent = reply.en;
    // Buttons for each existing customer it could be, plus "new customer" when the name was only close.
    $('options').innerHTML = options.map((c) => `<button type="button" data-name="${esc(c.name)}">${esc(c.name)}</button>`).join('')
      + (newName ? `<button type="button" class="new" data-name="కొత్త ${esc(newName)}">+ కొత్త: ${esc(newName)}</button>` : '')
      + choices.map((c) => `<button type="button" data-name="${esc(c)}">${esc(c)}</button>`).join('');
  }

  function showConfirm(r, unusual) {
    const card = $('confirmCard');
    if (!r) { card.classList.add('hidden'); return; }
    $('cExtra').innerHTML = '';
    if (r.intent === 'stock_in') return showStockConfirm(r);
    $('cTotalLabel').textContent = 'మొత్తం';
    $('cName').parentElement.classList.remove('hidden');
    $('cName').textContent = r.walkIn ? 'నగదు కస్టమర్' : r.customer ? r.customer.name : `${r.newCustomerName} (కొత్త కస్టమర్)`;
    $('cType').textContent = TYPE_TE[r.intent] || r.intent;
    $('cAmount').textContent = rupee(r.amount);
    $('cAmount').parentElement.classList.toggle('unusual', !!unusual);
    const items = (r.items || []).filter((i) => i.name);
    $('cItems').innerHTML = items.map((i) => `<li><span>${esc(itemText(i))}</span><span>${i.price ? rupee(i.price) : ''}</span></li>`).join('');
    if (r.intent === 'payment' || r.intent === 'cash_sale') {
      $('cExtra').innerHTML = `<div class="slip-row"><span>ఎలా వచ్చింది</span><b>${r.method === 'upi' ? 'UPI' : 'Cash (నగదు)'}</b></div>`;
    }
    $('cDueRow').classList.toggle('hidden', !r.dueDate);
    $('cDue').textContent = r.dueDate ? `${fmtDate(r.dueDate)}${r.dueLabel ? ` (${r.dueLabel})` : ''}` : '';
    card.classList.remove('hidden');
  }

  /** New stock on the slip: what came in, buying and selling price, expiry and money put in. */
  function showStockConfirm(r) {
    const i = r.stock[0];
    $('cName').parentElement.classList.add('hidden');
    $('cType').textContent = 'కొత్త సరుకు';
    $('cItems').innerHTML = r.stock.map((x) => `<li><span>${esc(x.name)}</span><span>${x.qty} ${esc(x.unit || '')}</span></li>`).join('');
    const row = (k, v) => (v ? `<div class="slip-row sub"><span>${k}</span><b>${v}</b></div>` : '');
    // Prices and expiry always show, so it's clear what can still be said.
    const ask = '<b class="todo">చెప్పలేదు</b>';
    const slot = (k, v) => `<div class="slip-row sub"><span>${k}</span>${v ? `<b>${v}</b>` : ask}</div>`;
    $('cExtra').innerHTML = slot('కొన్న ధర', i.cost ? `${rupee(i.cost)} / ${esc(i.unit || 'ఒకటి')}` : '')
      + slot('అమ్మే ధర', i.sell ? `${rupee(i.sell)} / ${esc(i.unit || 'ఒకటి')}` : '')
      + row('లాభం', i.cost && i.sell ? `${Math.round(((i.sell - i.cost) / i.sell) * 100)}%` : '')
      + row('కొన్న తేదీ', new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }))
      + slot('గడువు (expiry)', fmtDate(i.expiry));
    $('cDueRow').classList.add('hidden');
    $('cTotalLabel').textContent = 'పెట్టుబడి';
    $('cAmount').textContent = i.cost ? rupee(Math.round(i.cost * i.qty)) : '—';
    $('cAmount').parentElement.classList.remove('unusual');
    $('confirmCard').classList.remove('hidden');
  }

  function showSaved(resp) {
    const card = $('savedCard');
    if (!resp) { card.classList.add('hidden'); return; }
    const stamp = $('stamp');
    const kind = resp.kind === 'stock' ? 'stock' : resp.entry.intent;
    stamp.textContent = { stock: 'స్టాక్', payment: 'జమ', cash_sale: 'అమ్మకం' }[kind] || 'అప్పు';
    stamp.className = `stamp ${kind === 'stock' || kind === 'cash_sale' ? 'payment' : kind}`;
    void stamp.offsetWidth; // restart the animation
    stamp.classList.add('thump');
    if (resp.kind === 'stock') {
      void stamp.offsetWidth;
      stamp.classList.add('thump');
      $('savedLine').innerHTML = resp.products.map((p) => `<b>${esc(p.name)}</b> ఇప్పుడు ${p.qty} ${esc(p.unit || '')}<small>${esc(p.en || '')} in stock</small>`).join('');
      $('receiptLink').classList.add('hidden');
      $('undoLast').dataset.undo = '';
      $('undoLast').dataset.undoStock = resp.stockIns.map((x) => x.id).join(',');
      card.classList.remove('hidden');
      return;
    }
    const items = (resp.entry.items || []).filter((i) => i.name).map(itemText).join(', ');
    const note = resp.stockNote ? `<small class="warn">${esc(resp.stockNote.te)}</small>` : '';
    $('savedLine').innerHTML = `<b>${esc(resp.customer.name)}</b> ${rupee(resp.entry.amount)}${items ? `<br><small>${esc(items)}</small>` : ''}${resp.customer.walkIn ? '' : `<small>మొత్తం బాకీ ${rupee(Math.max(resp.balance, 0))}</small>`}${note}`;
    $('undoLast').dataset.undo = resp.entry.id;
    $('undoLast').dataset.undoStock = '';
    $('receiptLink').href = resp.receipt ? resp.receipt.whatsapp : '#';
    $('receiptLink').classList.toggle('hidden', !resp.receipt);
    card.classList.remove('hidden');
  }

  function showData(resp) {
    const card = $('dataCard');
    if (resp.state !== 'answer' || !resp.data) { card.classList.add('hidden'); return; }
    let html = '';
    if (resp.data.entries) {
      html = `<h3>${esc(resp.data.customer.name)}: బాకీ ${rupee(resp.data.balance)}</h3><ol class="list">${resp.data.entries.map((e) => entryRow(e, { withName: false })).join('')}</ol>`;
    } else if (resp.data.list) {
      html = `<ol class="list">${resp.data.list.map((c) => `<li>${avatar(c.name)}<div class="main"><div class="who">${esc(c.name)}</div></div><div class="end"><div class="amt credit">${rupee(c.balance)}</div></div></li>`).join('')}</ol>`;
    } else if (resp.data.stockList) {
      html = resp.data.stockList.length ? `<ol class="list">${resp.data.stockList.map((p) => `<li>${avatar(p.name, 'item')}<div class="main"><div class="who">${esc(p.name)}</div></div><div class="end"><div class="sub">${resp.result.query === 'top_items' ? `${p.sold30} ${esc(p.unit || '')} అమ్ముడైంది` : `${p.qty} ${esc(p.unit || '')} మిగిలింది`}</div></div></li>`).join('')}</ol>` : '';
    } else if ('product' in resp.data) {
      const p = resp.data.product;
      html = p ? `<h3>${esc(p.name)}: ${p.qty} ${esc(p.unit || '')}</h3><div class="row"><span>30 రోజుల్లో అమ్మింది</span><b>${p.sold30}</b></div>${p.nextExpiry ? `<div class="row"><span>గడువు</span><b>${fmtDate(p.nextExpiry)}</b></div>` : ''}${p.sell ? `<div class="row"><span>అమ్మే ధర</span><b>${rupee(p.sell)}</b></div>` : ''}` : '';
    } else if (resp.data.totals) {
      const t = resp.data.totals;
      html = `<div class="row"><span>అప్పు</span><b>${rupee(t.credit)}</b></div><div class="row"><span>జమ</span><b>${rupee(t.received)}</b></div><div class="row"><span>నగదు అమ్మకం</span><b>${rupee(t.cashSales)}</b></div>`;
    }
    card.innerHTML = html;
    card.classList.remove('hidden');
  }

  /** One row: who, what, when, how much, plus proof (play the recording) and undo. */
  let playing = null;
  const entriesById = new Map(); // so a tapped row can open its details

  /** One row: who, what, when, how much. Tap it for details, the recording, the receipt or to remove it. */
  function entryRow(e, { withName = true } = {}) {
    entriesById.set(String(e.id), e);
    // Red = అప్పు given; green = money received (జమ or a cash sale), with Cash/UPI underneath.
    const method = e.intent === 'credit' ? '<span class="pill appu">అప్పు</span>' : `<span class="pill ${e.method === 'upi' ? 'upi' : 'cash'}">${e.method === 'upi' ? 'UPI' : 'Cash'}</span>`;
    const items = (e.items || []).filter((i) => i.name).map(itemText).join(', ');
    const walk = e.customer && e.customer.walkIn;
    const name = withName && e.customer ? e.customer.name : TYPE_TE[e.intent];
    const av = withName && e.customer ? avatar(e.customer.name, walk ? 'walk' : '') : avatar(TYPE_TE[e.intent], 'walk');
    const heard = e.raw && !['seed', '(typed)'].includes(e.raw) ? `<div class="meta heardq">“${esc(e.raw)}”</div>` : '';
    const rec = e.audio ? '<div class="meta rec">▶ రికార్డింగ్ ఉంది</div>' : '';
    return `<li data-eid="${e.id}" tabindex="0" role="button">${av}<div class="main"><div class="who">${esc(name)}</div>${items ? `<div class="sub">${esc(items)}</div>` : ''}<div class="meta">${timeText(e.createdAt)}${walk ? ', నగదు అమ్మకం' : ''}</div>${heard}${rec}</div>
      <div class="end"><div class="amt ${e.intent}">${rupee(e.amount)}</div>${method}</div><span class="chev" aria-hidden="true">›</span></li>`;
  }

  function timeText(iso) {
    const d = new Date(iso);
    return `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
  }

  // ---------- Entry details sheet ----------
  let openEntry = null;
  async function openEntrySheet(id) {
    const e = entriesById.get(String(id));
    if (!e) return;
    openEntry = e;
    const walk = e.customer && e.customer.walkIn;
    $('eName').textContent = e.customer ? e.customer.name : TYPE_TE[e.intent];
    $('eAmount').textContent = `${rupee(e.amount)}  ${TYPE_TE[e.intent]}${e.intent !== 'credit' ? ` (${e.method === 'upi' ? 'UPI' : 'Cash'})` : ''}`;
    const items = (e.items || []).filter((i) => i.name);
    const row = (k, v) => (v ? `<div class="slip-row"><span>${k}</span><b>${v}</b></div>` : '');
    $('eDetails').innerHTML = (items.length ? `<ul class="slip-items">${items.map((i) => `<li><span>${esc(itemText(i))}</span><span>${i.price ? rupee(i.price) : ''}</span></li>`).join('')}</ul>` : '')
      + row('ఎప్పుడు', timeText(e.createdAt))
      + row('ఇవ్వవలసిన రోజు', e.dueDate ? fmtDate(e.dueDate) : '')
      + row('విన్నది', e.raw && !['seed', '(typed)'].includes(e.raw) ? `“${esc(e.raw)}”` : '');
    $('ePlay').classList.toggle('hidden', !e.audio);
    $('eReceipt').classList.add('hidden');
    if (!walk && e.customer) {
      try {
        const r = await api(`/api/entries/${e.id}/receipt`);
        $('eReceipt').href = r.whatsapp;
        $('eReceipt').classList.remove('hidden');
      } catch { /* receipt is optional */ }
    }
    if (!$('entryDialog').open) $('entryDialog').showModal();
  }
  const rowOpen = (e) => {
    const li = e.target.closest('[data-eid]');
    if (li && (e.type === 'click' || e.key === 'Enter')) openEntrySheet(li.dataset.eid);
  };
  ['recent', 'dEntries', 'dataCard'].forEach((id) => {
    $(id).addEventListener('click', rowOpen);
    $(id).addEventListener('keydown', rowOpen);
  });
  $('ePlay').addEventListener('click', () => {
    if (!openEntry) return;
    if (playing) playing.pause();
    playing = new Audio(`/api/entries/${openEntry.id}/audio`);
    playing.play().catch(() => showReply({ te: 'రికార్డింగ్ ప్లే కాలేదు.', en: 'Could not play this recording.' }));
  });
  $('eDelete').addEventListener('click', async () => {
    if (!openEntry) return;
    if (!confirm(`${rupee(openEntry.amount)} నమోదు తీసివేయాలా? దీన్ని తిరిగి తేలేము.\nRemove this entry? This cannot be undone.`)) return;
    await api(`/api/entries/${openEntry.id}`, { method: 'DELETE' });
    $('entryDialog').close();
    if ($('customerDialog').open && openCustomer) openCustomerPage(openCustomer.id);
    refresh();
  });

  /** One place that moves the conversation forward after the server answers. */
  function handle(resp) {
    if (resp.transcript !== undefined) setHeard(resp.transcript ? `“${resp.transcript}”` : '…');
    const r = resp.result;
    showData(resp);
    if (resp.state !== 'saved') showSaved(null);
    switch (resp.state) {
      case 'confirm':
        if (!state.pending) state.entryAudio = state.lastAudio;
        state.pending = r;
        state.failures = 0;
        showConfirm(r, resp.unusualAmount);
        showReply(resp.reply);
        break;
      case 'needs_info':
        // Keep a half-understood entry so the next words ("120 rupayalu", "Ramesh") can complete it.
        if (r && (r.intent !== 'unknown' || r.customer || r.amount !== null)) {
          if (!state.pending) state.entryAudio = state.lastAudio;
          state.pending = r;
        }
        state.failures += 1;
        showConfirm(null);
        showReply(resp.reply, (r && r.customerOptions) || [], r && r.possibleNewName, resp.choices || []);
        chime(false);
        break;
      case 'saved':
        state.hint = null;
        state.pending = null;
        state.failures = 0;
        showConfirm(null);
        showReply(null);
        showSaved(resp);
        chime(true);
        if (resp.entry) attachRecording(resp.entry.id).finally(refresh); else { state.entryAudio = null; refresh(); }
        break;
      case 'cancelled':
        state.hint = null;
        showConfirm(null);
        showReply(resp.reply);
        break;
      default:
        state.failures = 0;
        showConfirm(null);
        showReply(resp.reply);
    }
    $('manualCard').classList.toggle('hidden', state.failures < 2);
    if (state.talkAt === 'stock') $('talk').scrollIntoView({ block: 'start', behavior: 'smooth' });
    if (resp.reply) speak(resp.reply.te);
  }

  /** Upload the shopkeeper's own recording so the entry can be played back later. */
  async function attachRecording(entryId) {
    const blob = state.entryAudio;
    state.entryAudio = null;
    if (!blob || blob.size < 2000) return;
    try {
      await fetch(`/api/entries/${entryId}/audio`, { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob });
    } catch { /* the entry is saved either way */ }
  }

  function setHeard(text, live = false) {
    $('heard').textContent = text;
    $('heard').classList.toggle('live', live);
  }

  async function sendText(text) {
    if (!text || !text.trim()) {
      return handle({ state: 'needs_info', transcript: '', reply: { te: 'సరిగ్గా వినపడలేదు, మళ్ళీ చెప్పండి.', en: "Didn't hear clearly. Please say it again." } });
    }
    setHeard(`“${text}”`);
    busy(true);
    try {
      handle(await api('/api/understand', { method: 'POST', body: JSON.stringify({ text, pending: state.pending, hint: state.hint }) }));
    } catch (err) {
      showReply({ te: 'సర్వర్ జవాబు ఇవ్వలేదు. మళ్ళీ ప్రయత్నించండి.', en: `The server did not answer: ${err.message}` });
    } finally { busy(false); }
  }

  // ---------- Listening ----------
  const mic = $('mic');
  const sayStock = $('sayStock');
  const STOCK_LABEL = 'కొత్త సరుకు వచ్చిందా? చెప్పండి';
  const busy = (on) => {
    mic.classList.toggle('busy', on);
    sayStock.classList.toggle('busy', on);
    $('micLabel').textContent = on ? 'చూస్తోంది…' : 'మాట్లాడండి';
    if (state.talkAt === 'stock') $('sayStockLabel').textContent = on ? 'చూస్తోంది…' : STOCK_LABEL;
  };
  const listening = (on) => {
    mic.classList.toggle('listening', on);
    $('micLabel').textContent = on ? 'వింటోంది… ఆపడానికి నొక్కండి' : 'మాట్లాడండి';
    // The Stock screen's speak button shows the same state while adding stock there.
    sayStock.classList.toggle('listening', on && state.talkAt === 'stock');
    $('sayStockLabel').textContent = on && state.talkAt === 'stock' ? 'వింటోంది… ఆపడానికి నొక్కండి' : STOCK_LABEL;
  };

  /** The conversation (heard text, reply, confirm slip, saved card) appears on the screen you're using. */
  function placeTalk(where) {
    const talk = $('talk');
    if (where === 'stock') $('stockTalkSlot').appendChild(talk);
    else mic.before(talk);
    state.talkAt = where;
  }

  // Records audio in every mode: Sarvam transcribes it, and it is kept as the entry's voice receipt.
  const recorder = { media: null, chunks: [], stream: null, started: 0, timer: null, upload: false };
  async function startRecording({ upload }) {
    recorder.stream = await navigator.mediaDevices.getUserMedia({
      audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true },
    });
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
    recorder.media = new MediaRecorder(recorder.stream, mime ? { mimeType: mime } : undefined);
    recorder.chunks = [];
    recorder.upload = upload;
    recorder.media.ondataavailable = (e) => e.data.size && recorder.chunks.push(e.data);
    recorder.media.onstop = finishRecording;
    recorder.media.start();
    recorder.started = Date.now();
    recorder.timer = setTimeout(stopRecording, 15000); // hard cap: 15 seconds
    if (upload) watchSilence(recorder.stream);
  }

  // In Sarvam mode, stop by itself after 1.5 s of quiet once the person has started speaking.
  function watchSilence(stream) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      let heardVoice = false;
      let quietSince = 0;
      const tick = () => {
        if (!recorder.media || recorder.media.state !== 'recording') return;
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        if (Math.sqrt(sum / buf.length) > 0.04) { heardVoice = true; quietSince = 0; } else if (heardVoice) {
          quietSince = quietSince || Date.now();
          if (Date.now() - quietSince > 2200) return stopListening();
        }
        requestAnimationFrame(tick);
      };
      tick();
    } catch { /* optional */ }
  }

  function stopRecording() {
    clearTimeout(recorder.timer);
    if (recorder.media && recorder.media.state === 'recording') recorder.media.stop();
    if (recorder.stream) recorder.stream.getTracks().forEach((t) => t.stop());
  }

  async function finishRecording() {
    const tooShort = Date.now() - recorder.started < 500;
    const blob = new Blob(recorder.chunks, { type: (recorder.media && recorder.media.mimeType) || 'audio/webm' });
    recorder.media = null;
    state.lastAudio = tooShort ? null : blob;
    if (!recorder.upload) return; // browser mode: the text comes from speech recognition
    listening(false);
    if (tooShort) return setHeard('మైక్ నొక్కి తెలుగులో మాట్లాడండి');
    busy(true);
    try {
      const res = await fetch('/api/voice', {
        method: 'POST',
        headers: { 'Content-Type': blob.type, 'x-pending': encodeURIComponent(JSON.stringify(state.pending || null)), ...(state.hint ? { 'x-hint': state.hint } : {}) },
        body: blob,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || json.error);
      handle(json);
    } catch (err) {
      showReply({ te: 'వాయిస్ సర్వీస్ అందలేదు. టైప్ చేయండి లేదా మళ్ళీ చెప్పండి.', en: `Could not reach the speech service: ${err.message}` });
      state.failures += 1;
      $('manualCard').classList.toggle('hidden', state.failures < 2);
    } finally { busy(false); }
  }

  // Browser speech recognition (Chrome/Edge support te-IN), no key needed.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const SR_ERRORS = {
    'no-speech': { te: 'ఏమీ వినపడలేదు. మైక్ దగ్గరగా గట్టిగా చెప్పండి.', en: 'No speech heard. Speak a little louder, closer to the mic.' },
    'audio-capture': { te: 'మైక్ దొరకలేదు.', en: 'No microphone found. Check that a mic is connected and selected.' },
    'not-allowed': { te: 'మైక్ అనుమతి ఇవ్వండి.', en: 'Microphone blocked. Click the lock icon in the address bar and allow the microphone.' },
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
    // Keep listening through natural pauses; stop after ~2 s of quiet (or 7 s if nothing was said).
    recog.continuous = true;
    let quietTimer = null;
    const stopAfter = (ms) => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => { if (recog) recog.stop(); }, ms);
    };
    stopAfter(7000);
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
      stopAfter(2200);
    };
    recog.onerror = (e) => { if (e.error !== 'aborted') recogError = e.error; };
    recog.onend = () => {
      clearTimeout(quietTimer);
      active = false;
      listening(false);
      recog = null;
      stopRecording(); // the parallel voice-receipt recording
      // Releasing early can leave words that were heard but not yet "final": keep them.
      const text = (finalText || interimText).trim();
      if (text) return setTimeout(() => sendText(text), 250); // let the recording finish first
      showReply(SR_ERRORS[recogError] || SR_ERRORS['no-speech']);
      setHeard('…');
      chime(false);
    };
    recog.start();
    listening(true);
    // Keep a copy of the audio as proof. If the browser can't record alongside, that's fine.
    if (navigator.mediaDevices && window.MediaRecorder) startRecording({ upload: false }).catch(() => {});
  }

  // Tap to start (stops by itself on a pause), or press and hold, then release.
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
      if (state.mode === 'sarvam') { await startRecording({ upload: true }); listening(true); active = true; } else if (state.mode === 'browser') { startBrowserListening(); active = true; } else {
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
  mic.addEventListener('pointerdown', (e) => {
    if (!active) placeTalk('home');
    micDown(e);
  });
  mic.addEventListener('pointerup', micUp);
  mic.addEventListener('pointercancel', micUp);
  mic.addEventListener('contextmenu', (e) => e.preventDefault());
  // Laptop: Space works like the mic button.
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat && !['INPUT', 'BUTTON', 'A'].includes(document.activeElement.tagName) && $('view-home').classList.contains('active')) micDown(e);
  });
  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && !['INPUT', 'BUTTON', 'A'].includes(document.activeElement.tagName)) micUp();
  });

  // ---------- Buttons ----------
  $('btnYes').addEventListener('click', () => sendText('sare'));
  $('btnNo').addEventListener('click', () => sendText('kaadu'));
  $('options').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) sendText(b.dataset.name); });
  $('typeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    placeTalk('home');
    if (!(state.pending && state.pending.intent === 'stock_in')) state.hint = null;
    const v = $('typeInput').value;
    $('typeInput').value = '';
    state.lastAudio = null; // typed: no recording to keep
    sendText(v);
  });

  document.body.addEventListener('click', async (e) => {
    const play = e.target.closest('[data-play]');
    if (play) {
      if (playing) playing.pause();
      playing = new Audio(`/api/entries/${play.dataset.play}/audio`);
      playing.play().catch(() => showReply({ te: 'రికార్డింగ్ ప్లే కాలేదు.', en: 'Could not play this recording.' }));
      return;
    }
    const undo = e.target.closest('[data-undo], [data-undo-stock]');
    if (!undo) return;
    if (!confirm('ఈ నమోదు తీసివేయాలా? / Remove this entry?')) return;
    if (undo.dataset.undo) await api(`/api/entries/${undo.dataset.undo}`, { method: 'DELETE' });
    for (const id of (undo.dataset.undoStock || '').split(',').filter(Boolean)) {
      await api(`/api/stock/${id}`, { method: 'DELETE' });
    }
    if (undo.id === 'undoLast') {
      showSaved(null);
      showReply({ te: 'తీసివేశాను. మళ్ళీ చెప్పండి.', en: 'Removed. Say it again.' });
    } else if ($('customerDialog').open && openCustomer) {
      openCustomerPage(openCustomer.id); // refresh the customer page in place
    }
    refresh();
  });

  // Hand-entry fallback: customer chips + amount.
  $('manualCustomers').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.manualCustomer = Number(b.dataset.id);
    [...$('manualCustomers').children].forEach((x) => x.classList.toggle('on', x === b));
  });
  $('manualCard').querySelectorAll('[data-intent]').forEach((btn) => btn.addEventListener('click', async () => {
    const amount = Number($('manualAmount').value);
    if (!state.manualCustomer || !amount) return showReply({ te: 'కస్టమర్‌ని ఎంచుకుని, మొత్తం రాయండి.', en: 'Pick a customer and enter an amount.' });
    handle(await api('/api/entries', { method: 'POST', body: JSON.stringify({ customerId: state.manualCustomer, amount, intent: btn.dataset.intent }) }));
    $('manualAmount').value = '';
  }));

  // ---------- Tabs and lists ----------
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    const view = b.dataset.view;
    if (view === 'home') placeTalk('home');
    if (view === 'stock' && state.pending && state.pending.intent === 'stock_in') placeTalk('stock');
    showView(view);
    refresh();
  }));

  function renderCustomers() {
    const q = $('search').value.trim().toLowerCase();
    const list = state.customers.filter((c) => !q || c.name.toLowerCase().includes(q) || (c.latin || '').toLowerCase().includes(q));
    $('customers').innerHTML = list.map((c) => `<li data-cid="${c.id}" tabindex="0">${avatar(c.name)}<div class="main"><div class="who">${esc(c.name)}</div><div class="sub">${esc(c.latin || '')}${c.phone ? `, ${esc(c.phone)}` : ''}</div></div><div class="end"><div class="amt ${c.balance > 0 ? 'credit' : 'payment'}">${rupee(c.balance)}</div><div class="meta">${c.balance > 0 ? 'బాకీ' : 'బాకీ లేదు'}</div></div></li>`).join('')
      || '<li><span class="empty">ఈ పేరుతో ఎవరూ లేరు</span></li>';
    $('manualCustomers').innerHTML = state.customers.slice(0, 8).map((c) => `<button type="button" data-id="${c.id}" class="${state.manualCustomer === c.id ? 'on' : ''}">${esc(c.name)}</button>`).join('');
  }
  $('search').addEventListener('input', renderCustomers);

  let openCustomer = null;
  async function openCustomerPage(id) {
    const d = await api(`/api/customers/${id}`);
    openCustomer = d.customer;
    $('dName').textContent = d.customer.name;
    $('dBalance').textContent = d.balance > 0 ? `బాకీ ${rupee(d.balance)}` : 'ఏమీ బాకీ లేదు';
    $('dPhone').value = d.customer.phone || '';
    $('dStatement').href = d.statement.whatsapp;
    $('dEntries').innerHTML = d.entries.map((x) => entryRow(x, { withName: false })).join('') || '<li><span class="empty">ఇంకా నమోదులు లేవు</span></li>';
    if (!$('customerDialog').open) $('customerDialog').showModal();
  }
  $('customers').addEventListener('click', (e) => { const li = e.target.closest('[data-cid]'); if (li) openCustomerPage(li.dataset.cid); });
  $('customers').addEventListener('keydown', (e) => { const li = e.target.closest('[data-cid]'); if (li && e.key === 'Enter') openCustomerPage(li.dataset.cid); });
  $('customerDialog').addEventListener('close', async () => {
    if (openCustomer && $('dPhone').value !== (openCustomer.phone || '')) {
      await api(`/api/customers/${openCustomer.id}`, { method: 'PATCH', body: JSON.stringify({ phone: $('dPhone').value }) });
      refresh();
    }
    openCustomer = null;
  });

  async function refresh() {
    const [summary, customers, reminders, stock] = await Promise.all([api('/api/summary'), api('/api/customers'), api('/api/reminders'), api('/api/stock')]);
    renderStock(stock);
    $('tCredit').textContent = rupee(summary.totals.credit);
    $('tReceived').textContent = rupee(summary.totals.received);
    $('recent').innerHTML = summary.recent.map((e) => entryRow(e)).join('') || '<li><span class="empty">ఇంకా నమోదులు లేవు. మైక్ నొక్కి మొదలుపెట్టండి.</span></li>';
    state.customers = customers.customers;
    renderCustomers();
    const rem = reminders.reminders;
    $('remCount').textContent = rem.length;
    $('remCount').classList.toggle('hidden', !rem.length);
    $('reminders').innerHTML = rem.map((c) => `<li>${avatar(c.name)}<div class="main"><div class="who">${esc(c.name)}</div><div class="sub"><b class="amt credit">${rupee(c.balance)}</b> బాకీ, ${c.daysLate} రోజులు ఆలస్యం</div>${c.phone ? '' : '<div class="meta">ఫోన్ నంబర్ లేదు: WhatsApp లో కాంటాక్ట్ ఎంచుకోండి</div>'}</div><a class="wa-sm" href="${esc(c.whatsapp)}" target="_blank" rel="noopener">${WA_ICON}పంపండి</a></li>`).join('')
      || '<li><span class="empty">గడువు దాటిన బాకీలు లేవు.</span></li>';
  }

  // ---------- Stock screen ----------
  const qtyText = (p) => `${p.qty} ${esc(p.unit || '')}`.trim();
  function alertBlock(cls, title, sub, rows) {
    if (!rows.length) return '';
    return `<section class="alert ${cls}"><h3><span class="dot"></span>${title}<small>${sub}</small></h3><ul>${rows.join('')}</ul></section>`;
  }
  function renderStock(r) {
    $('sInvested').textContent = rupee(r.totals.invested);
    $('sWorth').textContent = rupee(r.totals.sales30);
    $('sProfit').textContent = rupee(r.totals.profit30);
    const attention = r.out.length + r.low.length + r.expiring.length;
    $('stockCount').textContent = attention;
    $('stockCount').classList.toggle('hidden', !attention);

    const runningOut = [...r.out, ...r.low].map((p) => `<li><span>${esc(p.name)}</span><span>${p.qty <= 0 ? 'అయిపోయింది' : `${qtyText(p)}, ~${p.daysLeft} రోజులు`}</span></li>`);
    const expiring = r.expiring.map((p) => `<li><span>${esc(p.name)} (${qtyText(p)})</span><span>${p.expiresInDays < 0 ? 'గడువు దాటింది' : p.expiresInDays === 0 ? 'ఈరోజే' : `${p.expiresInDays} రోజుల్లో`}</span></li>`);
    const avoid = r.avoid.map((p) => `<li><span>${esc(p.name)}</span><span>${p.avoid.map((a) => esc(a.te)).join(', ')}</span></li>`);
    $('alerts').innerHTML = alertBlock('out', 'అయిపోయినవి / తక్కువ ఉన్నవి', 'reorder soon', runningOut)
      + alertBlock('exp', 'గడువు దగ్గర పడింది', 'sell or return first', expiring)
      + alertBlock('avoid', 'మళ్ళీ కొనే ముందు ఆలోచించండి', 'slow or low profit', avoid);

    const max = Math.max(1, ...r.topSellers.map((p) => p.sold30));
    $('topSellers').innerHTML = r.topSellers.map((p) => `<li><div><div class="who">${esc(p.name)}</div><div class="bar"><i style="width:${Math.round((p.sold30 / max) * 100)}%"></i></div></div><span class="n">${p.sold30} ${esc(p.unit || '')}</span></li>`).join('')
      || '<li class="none"><span class="empty">అమ్మకాలు నమోదైన తర్వాత ఇక్కడ కనిపిస్తాయి.</span></li>';

    state.stockReport = r;
    renderStockList();
  }

  /** All-stock list, filtered by the search box (Telugu, English or romanised: పనీర్ / paneer / biyyam). */
  function renderStockList() {
    const r = state.stockReport;
    if (!r) return;
    const q = $('stockSearch').value.trim().toLowerCase();
    // While searching, results show right under the search box (alerts and top 10 step aside).
    $('stockInsights').classList.toggle('hidden', Boolean(q));
    const shown = !q ? r.products : r.products.filter((p) => [p.name, p.en, p.latin, p.key].some((f) => String(f || '').toLowerCase().includes(q)));
    $('stockCountLabel').textContent = q ? `${shown.length} / ${r.products.length}` : 'all stock';
    if (q && !shown.length) {
      $('stockList').innerHTML = `<li><span class="empty">"${esc(q)}" స్టాక్‌లో లేదు. పైన బటన్‌తో కొత్త సరుకుగా చేర్చండి.</span></li>`;
      return;
    }
    $('stockList').innerHTML = shown.map((p) => {
      const tag = p.flags.includes('out') ? '<span class="tag out">అయిపోయింది</span>' : p.flags.includes('low') ? '<span class="tag low">తక్కువ</span>' : p.flags.includes('expired') || p.flags.includes('expiring') ? '<span class="tag exp">గడువు</span>' : '';
      const price = p.cost || p.sell ? `${p.cost ? rupee(p.cost) : '?'} → ${p.sell ? rupee(p.sell) : '?'}${p.margin !== null ? ` (${p.margin}%)` : ''}` : 'ధర నమోదు లేదు';
      return `<li>${avatar(p.name, 'item')}<div class="main"><div class="who">${esc(p.name)}${tag}</div><div class="sub">${price}</div>${p.nextExpiry ? `<div class="meta">గడువు ${fmtDate(p.nextExpiry)}</div>` : ''}</div><div class="end"><div class="qty ${p.qty <= 0 ? 'zero' : ''}">${qtyText(p)}</div>${p.daysLeft !== null && p.qty > 0 ? `<div class="meta">~${p.daysLeft} రోజులు</div>` : ''}</div></li>`;
    }).join('') || '<li><span class="empty">ఇంకా సరుకు నమోదు లేదు. పైన బటన్ నొక్కి చెప్పండి.</span></li>';
  }

  $('stockSearch').addEventListener('input', renderStockList);
  // Voice search: say the item ("పనీర్") and the list filters to it.
  $('stockSearchMic').addEventListener('click', () => {
    if (!SR) { $('stockSearch').focus(); return; }
    const btn = $('stockSearchMic');
    const rec = new SR();
    rec.lang = 'te-IN';
    rec.interimResults = true;
    btn.classList.add('listening');
    rec.onresult = (e) => {
      const text = [...e.results].map((x) => x[0].transcript).join(' ').trim();
      $('stockSearch').value = text.replace(/[.?!।]+$/, '');
      renderStockList();
    };
    rec.onend = () => btn.classList.remove('listening');
    rec.onerror = () => btn.classList.remove('listening');
    try { rec.start(); } catch { btn.classList.remove('listening'); }
  });

  function showView(name) {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x.dataset.view === name));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
    window.scrollTo(0, 0);
  }
  // Typing new stock on the Stock screen: the confirmation appears right there, under the box.
  $('stockTypeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('stockTypeInput').value.trim();
    if (!v) return;
    $('stockTypeInput').value = '';
    state.lastAudio = null;
    // Continuing a stock entry ("95 కి అమ్ముతాను") keeps it; anything else starts a new one.
    if (!(state.pending && state.pending.intent === 'stock_in')) state.pending = null;
    placeTalk('stock');
    state.hint = 'stock';
    sendText(v);
  });

  // The Stock screen's speak button listens for new stock and answers on the same screen.
  document.querySelectorAll('[data-mic-go]').forEach((b) => b.addEventListener('click', (e) => {
    if (active) { micDown(e); return; } // second tap stops listening
    placeTalk('stock');
    state.hint = 'stock';
    if (!(state.pending && state.pending.intent === 'stock_in')) {
      state.pending = null;
      showConfirm(null);
      showSaved(null);
      showReply({ te: 'కొత్త సరుకు చెప్పండి: ఏది, ఎంత, ధర.', en: 'Say the new stock: what, how much, and the price.' });
    }
    micDown(e);
  }));

  // ---------- Start ----------
  async function init() {
    state.health = await api('/api/health');
    $('shopName').textContent = state.health.shopName;
    const badge = $('modeBadge');
    const canRecord = !!(navigator.mediaDevices && window.MediaRecorder);
    if (state.health.sarvam && canRecord) {
      state.mode = 'sarvam';
      badge.textContent = 'Sarvam వాయిస్';
      badge.className = 'mode ok';
    } else if (SR) {
      state.mode = 'browser';
      const isChromium = /Chrome|Edg\//.test(navigator.userAgent) && !/OPR|Brave/.test(navigator.userAgent);
      if (!isChromium) showReply({ te: 'తెలుగు వాయిస్ కోసం Google Chrome వాడండి.', en: 'For Telugu voice, open this page in Google Chrome. Safari and Firefox may not recognise Telugu.' });
      badge.textContent = 'బ్రౌజర్ వాయిస్ (key not set)';
      badge.className = 'mode';
      badge.title = state.health.keyMessage || '';
    } else {
      state.mode = 'type';
      badge.textContent = 'టైప్ మోడ్ (key not set)';
      badge.className = 'mode';
    }
    if ('speechSynthesis' in window) speechSynthesis.getVoices(); // warm up the voice list
    await refresh();
  }
  init().catch((err) => showReply({ te: 'సర్వర్ అందుబాటులో లేదు.', en: `Server not reachable: ${err.message}` }));
})();
