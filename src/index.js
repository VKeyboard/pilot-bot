import http from 'node:http';
import { Telegram } from './tg.js';
import { startWhatsApp, messageText, isVoice, mediaBuffer } from './wa.js';
import * as brain from './brain.js';
import * as store from './store.js';
import { fetchNews } from './news.js';

const TG_TOKEN = process.env.TELEGRAM_TOKEN || '';
const OWNER = String(process.env.OWNER_TG_ID || '');
const NEWS_CHANNEL = process.env.NEWS_CHANNEL || '@TechnologyWebsite';
const PORT = Number(process.env.PORT || 7860);
const WA_ENABLED = process.env.WHATSAPP_ENABLED === '1';

store.loadState();
await store.pullRemote();
const state = store.getState();
store.saveState();

const tg = new Telegram(TG_TOKEN);
await tg.init();
const BOT_USER = tg.me?.username || 'Pilot112_Bot';
const BOT_ID = tg.me?.id;

async function ownerNotify(text) {
  if (!OWNER) return;
  try { await tg.send(OWNER, text); } catch (e) { console.log('[owner] fail', e.message); }
}

const MENTION_RE = /(@[A-Za-z0-9_]{3,})|((^|\s)(يا\s+)?(pilot|بايلوت|بايلت|بيلوت|بيليت)(\s|$|،|,|\.|!|؟|\?))/i;
const QUESTION_RE = /(؟|\?|(^|\s)(ازاي|إزاي|ايه|إيه|مين|امتى|إمتى|فين|ليه|كام|هل|ممكن|عايز|محتاج|ساعدني|قولي|اشرح|فهمني|what|who|when|where|why|how|can you|could you|please)(\s|$))/i;
const ORDER_RE = /(امنع|ممنوع|مافيش|مش مسموح|التزم|خلي بالك|من دلوقتي|من الآن|أي حد|اي حد|لو حد عمل|قاعدة جديدة)/;
const BAN_RE = /(اطرد|اطرده|اطردي|امنعه|امنعي|اشيله|شيله|ban|kick)/i;
const IMAGE_RE = /(ارسم|ارسمل|اعمل (لي )?(صورة|صوره)|صمم (لي )?(صورة|صوره)|عايز (صورة|صوره)|draw|generate an? image|make an? image)/i;
const VOICE_CHANGE_RE = /(غير الصوت|غيّر الصوت|غير صوتك|غيّر صوتك|صوت تاني|صوت تانى)/i;

function cleanText(t, botUser) {
  return String(t || '')
    .replace(new RegExp(`@${botUser}`, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isAddressed(text, { isPrivate, replyToBot }) {
  if (isPrivate) return true;
  if (replyToBot) return true;
  return !!(text && MENTION_RE.test(text));
}

function imagePromptFrom(text) {
  if (!IMAGE_RE.test(text)) return null;
  const cleaned = text.replace(IMAGE_RE, ' ').replace(/^(لي|ليا)\s+/, '').trim();
  return cleaned.length > 3 ? cleaned : null;
}

async function isGroupAdmin(chatId, userId) {
  if (OWNER && String(userId) === OWNER) return true;
  const key = `tg:${chatId}`;
  const g = store.groupInfo(key) || {};
  const cache = g.adminCache || {};
  const hit = cache[String(userId)];
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.ok;
  const m = await tg.getChatMember(chatId, userId);
  const ok = !!(m && ['creator', 'administrator'].includes(m.status));
  g.adminCache = { ...cache, [String(userId)]: { ok, at: Date.now() } };
  store.setGroupInfo(key, g);
  return ok;
}

const VOICE_PICK = ['Charon', 'Puck', 'Kore', 'Fenrir', 'Aoede', 'Orus', 'Leda', 'Zephyr'];
const VOICE_LABEL = { Charon: 'راجل هادي', Puck: 'شبابي', Kore: 'ست', Fenrir: 'راجل جاد', Aoede: 'ست هادية', Orus: 'راجل واثق', Leda: 'بنت صغيرة', Zephyr: 'ست مشرقة' };

function voiceMenu() {
  return ['الأصوات المتاحة، ابعت رقم:', ...VOICE_PICK.map((v, i) => `${i + 1} ${v} (${VOICE_LABEL[v]})`), '', 'أو قول "غير الصوت" وأنا أغيّرها لوحدي.'].join('\n');
}

async function respond({ platform, chatId, userId, userName, text, wasVoice, groupKey, groupInfo, send, sendVoiceNote, sendPhoto, typing }) {
  const ukey = `${platform}:${userId}`;
  const u = store.user(ukey);
  if (userName) u.name = userName;
  u.seen = (u.seen || 0) + 1;
  u.last = Date.now();
  store.saveState();

  const imgPrompt = imagePromptFrom(text);
  if (imgPrompt) {
    try { await typing?.(); } catch {}
    const buf = await brain.image(imgPrompt);
    if (buf) { await sendPhoto(buf, ''); return; }
    await send('مش قادر أعمل الصورة دلوقتي، جرّب تاني.');
    return;
  }

  const ctx = groupInfo || (groupKey ? store.groupInfo(groupKey) : null);
  const system = brain.systemPrompt({ userName, group: ctx, orders: ctx?.orders });
  const history = store.chat(`${platform}:${chatId}`).history.slice(-12);
  store.pushHistory(`${platform}:${chatId}`, 'user', text);

  try { await typing?.(); } catch {}
  const out = await brain.reply({ system, history, text });
  store.pushHistory(`${platform}:${chatId}`, 'assistant', out);
  store.saveState();

  if (wasVoice) {
    const ogg = await brain.tts(out, u.voice || brain.DEFAULT_VOICE);
    if (ogg) { try { await sendVoiceNote(ogg); console.log('[sent] voice', ogg.length); return; } catch (e) { console.log('[voice] fail', e.message); } }
  }
  await send(out);
  console.log('[sent] text', out.length);
}

async function handleCommand({ cmd, arg, ukey, userId, send, sendVoiceNote, groupKey, groupInfo, platform, chatId }) {
  const u = store.user(ukey);
  const c = cmd.toLowerCase();

  if (c === 'start' || c === 'help') {
    await send([
      'أنا Pilot، شات بوت على تليجرام.',
      '',
      'ابعتلي رسالة نصية هرد عليك كتابة، وابعتلي فويس نوت هرد عليك فويس.',
      'أقدر أعملك صورة لو طلبت، ألخص وأترجم، وأوصف الصور والملفات واللينكات.',
      'في الجروبات بقرا القوانين وبرد على اللي يوجهلي كلام أو يسأل سؤال أقدر أجاوبه.',
      '',
      'أوامر: /voice تختار صوتك، /news أخبار، /rules قوانين الجروب، /reset تمسح الكلام السابق.'
    ].join('\n'));
    return true;
  }

  if (c === 'voice') {
    const pick = String(arg || '').trim();
    if (!pick) { await send(voiceMenu()); return true; }
    const idx = Number(pick);
    if (idx >= 1 && idx <= VOICE_PICK.length) {
      u.voice = VOICE_PICK[idx - 1];
      store.saveState();
      await send(`تمام، صوتك بقى ${u.voice}.`);
      const sample = await brain.tts('أهلاً، ده صوتي الجديد. تحب نكمل كده؟', u.voice);
      if (sample) await sendVoiceNote(sample);
      return true;
    }
    await send(voiceMenu());
    return true;
  }

  if (c === 'news') {
    const toChannel = /قناة|channel/i.test(String(arg || ''));
    await send(toChannel ? 'بجيب الأخبار وأنشرها على القناة...' : 'بجيب آخر الأخبار...');
    const items = await fetchNews(5);
    if (!items.length) { await send('مش لاقي أخبار دلوقتي، جرّب بعد شوية.'); return true; }
    const lines = [];
    for (const it of items) {
      const ar = await brain.translateToArabic(`${it.title}\n${it.desc}`);
      lines.push(`• ${ar || it.title}\n${it.link}`);
    }
    const digest = lines.join('\n\n');
    await send(digest);
    if (toChannel) {
      const r = await tg.send(NEWS_CHANNEL, digest);
      await send(r?.ok ? `اتنشرت على القناة: ${NEWS_CHANNEL}` : 'مش قدرت أنشر على القناة، اتأكد إن البوت أدمن فيها.');
    }
    return true;
  }

  if (c === 'rules') {
    if (!groupKey) { await send('الأمر ده جوه الجروبات بس.'); return true; }
    const g = store.groupInfo(groupKey) || {};
    const lines = [`قوانين "${g.title || 'الجروب'}":`, '', g.rules || g.description || 'مفيش قوانين مكتوبة.'];
    if (g.orders && g.orders.length) lines.push('', 'أوامر الأدمن:', ...g.orders.map(o => '- ' + o));
    await send(lines.join('\n'));
    return true;
  }

  if (c === 'status') { await send(`تليجرام: شغال (${tg.me?.username || '-'})`); return true; }

  if (c === 'reset') {
    store.chat(`${platform}:${chatId}`).history = [];
    store.saveState();
    await send('مسحت الكلام السابق.');
    return true;
  }
  return false;
}

async function cycleVoice({ ukey, send, sendVoiceNote }) {
  const u = store.user(ukey);
  const cur = u.voice || brain.DEFAULT_VOICE;
  const i = VOICE_PICK.indexOf(cur);
  const next = VOICE_PICK[(i + 1) % VOICE_PICK.length];
  u.voice = next;
  store.saveState();
  await send(`صوتك بقى ${next} (${VOICE_LABEL[next]}).`);
  const sample = await brain.tts('أهلاً، ده صوتي الجديد. تحب أغيره تاني؟ قول غير الصوت.', next);
  if (sample) await sendVoiceNote(sample);
}

function resolveUsername(groupInfo, text) {
  const m = String(text || '').match(/@([A-Za-z0-9_]{3,})/);
  if (!m || !groupInfo?.users) return null;
  return groupInfo.users[m[1].toLowerCase()] || null;
}

async function route(args) {
  try { return await routeInner(args); }
  catch (e) {
    console.log('[route-fail]', e?.message || e);
    try { await args.send('حصلت مشكلة عندي في الرد، جرّب تاني بعد لحظة.'); } catch {}
  }
}

async function routeInner({ platform, chatId, userId, userName, rawText, wasVoice, send, sendVoiceNote, sendPhoto, typing, groupKey, groupInfo, isPrivate, replyToBot, isAdmin, msgMeta }) {
  const text = cleanText(rawText, BOT_USER);
  const ukey = `${platform}:${userId}`;

  if (text.startsWith('/')) {
    const [cmdRaw, ...rest] = text.slice(1).split(' ');
    const cmd = cmdRaw.split('@')[0];
    const handled = await handleCommand({ cmd, arg: rest.join(' '), ukey, userId, send, sendVoiceNote, groupKey, groupInfo, platform, chatId });
    if (handled) return;
  }

  if (!text) return;

  if (groupKey && isAdmin) {
    if (BAN_RE.test(text)) {
      const target = msgMeta?.replyUserId || resolveUsername(groupInfo, text);
      if (target) {
        const r = await tg.call('banChatMember', { chat_id: chatId, user_id: target, revoke_messages: true });
        await send(r.ok ? 'اتطرد من الجروب.' : 'مش قدرت أطرده، لازم أكون أدمن وعندي صلاحية حظر الأعضاء.');
        return;
      }
    }
    if (ORDER_RE.test(text) && text.length > 10) {
      const g = store.groupInfo(groupKey) || groupInfo || {};
      g.orders = [...(g.orders || []), text.slice(0, 300)].slice(-20);
      store.setGroupInfo(groupKey, g);
      await send('تمام، سجلت الأمر وهلتزم بيه.');
      return;
    }
  }

  const addressed = isAddressed(rawText, { isPrivate, replyToBot });
  const general = !addressed && !isPrivate && groupInfo && groupInfo.autoAnswer !== false && QUESTION_RE.test(text) && text.length > 8;
  if (!addressed && !general) return;

  if (VOICE_CHANGE_RE.test(text) && text.length < 40) {
    await cycleVoice({ ukey, send, sendVoiceNote });
    return;
  }

  if (/(الأصوات المتاحة|الاصوات المتاحه|ايه الاصوات)/i.test(text) && text.length < 40) {
    await send(voiceMenu());
    return;
  }

  if (/(اخبار|أخبار)/i.test(text) && text.length < 25) {
    const handled = await handleCommand({ cmd: 'news', arg: '', ukey, userId, send, sendVoiceNote, groupKey, groupInfo, platform, chatId });
    if (handled) return;
  }

  console.log('[msg]', platform, 'chat=' + chatId, 'user=' + userId, 'voice=' + wasVoice, 'len=' + text.length);
  await respond({ platform, chatId, userId, userName, text, wasVoice, groupKey, groupInfo, send, sendVoiceNote, sendPhoto, typing });
  console.log('[replied]', platform, 'chat=' + chatId);
}

async function tgGroupInfo(chatId, chatObj) {
  const key = `tg:${chatId}`;
  const chat = chatObj || await tg.getChat(chatId);
  const prev = store.groupInfo(key) || {};
  const info = {
    ...prev,
    title: chat?.title || chat?.username || 'جروب',
    description: chat?.description || chat?.bio || prev.description || '',
    rules: chat?.pinned_message?.text || chat?.pinned_message?.caption || prev.rules || ''
  };
  store.setGroupInfo(key, info);
  return { key, info };
}

async function onTgMembership(mc) {
  const chat = mc.chat;
  if (!chat) return;
  const status = mc.new_chat_member?.status;
  if (['member', 'administrator'].includes(status)) {
    const { info } = await tgGroupInfo(chat.id, chat);
    const lines = [`أهلاً، أنا Pilot. اتضفت على "${info.title}".`];
    if (info.description) lines.push(`فهمت إن الجروب عن: ${info.description.slice(0, 400)}`);
    if (info.rules) lines.push(`وقوانينه: ${info.rules.slice(0, 600)}`);
    lines.push('هرد على اللي يوجهلي كلام أو يسأل سؤال أقدر أجاوبه. ولو انت أدمن وعايزني ألتزم بأوامر معينة، قولها وأنا أسجلها.');
    await tg.send(chat.id, lines.join('\n\n'));
    await ownerNotify(`اتضفت على جروب: ${info.title}`);
  }
}

async function onTgUpdate(u) {
  if (u.my_chat_member) { await onTgMembership(u.my_chat_member); return; }
  const msg = u.message || u.channel_post || u.edited_message;
  if (!msg || !msg.chat) return;
  const chat = msg.chat;
  if (msg.from?.is_bot) return;
  const isPrivate = chat.type === 'private';
  const isGroup = chat.type === 'group' || chat.type === 'supergroup';
  const isChannel = chat.type === 'channel';
  const userId = msg.from?.id || chat.id;
  const userName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || chat.title || '';

  let text = msg.text || msg.caption || '';
  let wasVoice = false;

  const photo = msg.photo && msg.photo[msg.photo.length - 1];
  if (photo) {
    const buf = await tg.downloadFile(photo.file_id);
    if (buf) {
      await tg.typing(chat.id);
      const desc = await brain.vision(buf, 'image/jpeg');
      if (desc) text = `[بعت صورة: ${desc}]\n${text}`;
    }
  }
  const voiceObj = msg.voice || msg.audio || msg.video_note;
  if (voiceObj) {
    const buf = await tg.downloadFile(voiceObj.file_id);
    if (buf) {
      await tg.typing(chat.id);
      const t = await brain.stt(buf, voiceObj.mime_type || 'audio/ogg', 'voice.ogg');
      if (!t) { await tg.send(chat.id, 'مسمعتش الصوت كويس، ابعته تاني أو اكتبه.'); return; }
      text = t;
      wasVoice = true;
    }
  }
  const doc = msg.document;
  if (doc) {
    const buf = await tg.downloadFile(doc.file_id);
    if (buf && buf.length < 8 * 1024 * 1024) {
      await tg.typing(chat.id);
      const t = await brain.describeFile(buf, doc.mime_type || 'application/octet-stream', doc.file_name || 'file');
      if (t) text = `[بعت ملف ${doc.file_name || ''}: ${t}]\n${text}`;
    }
  }

  if (isChannel && !text.startsWith('/')) return;
  if (isGroup && !text) return;

  const groupKey = isGroup || isChannel ? `tg:${chat.id}` : null;
  let groupInfo = groupKey ? store.groupInfo(groupKey) : null;
  if (groupKey && (!groupInfo || Date.now() - (groupInfo.at || 0) > 6 * 3600 * 1000)) {
    const r = await tgGroupInfo(chat.id, chat);
    groupInfo = r.info;
  }
  if (groupKey && msg.from?.username) {
    const g = store.groupInfo(groupKey) || {};
    g.users = { ...(g.users || {}), [msg.from.username.toLowerCase()]: msg.from.id };
    store.setGroupInfo(groupKey, g);
    groupInfo = store.groupInfo(groupKey);
  }

  const replyToBot = msg.reply_to_message?.from?.id === BOT_ID;
  const isAdmin = groupKey ? await isGroupAdmin(chat.id, userId) : false;

  await route({
    platform: 'tg', chatId: chat.id, userId, userName, rawText: text, wasVoice,
    send: (t) => tg.send(chat.id, t, msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {}),
    sendVoiceNote: (ogg) => tg.sendVoice(chat.id, ogg),
    sendPhoto: (buf, cap) => tg.sendPhoto(chat.id, buf, cap),
    typing: () => tg.typing(chat.id),
    groupKey, groupInfo, isPrivate, replyToBot, isAdmin,
    msgMeta: { replyUserId: msg.reply_to_message?.from?.id }
  });
}

function waJidUser(jid) { return String(jid || '').split('@')[0].split(':')[0]; }

async function onWaMessage(sock, m) {
  if (!m.message || m.key.fromMe) return;
  const jid = m.key.remoteJid || '';
  if (!jid || jid === 'status@broadcast') return;
  const isGroup = jid.endsWith('@g.us');
  const senderJid = isGroup ? (m.key.participant || '') : jid;

  let text = messageText(m);
  let wasVoice = false;
  if (isVoice(m)) {
    const buf = await mediaBuffer(sock, m);
    if (buf) {
      const t = await brain.stt(buf, 'audio/ogg', 'voice.ogg');
      if (!t) return;
      text = t;
      wasVoice = true;
    }
  }
  if (!text) return;

  const ctx = m.message?.extendedTextMessage?.contextInfo || {};
  const replyToBot = waJidUser(ctx.participant || '') === waJidUser(sock.user?.id || '');

  await route({
    platform: 'wa', chatId: jid, userId: senderJid, userName: m.pushName || '', rawText: text, wasVoice,
    send: (t) => sock.sendMessage(jid, { text: t }, { quoted: m }),
    sendVoiceNote: (ogg) => sock.sendMessage(jid, { audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: m }),
    sendPhoto: (buf, cap) => sock.sendMessage(jid, { image: buf, caption: cap || undefined }, { quoted: m }),
    typing: () => sock.sendPresenceUpdate('composing', jid),
    groupKey: isGroup ? `wa:${jid}` : null,
    groupInfo: isGroup ? store.groupInfo(`wa:${jid}`) : null,
    isPrivate: !isGroup, replyToBot, isAdmin: false
  });
}

async function onWaGroupEvent(sock, g) {
  const key = `wa:${g.id}`;
  store.setGroupInfo(key, { ...(store.groupInfo(key) || {}), title: g.subject || '', description: g.desc || '' });
}

export { route, handleCommand };

const NO_START = process.env.PILOT_NO_START === '1';

const server = NO_START ? null : http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, tg: tg.me?.username || null, up: Math.round(process.uptime()) }));
    return;
  }
  if (req.url.startsWith('/wa/')) {
    const u = new URL(req.url, 'http://x');
    const k = u.searchParams.get('k');
    if (!process.env.SELFTEST_KEY || k !== process.env.SELFTEST_KEY) { res.writeHead(403); res.end('no'); return; }
    (async () => {
      try {
        const sock = globalThis.__wa;
        if (!sock) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'whatsapp not started' })); return; }
        if (u.pathname === '/wa/status') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ registered: !!sock.authState?.creds?.registered, user: sock.user?.id || null, connected: !!sock.ws?.isOpen }));
          return;
        }
        if (u.pathname === '/wa/pair') {
          const phone = (u.searchParams.get('phone') || process.env.WHATSAPP_NUMBER || '').replace(/[^0-9]/g, '');
          const code = await sock.requestPairingCode(phone);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ phone, code, pretty: String(code).replace(/(.{4})(.{4})/, '$1-$2') }));
          return;
        }
        if (u.pathname === '/wa/qr') {
          const qr = globalThis.__lastQr;
          if (!qr) { res.writeHead(404); res.end('no qr'); return; }
          const QR = (await import('qrcode')).default;
          const buf = await QR.toBuffer(qr, { width: 700 });
          res.writeHead(200, { 'Content-Type': 'image/png' });
          res.end(buf);
          return;
        }
        res.writeHead(404); res.end('unknown');
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return;
  }
  if (req.url.startsWith('/selftest')) {
    const k = new URL(req.url, 'http://x').searchParams.get('k');
    if (!process.env.SELFTEST_KEY || k !== process.env.SELFTEST_KEY) { res.writeHead(403); res.end('no'); return; }
    (async () => {
      const out = {};
      try { const t0 = Date.now(); const r = await brain.reply({ system: 'انت شات بوت. رد بسطر واحد.', text: 'قول تمام' }); out.text = { ms: Date.now() - t0, sample: r.slice(0, 80) }; } catch (e) { out.text = { error: e.message }; }
      try { const t0 = Date.now(); const o = await brain.tts('اختبار الصوت', 'Charon'); out.tts = { ms: Date.now() - t0, bytes: o ? o.length : 0 }; } catch (e) { out.tts = { error: e.message }; }
      try { const t0 = Date.now(); const b = await brain.image('قطة صغيرة'); out.image = { ms: Date.now() - t0, bytes: b ? b.length : 0 }; } catch (e) { out.image = { error: e.message }; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    })();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Pilot is running\n');
});
server?.listen(PORT, '0.0.0.0', () => console.log('[http] listening on', PORT));

if (TG_TOKEN && !NO_START) {
  tg.poll(onTgUpdate).catch(e => console.log('[tg] poll crashed', e.message));
}

if (WA_ENABLED && !NO_START) {
  const bucket = state.wa || (state.wa = {});
  startWhatsApp({ bucket, save: () => store.saveState(), onPairingCode: async () => {}, onMessage: onWaMessage, onGroupEvent: onWaGroupEvent })
    .then(() => console.log('[wa] started')).catch(e => console.log('[wa] start fail', e.message));
}

if (!NO_START) await ownerNotify('Pilot شغال.');

process.on('unhandledRejection', (e) => console.log('[unhandled]', e?.message || e));
process.on('uncaughtException', (e) => console.log('[uncaught]', e?.message || e));
