// Sarvam AI client: Telugu speech-to-text, an LLM for hard sentences, and Telugu text-to-speech.
// Every function is optional. Without SARVAM_API_KEY the app uses the browser's own
// speech features and the rule-based parser, so it always starts and always works.

const BASE = 'https://api.sarvam.ai';
const TIMEOUT_MS = 12000;

const config = () => ({
  key: process.env.SARVAM_API_KEY || '',
  sttModel: process.env.SARVAM_STT_MODEL || '', // empty = Sarvam's current default model
  llmModel: process.env.SARVAM_LLM_MODEL || 'sarvam-105b',
  ttsModel: process.env.SARVAM_TTS_MODEL || 'bulbul:v3',
  ttsSpeaker: process.env.SARVAM_TTS_SPEAKER || '',
});

const enabled = () => Boolean(config().key);

class KeyNotSetError extends Error {
  constructor() { super('Sarvam API key not set'); this.code = 'KEY_NOT_SET'; }
}

async function call(path, init) {
  const { key } = config();
  if (!key) throw new KeyNotSetError();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { 'api-subscription-key': key, ...(init.headers || {}) },
      signal: ctrl.signal,
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`Sarvam ${path} failed (${res.status}): ${body.slice(0, 200)}`);
    return JSON.parse(body);
  } finally {
    clearTimeout(timer);
  }
}

/** Telugu speech (any browser recording format, e.g. webm/opus) to text. */
async function transcribe(audioBuffer, mimeType = 'audio/webm') {
  const { sttModel } = config();
  const ext = (mimeType.split('/')[1] || 'webm').split(';')[0];
  const form = new FormData();
  form.append('file', new Blob([audioBuffer], { type: mimeType.split(';')[0] }), `speech.${ext}`);
  form.append('language_code', 'te-IN');
  if (sttModel) form.append('model', sttModel);
  const json = await call('/speech-to-text', { method: 'POST', body: form });
  return (json.transcript || '').trim();
}

const EXTRACT_PROMPT = `You read one sentence spoken by a kirana shop owner in Telugu (may be Telugu script, romanised Telugu, or mixed with English/Hindi words) and return ONLY a JSON object, no explanation:
{"intent": "credit" | "payment" | "cash_sale" | "query" | "unknown",
 "customer": "name as spoken, without garu/ki/ku endings, or null",
 "amount": number in rupees or null,
 "items": [{"qty": number, "unit": "kg/litre/packet/...", "name": "item"}],
 "due_in_days": number or null,
 "query": "customer_balance" | "today_credit" | "today_received" | "today_summary" | "top_debtors" | null}
Rules: credit = customer took goods and will pay later (appu, baaki, repu istadu). payment = customer paid money owed (icchadu, kattadu, UPI lo icchadu). cash_sale = took goods and paid now. Numbers may be words: nooru/vanda=100, noota iravai=120, "one twenty"=120. repu=1 day, ellundi=2, vacche vaaram=7. Quantities with kilo/litre/packet are items, not the amount.`;

/** Ask the LLM to read a sentence the rules could not pin down. Returns parsed JSON or null. */
async function extract(text, customerNames = []) {
  const { llmModel } = config();
  const json = await call('/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: llmModel,
      temperature: 0,
      max_tokens: 400,
      messages: [
        { role: 'system', content: EXTRACT_PROMPT },
        { role: 'user', content: `Known customers: ${customerNames.join(', ') || 'none'}\nSentence: ${text}` },
      ],
    }),
  });
  const content = json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
  if (!content) return null;
  const withoutThinking = content.replace(/<think>[\s\S]*?<\/think>/g, '');
  const match = withoutThinking.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

/** Telugu text to speech. Returns base64 WAV audio. */
async function speak(text) {
  const { ttsModel, ttsSpeaker } = config();
  const body = { text: text.slice(0, 1500), target_language_code: 'te-IN', model: ttsModel };
  if (ttsSpeaker) body.speaker = ttsSpeaker;
  const json = await call('/text-to-speech', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (json.audios && json.audios[0]) || null;
}

module.exports = { enabled, transcribe, extract, speak, KeyNotSetError };
