import http from 'node:http';
import { Telegram, sleep } from './tg.js';
import { startWhatsApp, messageText, isVoice, mediaBuffer, groupMeta, requestPairingCode, waStatus } from './wa.js';
import * as brain from './brain.js';
import * as store from './store.js';
import { fetchNews } from './news.js';

const TG_TOKEN = process.env.TELEGRAM_TOKEN || '';
const OWNER = String(process.env.OWNER_TG_ID || '');
const NEWS_CHANNEL = process.env.NEWS_CHANNEL || '@TechnologyWebsite';
const PORT = Number(process.env.PORT || 7860);

store.loadState();
await store.pullRemote();
const state = store.getState();
store.saveState();

const tg = new Telegram(TG_TOKEN);
await tg.init();
const BOT_USER = tg.me?.username || 'Pilot112_Bot';

async function ownerNotify(text) {
  if (!OWNER) return;
  try { await tg.send(OWNER, text); } catch (e) { console.log('[owner] fail', e.message); }
}

const MENTION_RE = /(@[A-Za-z0-9_]{3,})|((^|\s)(يا\s+)?(pilot|بايلوت|بايلت|بيلوت|بيليت)(\s|$|،|,|\.|!|؟|\?))/i;

function cleanText(t, botUser) {
  return String(t || '')
    .replace(new RegExp(`@${botUser}`, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isAddressed(text, { isPrivate, replyToBot, botUser }) {
  if (isPrivate) return true;
  if (replyToBot) return true;
  if (text && MENTION_RE.test(text)) return true;
  return false;
}

async function groupContextFor(key) {
  return store.groupInfo(key);
}

async function say({ platform, chatId, userId, userName, text, wasVoice, send, sendVoiceNote, typing, groupKey, groupInfo, isPrivate }) {
  const ukey = `${platform}:${userId}`;
  const u = store.user(ukey);
  if (userName) u.name = userName;
  u.seen = (u.seen || 0) + 1;
  u.last = Date.now();
  store.saveState();

  const system = brain.systemPrompt({ userName, group: groupInfo || (groupKey ? store.groupInfo(groupKey) : null) });
  const history = store.chat(`${platform}:${chatId}`).history.slice(-12);
  store.pushHistory(`${platform}:${chatId}`, 'user', text);

  try { await typing?.(); } catch {}
  const out = await brain.reply({ system, history, text });
  store.pushHistory(`${platform}:${chatId}`, 'assistant', out);
  store.saveState();

  await send(out);

  const mode = u.mode || 'both';
  const wantVoice = mode === 'voice' || mode === 'both' || (mode === 'auto' && wasVoice);
  if (wantVoice) {
    const ogg = await brain.tts(out, u.voice || brain.DEFAULT_VOICE);
    if (ogg) { try { await sendVoiceNote(ogg); } catch (e) { console.log('[voice] send fail', e.message); } }
  }
}

const VOICE_MENU = [
  'الأصوات المتاحة، اختار رقم:',
  '1 Charon (راجل هادي)',
  '2 Puck (شبابي)',
  '3 Kore (ست)',
  '4 Fenrir (راجل جاد)',
  '5 Aoede (ست هادية)',
  '6 Orus (راجل واثق)',
  '7 Leda (بنت صغيرة)',
  '8 Zephyr (ست مشرقة)',
  '',
  'ابعت الرقم، أو قول: بدون صوت / صوت بس / نص وصوت'
].join('\n');
const VOICE_PICK = ['Charon', 'Puck', 'Kore', 'Fenrir', 'Aoede', 'Orus', 'Leda', 'Zephyr'];

function isArabic(s) { return /[\u0600-\u06FF]/.test(s); }

async function handleCommand({ cmd, arg, ukey, userId, send, sendVoiceNote, groupKey, groupInfo, platform, chatId }) {
  const u = store.user(ukey);
  const c = cmd.toLowerCase();
  if (c === 'start' || c === 'help') {
    await send([
      'أنا Pilot، وكيلك على تليجرام وواتساب.',
      '',
      'أقدر:',
      '- أرد عليك نص وصوت، وأختار الصوت اللي تحبه وتغيّره وقت ما تحب',
      '- أشتغل في الجروبات والقنوات، وأقرا قوانين الجروب وألتزم بيها',
      '- أنشر أخبار تقنية',
      '- أجاوب على أي سؤال وألخص وأترجم',
      '',
      'أوامر: /voice الصوت، /news الأخبار، /rules قوانين الجروب، /whatsapp ربط واتساب، /status الحالة، /reset امسح الذاكرة.'
    ].join('\n'));
    return true;
  }
  if (c === 'voice') {
    const pick = String(arg || '').trim();
    if (!pick) { await send(VOICE_MENU); return true; }
    const idx = Number(pick);
    if (idx >= 1 && idx <= VOICE_PICK.length) {
      u.voice = VOICE_PICK[idx - 1];
      u.mode = u.mode === 'text' ? 'text' : 'both';
      store.saveState();
      await send(`تمام، صوتك بقى ${u.voice}. هسمعك عينة.`);
      const sample = await brain.tts('أهلاً، أنا Pilot، ده صوتي الجديد. تحب نكمل كده؟', u.voice);
      if (sample) await sendVoiceNote(sample);
      return true;
    }
    if (/بدون|نص|مش صوت/.test(pick)) { u.mode = 'text'; store.saveState(); await send('ماشي، هرد نص بس.'); return true; }
    if (/صوت بس|صوت فقط/.test(pick)) { u.mode = 'voice'; store.saveState(); await send('ماشي، هرد صوت بس.'); return true; }
    if (/الاتنين|نص وصوت|صوت ونص/.test(pick)) { u.mode = 'both'; store.saveState(); await send('ماشي، هرد نص وصوت.'); return true; }
    await send(VOICE_MENU);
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
    await send([`قوانين "${g.title || 'الجروب'}":`, '', g.rules || g.description || 'مفيش قوانين مكتوبة في الجروب.'].join('\n'));
    return true;
  }
  if (c === 'status') {
    await send([`تليجرام: شغال (${tg.me?.username || '-'})`, `واتساب: ${waStatus()}`].join('\n'));
    return true;
  }
  if (c === 'whatsapp' || c === 'link') {
    if (OWNER && String(userId) !== OWNER) { await send('الأمر ده لصاحب البوت بس.'); return true; }
    const st = waStatus();
    if (st === 'linked') { await send('واتساب مربوط بالفعل.'); return true; }
    const phone = String(arg || '').trim() || process.env.WHATSAPP_NUMBER || '';
    if (!phone) { await send('ابعت الرقم مع الأمر كده: /whatsapp 201234567890'); return true; }
    await send('بجيب كود الربط...');
    try {
      const code = await requestPairingCode(phone);
      const pretty = String(code).replace(/(.{4})(.{4})/, '$1-$2');
      await send(`كود ربط واتساب Pilot للرقم ${phone}:\n\n${pretty}\n\nافتح واتساب على الرقم ده: الإعدادات > الأجهزة المرتبطة > ربط جهاز > الربط برقم الهاتف، واكتب الكود.`);
    } catch (e) { await send('مش قدرت أجيب كود الربط: ' + e.message); }
    return true;
  }
  if (c === 'reset') {
    store.chat(`${platform}:${chatId}`).history = [];
    store.saveState();
    await send('مسحت الذاكرة.');
    return true;
  }
  return false;
}

const NATURAL = [
  { re: /(غير الصوت|غيّر الصوت|صوت تاني|عايز صوت|اختار صوت|غيّر صوتك)/i, cmd: 'voice', arg: '' },
  { re: /(اخبار|أخبار)/i, cmd: 'news', arg: '' },
  { re: /(القوانين|قوانين الجروب)/i, cmd: 'rules', arg: '' }
];

async function route({ platform, chatId, userId, userName, rawText, wasVoice, send, sendVoiceNote, typing, groupKey, groupInfo, isPrivate, replyToBot }) {
  let text = cleanText(rawText, BOT_USER);
  const ukey = `${platform}:${userId}`;

  if (text.startsWith('/')) {
    const [cmdRaw, ...rest] = text.slice(1).split(' ');
    const cmd = cmdRaw.split('@')[0];
    const handled = await handleCommand({ cmd, arg: rest.join(' '), ukey, userId, send, sendVoiceNote, groupKey, groupInfo, platform, chatId });
    if (handled) return;
  }

  if (!text) return;
  const addressed = isAddressed(rawText, { isPrivate, replyToBot, botUser: BOT_USER });
  if (!addressed) return;

  for (const n of NATURAL) {
    if (n.re.test(text) && text.length < 40) {
      const handled = await handleCommand({ cmd: n.cmd, arg: '', ukey, userId, send, sendVoiceNote, groupKey, groupInfo, platform, chatId });
      if (handled) return;
    }
  }

  await say({ platform, chatId, userId, userName, text, wasVoice, send, sendVoiceNote, typing, groupKey, groupInfo, isPrivate });
}

async function tgGroupInfo(chatId, chatObj) {
  const key = `tg:${chatId}`;
  const chat = chatObj || await tg.getChat(chatId);
  const info = {
    title: chat?.title || chat?.username || 'جروب',
    description: chat?.description || chat?.bio || '',
    rules: chat?.pinned_message?.text || chat?.pinned_message?.caption || ''
  };
  store.setGroupInfo(key, info);
  return { key, info };
}

async function onTgMembership(mc) {
  const chat = mc.chat;
  if (!chat) return;
  const status = mc.new_chat_member?.status;
  if (['member', 'administrator'].includes(status)) {
    const { key, info } = await tgGroupInfo(chat.id, chat);
    const lines = [`أهلاً، أنا Pilot. اتضفت على "${info.title}".`];
    if (info.description) lines.push(`فهمت إن الجروب عن: ${info.description.slice(0, 400)}`);
    if (info.rules) lines.push(`وقوانينه: ${info.rules.slice(0, 600)}`);
    lines.push('هرد لما حد يوجهلي رسالة أو يكتب اسمي. لو عايزني أرد على الكل قول "يا بايلوت رد على الكل".');
    await tg.send(chat.id, lines.join('\n\n'));
    await ownerNotify(`اتضفت على جروب تليجرام: ${info.title}`);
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

  if (isChannel && !text.startsWith('/')) return;
  if (isGroup && !text) return;

  const groupKey = isGroup || isChannel ? `tg:${chat.id}` : null;
  let groupInfo = groupKey ? store.groupInfo(groupKey) : null;
  if (groupKey && (!groupInfo || Date.now() - (groupInfo.at || 0) > 6 * 3600 * 1000)) {
    const r = await tgGroupInfo(chat.id, chat);
    groupInfo = r.info;
  }

  const replyToBot = msg.reply_to_message?.from?.id === tg.me?.id;

  await route({
    platform: 'tg', chatId: chat.id, userId, userName, rawText: text, wasVoice,
    send: (t) => tg.send(chat.id, t, msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {}),
    sendVoiceNote: (ogg) => tg.sendVoice(chat.id, ogg),
    typing: () => tg.typing(chat.id),
    groupKey, groupInfo, isPrivate, replyToBot
  });
}

function waJidUser(jid) { return String(jid || '').split('@')[0].split(':')[0]; }

async function onWaMessage(sock, m) {
  if (!m.message || m.key.fromMe) return;
  const jid = m.key.remoteJid || '';
  if (!jid || jid === 'status@broadcast') return;
  const isGroup = jid.endsWith('@g.us');
  const senderJid = isGroup ? (m.key.participant || '') : jid;
  const pushName = m.pushName || '';
  const selfId = waJidUser(sock.user?.id || '');
  const selfLid = waJidUser(sock.user?.lid || '');

  let text = messageText(m);
  let wasVoice = false;
  const img = m.message?.imageMessage;
  if (img) {
    const buf = await mediaBuffer(sock, m);
    if (buf) {
      try { await sock.sendPresenceUpdate('composing', jid); } catch {}
      const desc = await brain.vision(buf, img.mimetype || 'image/jpeg');
      if (desc) text = `[بعت صورة: ${desc}]\n${text}`;
    }
  }
  if (isVoice(m)) {
    const buf = await mediaBuffer(sock, m);
    if (buf) {
      try { await sock.sendPresenceUpdate('composing', jid); } catch {}
      const t = await brain.stt(buf, 'audio/ogg', 'voice.ogg');
      if (!t) { await sock.sendMessage(jid, { text: 'مسمعتش الصوت كويس، ابعته تاني أو اكتبه.' }); return; }
      text = t;
      wasVoice = true;
    }
  }
  if (!text) return;

  const ctx = m.message?.extendedTextMessage?.contextInfo || m.message?.audioMessage?.contextInfo || {};
  const mentioned = (ctx.mentionedJid || []).map(waJidUser);
  const repliedTo = waJidUser(ctx.participant || '');
  const replyToBot = (repliedTo && (repliedTo === selfId || repliedTo === selfLid));
  const mentionedBot = mentioned.some(x => x === selfId || x === selfLid);

  const groupKey = isGroup ? `wa:${jid}` : null;
  let groupInfo = null;
  if (groupKey) {
    groupInfo = store.groupInfo(groupKey);
    if (!groupInfo || Date.now() - (groupInfo.at || 0) > 6 * 3600 * 1000) {
      const meta = await groupMeta(sock, jid);
      groupInfo = { title: meta.title, description: meta.description, rules: groupInfo?.rules || '' };
      store.setGroupInfo(groupKey, groupInfo);
    }
  }

  const addressed = !isGroup || mentionedBot || replyToBot || MENTION_RE.test(text) || text.startsWith('/');

  await route({
    platform: 'wa', chatId: jid, userId: senderJid, userName: pushName, rawText: text, wasVoice,
    send: (t) => sock.sendMessage(jid, { text: t }, { quoted: m }),
    sendVoiceNote: (ogg) => sock.sendMessage(jid, { audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: m }),
    typing: () => sock.sendPresenceUpdate('composing', jid),
    groupKey, groupInfo, isPrivate: !isGroup, replyToBot: replyToBot || mentionedBot
  });
}

async function onWaGroupEvent(sock, g) {
  const key = `wa:${g.id}`;
  const info = { title: g.subject || '', description: g.desc || '', rules: store.groupInfo(key)?.rules || '' };
  store.setGroupInfo(key, info);
  console.log('[wa] group', info.title);
}

export { route, handleCommand };

const NO_START = process.env.PILOT_NO_START === '1';

const server = NO_START ? null : http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, tg: tg.me?.username || null, wa: globalThis.__wa?.user?.id || null, up: Math.round(process.uptime()) }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Pilot is running\n');
});
server?.listen(PORT, '0.0.0.0', () => console.log('[http] listening on', PORT));

if (TG_TOKEN && !NO_START) {
  tg.poll(onTgUpdate).catch(e => console.log('[tg] poll crashed', e.message));
}

if (process.env.WHATSAPP_ENABLED !== '0' && !NO_START) {
  const bucket = state.wa || (state.wa = {});
  startWhatsApp({
    bucket,
    save: () => store.saveState(),
    onPairingCode: async (kind) => {
      if (kind === 'LOGOUT') await ownerNotify('واتساب فصل الربط. لو عايز تربطه تاني ابعت /whatsapp ورقمك.');
    },
    onMessage: onWaMessage,
    onGroupEvent: onWaGroupEvent
  }).then(() => console.log('[wa] started')).catch(e => console.log('[wa] start fail', e.message));
}

if (!NO_START) await ownerNotify('Pilot اشتغل. تيليجرام جاهز. لربط واتساب ابعت /whatsapp ورقمك.');

process.on('unhandledRejection', (e) => console.log('[unhandled]', e?.message || e));
process.on('uncaughtException', (e) => console.log('[uncaught]', e?.message || e));
