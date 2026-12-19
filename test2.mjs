process.env.PILOT_NO_START = '1';
process.env.DATA_DIR = '/tmp/pilottest2';
process.env.OWNER_TG_ID = '8078620468';
const { route } = await import('./src/index.js');
const out = [];
async function run(label, o) {
  out.length = 0;
  const rec = { text: [], voice: [], photo: [] };
  await route({
    platform: 'tg', chatId: o.chatId || 1, userId: o.userId || 555, userName: 'أحمد',
    rawText: o.text, wasVoice: !!o.voice, isPrivate: o.isPrivate !== false, replyToBot: !!o.replyToBot,
    groupKey: o.groupKey || null, groupInfo: o.groupInfo || null, isAdmin: !!o.isAdmin,
    msgMeta: {},
    send: async (t) => rec.text.push(t),
    sendVoiceNote: async (b) => rec.voice.push(b.length),
    sendPhoto: async (b) => rec.photo.push(b.length),
    typing: async () => {}
  });
  console.log('==', label, '| text:', (rec.text[0] || '-').slice(0, 90).replace(/\n/g, ' | '), '| voice:', rec.voice.join(',') || '-', '| photo:', rec.photo.join(',') || '-');
}
await run('text in (expect text out)', { text: 'عرفني بنفسك' });
await run('voice in (expect voice only)', { text: 'عرفني بنفسك', voice: true });
await run('change voice #1', { text: 'غير الصوت' });
await run('change voice #2', { text: 'غير الصوت' });
await run('make image', { text: 'اعمل لي صورة قطة بتشرب شاي' });
await run('group general question', { text: 'ازاي أتعلم بايثون بسرعة؟', isPrivate: false, groupKey: 'tg:9', groupInfo: { title: 'جروب', description: 'جروب برمجة', rules: 'ممنوع السبام' } });
await run('group admin order', { text: 'ممنوع أي حد يشتم في الجروب', isPrivate: false, isAdmin: true, groupKey: 'tg:9', groupInfo: { title: 'جروب', description: 'جروب برمجة', rules: 'ممنوع السبام' } });
console.log('DONE');
