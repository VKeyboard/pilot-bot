const API = (token) => `https://api.telegram.org/bot${token}`;

export class Telegram {
  constructor(token) { this.token = token; this.base = API(token); this.me = null; this.offset = 0; this.running = false; }

  async call(method, params = {}, timeout = 30000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetch(`${this.base}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: ctl.signal });
      const j = await r.json();
      if (!j.ok) { console.log('[tg]', method, 'error', j.error_code, j.description); }
      return j;
    } catch (e) { console.log('[tg]', method, 'fail', e.message); return { ok: false, error: e.message }; }
    finally { clearTimeout(t); }
  }

  async init() {
    const j = await this.call('getMe');
    if (j.ok) { this.me = j.result; console.log('[tg] bot', this.me.username, this.me.id); }
    await this.call('deleteWebhook', { drop_pending_updates: false });
    await this.call('setMyCommands', { commands: [
      { command: 'start', description: 'ابدأ من الأول' },
      { command: 'voice', description: 'اختار صوت الرد' },
      { command: 'news', description: 'انشر آخر الأخبار' },
      { command: 'rules', description: 'اقرأ قوانين الجروب' },
      { command: 'status', description: 'حالة البوت' },
      { command: 'reset', description: 'امسح الذاكرة' },
      { command: 'help', description: 'المساعدة' }
    ] });
    return this.me;
  }

  async send(chatId, text, extra = {}) {
    const chunks = splitText(text, 4000);
    let last = null;
    for (const c of chunks) {
      last = await this.call('sendMessage', { chat_id: chatId, text: c, link_preview_options: { is_disabled: false }, ...extra });
    }
    return last;
  }

  async sendVoice(chatId, oggBuffer, extra = {}) {
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    fd.append('voice', new Blob([oggBuffer], { type: 'audio/ogg' }), 'pilot.ogg');
    for (const [k, v] of Object.entries(extra)) fd.append(k, String(v));
    const r = await fetch(`${this.base}/sendVoice`, { method: 'POST', body: fd });
    const j = await r.json();
    if (!j.ok) console.log('[tg] sendVoice error', j.error_code, j.description);
    return j;
  }

  async sendPhoto(chatId, buffer, caption = '') {
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    fd.append('photo', new Blob([buffer], { type: 'image/jpeg' }), 'pilot.jpg');
    if (caption) fd.append('caption', caption);
    const r = await fetch(`${this.base}/sendPhoto`, { method: 'POST', body: fd });
    const j = await r.json();
    if (!j.ok) console.log('[tg] sendPhoto error', j.error_code, j.description);
    return j;
  }

  async typing(chatId) { return this.call('sendChatAction', { chat_id: chatId, action: 'typing' }); }
  async uploading(chatId) { return this.call('sendChatAction', { chat_id: chatId, action: 'record_voice' }); }

  async getChat(chatId) { const j = await this.call('getChat', { chat_id: chatId }); return j.ok ? j.result : null; }
  async getChatMember(chatId, userId) { const j = await this.call('getChatMember', { chat_id: chatId, user_id: userId }); return j.ok ? j.result : null; }

  async downloadFile(fileId) {
    const j = await this.call('getFile', { file_id: fileId });
    if (!j.ok) return null;
    const r = await fetch(`https://api.telegram.org/file/bot${this.token}/${j.result.file_path}`);
    if (!r.ok) return null;
    return Buffer.from(await r.arrayBuffer());
  }

  async poll(handler) {
    this.running = true;
    while (this.running) {
      const j = await this.call('getUpdates', { offset: this.offset, timeout: 50, allowed_updates: ['message', 'channel_post', 'my_chat_member', 'edited_message'] }, 70000);
      if (!j.ok) { await sleep(3000); continue; }
      for (const u of j.result || []) {
        this.offset = u.update_id + 1;
        try { await handler(u); } catch (e) { console.log('[tg] handler fail', e.message); }
      }
    }
  }
}

export function splitText(text, max = 4000) {
  const t = String(text || '').trim();
  if (t.length <= max) return [t];
  const out = [];
  let rest = t;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
