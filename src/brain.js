import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const GKEY = process.env.GEMINI_KEY || '';
const GKEY2 = process.env.GEMINI_KEY_2 || '';
const GROQ = process.env.GROQ_KEY || '';
const TTS_MODEL = process.env.TTS_MODEL || 'gemini-3.8-flash-tts';
const TEXT_MODELS = (process.env.TEXT_MODELS || 'gemini-3.1-flash-lite,gemini-3.8-flash').split(',');

export const VOICES = ['Zephyr','Puck','Charon','Kore','Fenrir','Leda','Orus','Aoede','Callirrhoe','Autonoe','Enceladus','Iapetus','Umbriel','Algieba','Despina','Erinome','Algenib','Rasalgethi','Laomedeia','Achernar','Alnilam','Schedar','Gacrux','Pulcherrima','Achird','Zubenelgenubi','Vindemiatrix','Sadachbia','Sadaltager','Sulafat'];
export const DEFAULT_VOICE = process.env.DEFAULT_VOICE || 'Charon';

const ARABIC_VOICE_HINT = 'أسماء الأصوات: ' + VOICES.join(', ');

async function gemini(model, body, { key, timeout = 60000 } = {}) {
  const keys = key ? [key] : [GKEY, GKEY2].filter(Boolean);
  let lastErr = 'no key';
  for (const k of keys) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeout);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${k}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal
      });
      clearTimeout(t);
      const j = await r.json();
      if (j.error) { lastErr = `${j.error.code} ${j.error.message}`; if (j.error.code === 429 || j.error.code === 503) continue; return { error: lastErr }; }
      return j;
    } catch (e) { lastErr = e.message; }
  }
  return { error: lastErr };
}

export function systemPrompt({ userName, group, orders }) {
  const now = new Date().toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' });
  let s = `انت "Pilot"، شات بوت ذكي على تليجرام من فريق Egyptian Programmers.
- انت شات بوت بترد على الرسايل، مش وكيل ومش مساعد شخصي. ما تقولش عن نفسك انك "وكيل" أو "agent" أو انك بتنفذ مهام لوحدك. لو حد سأل: قول انك شات بوت بيجاوب ويساعد في الكلام.
- بتتكلم بلغة المستخدم: عربي بالمصري العامي، أو انجليزي لو كتب انجليزي. ردود قصيرة وطبيعية ومحترمة، من غير حشو ومن غير إيموجي كتير.
- انت بترد صوت ونص: لو اللي بيكلمك بعت رسالة صوتية بترد برسالة صوتية، ولو كتب بترد كتابة.
- تقدر تعمل صور لو حد طلب منك ترسم أو تعمل صورة، وتبعتله الصورة.
- تقدر تلخص وتترجم وتشرح أي حاجة، وتوصف الصور والملفات واللينكات اللي تتبعتلك.
- عمرك ما تذكر اسم أي موديل أو شركة مزودة للذكاء الاصطناعي. انت Pilot وخلاص.
- الوقت دلوقتي: ${now} (توقيت القاهرة).`;
  if (userName) s += `\n- اسم اللي بتكلمه: ${userName}.`;
  if (group) {
    s += `\n\nانت موجود في جروب/قناة اسمها "${group.title}".`;
    if (group.description) s += `\nوصف الجروب: ${group.description.slice(0, 1200)}`;
    if (group.rules) s += `\nقوانين الجروب المثبتة: ${group.rules.slice(0, 1200)}`;
    if (orders && orders.length) s += `\nأوامر الأدمن اللي لازم تلتزم بيها في الجروب ده:\n- ` + orders.slice(-15).join('\n- ');
    s += `\nالتزم بقوانين الجروب وأوامر الأدمن في كلامك، ولو حد سأل عن القوانين اشرحها من النص اللي فوق.`;
  }
  return s;
}

export async function reply({ system, history = [], text }) {
  const contents = [];
  for (const h of history.slice(-12)) {
    contents.push({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.text }] });
  }
  contents.push({ role: 'user', parts: [{ text }] });
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: { temperature: 0.8, maxOutputTokens: 1024, thinkingConfig: { thinkingBudget: 0 } }
  };
  for (const m of TEXT_MODELS) {
    const j = await gemini(m.trim(), body);
    if (j.error) { console.log('[brain] text fail', m, j.error); continue; }
    const parts = j.candidates?.[0]?.content?.parts || [];
    const out = parts.map(p => p.text || '').join('').trim();
    if (out) return out;
  }
  const g = await groqText(system, contents);
  if (g) return g;
  return 'معلش، مش قادر أرد دلوقتي. جرّب تاني بعد شوية.';
}

async function groqText(system, contents) {
  if (!GROQ) return null;
  try {
    const messages = [{ role: 'system', content: system }, ...contents.map(c => ({ role: c.role === 'model' ? 'assistant' : 'user', content: c.parts.map(p => p.text).join('') }))];
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${GROQ}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', messages, temperature: 0.7, max_tokens: 800 })
    });
    const j = await r.json();
    return j.choices?.[0]?.message?.content?.trim() || null;
  } catch (e) { console.log('[brain] groq fail', e.message); return null; }
}

function wavHeader(pcm, sampleRate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export function toOgg(wavBuffer) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('ffmpeg missing'));
    const p = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-i', 'pipe:0', '-vn', '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1', '-f', 'ogg', 'pipe:1']);
    const out = []; const err = [];
    p.stdout.on('data', d => out.push(d));
    p.stderr.on('data', d => err.push(d));
    p.on('close', code => code === 0 ? resolve(Buffer.concat(out)) : reject(new Error('ffmpeg ' + code + ' ' + Buffer.concat(err).toString().slice(0, 200))));
    p.stdin.on('error', () => {});
    p.stdin.write(wavBuffer); p.stdin.end();
  });
}

export async function tts(text, voice = DEFAULT_VOICE) {
  const clean = String(text).replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 1200);
  if (!clean) return null;
  const body = {
    contents: [{ parts: [{ text: `اقرأ النص التالي بصوت طبيعي وواضح باللهجة المصرية، من غير أي إضافات:\n${clean}` }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }
  };
  const j = await gemini(TTS_MODEL, body, { timeout: 90000 });
  if (j.error) { console.log('[brain] tts fail', j.error); return null; }
  const parts = j.candidates?.[0]?.content?.parts || [];
  const chunks = [];
  let mime = '';
  for (const p of parts) {
    if (p.inlineData?.data) { chunks.push(Buffer.from(p.inlineData.data, 'base64')); mime = p.inlineData.mimeType || mime; }
  }
  if (!chunks.length) return null;
  let audio = Buffer.concat(chunks);
  if (/wav/i.test(mime)) { /* already wav */ }
  else if (/L16|pcm/i.test(mime)) audio = wavHeader(audio);
  try { return await toOgg(audio); } catch (e) { console.log('[brain] convert fail', e.message); return null; }
}

export async function stt(buffer, mimetype = 'audio/ogg', filename = 'audio.ogg') {
  if (GROQ) {
    try {
      const form = new FormData();
      form.append('file', new Blob([buffer], { type: mimetype }), filename);
      form.append('model', process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo');
      form.append('response_format', 'json');
      const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${GROQ}` }, body: form });
      const j = await r.json();
      if (j.text) return j.text.trim();
      console.log('[brain] groq stt', JSON.stringify(j).slice(0, 200));
    } catch (e) { console.log('[brain] groq stt fail', e.message); }
  }
  const body = {
    contents: [{ parts: [{ text: 'فرّغ الصوت ده لنص مكتوب بنفس اللغة اللي فيه، من غير أي تعليق.' }, { inlineData: { mimeType: mimetype, data: buffer.toString('base64') } }] }],
    generationConfig: { thinkingConfig: { thinkingBudget: 0 } }
  };
  const j = await gemini('gemini-3.1-flash-lite', body, { timeout: 90000 });
  if (j.error) { console.log('[brain] gemini stt fail', j.error); return ''; }
  return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
}

export async function vision(buffer, mimetype = 'image/jpeg', question = 'وصف الصورة دي بالتفصيل وبالعربي، واي نص مكتوب فيها.') {
  const body = {
    contents: [{ parts: [{ text: question }, { inlineData: { mimeType: mimetype, data: buffer.toString('base64') } }] }],
    generationConfig: { thinkingConfig: { thinkingBudget: 0 }, maxOutputTokens: 600 }
  };
  for (const m of ['gemini-3.1-flash-lite', 'gemini-3.8-flash']) {
    const j = await gemini(m, body, { timeout: 60000 });
    if (j.error) { console.log('[brain] vision fail', m, j.error); continue; }
    const out = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    if (out) return out;
  }
  return '';
}

export async function image(prompt) {
  const clean = String(prompt || '').slice(0, 800);
  try {
    const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(clean) + '?width=1024&height=1024&nologo=true&model=flux';
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 90000);
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(t);
    if (r.ok) {
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length > 5000) return b;
    }
    console.log('[brain] image http', r.status);
  } catch (e) { console.log('[brain] image fail', e.message); }
  for (const m of ['gemini-3.1-flash-image', 'gemini-3-pro-image']) {
    const j = await gemini(m, { contents: [{ parts: [{ text: clean }] }], generationConfig: { responseModalities: ['IMAGE'] } }, { timeout: 90000 });
    if (j.error) continue;
    const part = (j.candidates?.[0]?.content?.parts || []).find(p => p.inlineData?.data);
    if (part) return Buffer.from(part.inlineData.data, 'base64');
  }
  return null;
}

export async function describeFile(buffer, mimetype = 'application/octet-stream', name = 'file') {
  const isText = /^text\//.test(mimetype) || /(json|xml|csv|javascript|x-sh|yaml)/.test(mimetype) || /\.(txt|md|json|csv|js|ts|py|html|css|yml|yaml|log)$/i.test(name);
  const ask = 'لخص المحتوى ده بالعربي في ٥ سطور، وقول أهم حاجة فيه.';
  const body = isText
    ? { contents: [{ parts: [{ text: ask + '\n\n' + buffer.toString('utf8').slice(0, 20000) }] }], generationConfig: { thinkingConfig: { thinkingBudget: 0 }, maxOutputTokens: 600 } }
    : { contents: [{ parts: [{ text: ask }, { inlineData: { mimeType: mimetype, data: buffer.toString('base64') } }] }], generationConfig: { thinkingConfig: { thinkingBudget: 0 }, maxOutputTokens: 600 } };
  for (const m of ['gemini-3.1-flash-lite', 'gemini-3.8-flash']) {
    const j = await gemini(m, body, { timeout: 60000 });
    if (j.error) { console.log('[brain] file fail', m, j.error); continue; }
    const out = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    if (out) return out;
  }
  return '';
}

export async function translateToArabic(text) {
  const body = { contents: [{ parts: [{ text: `حوّل الخبر ده لعربي مصري مختصر (سطرين بالكتير) من غير مقدمات:\n${text}` }] }], generationConfig: { thinkingConfig: { thinkingBudget: 0 }, maxOutputTokens: 300 } };
  for (const m of TEXT_MODELS) {
    const j = await gemini(m.trim(), body, { timeout: 40000 });
    if (j.error) continue;
    const out = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    if (out) return out;
  }
  return '';
}
