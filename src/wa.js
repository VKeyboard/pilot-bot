import makeWASocket, {
  initAuthCreds, BufferJSON, DisconnectReason, fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore, downloadMediaMessage, Browsers
} from '@whiskeysockets/baileys';
import pino from 'pino';

const logger = pino({ level: process.env.WA_LOG || 'warn' });

function authStateFromStore(bucket, save) {
  const read = (file) => bucket[file] ? JSON.parse(JSON.stringify(bucket[file]), BufferJSON.reviver) : null;
  const write = (data, file) => { bucket[file] = JSON.parse(JSON.stringify(data, BufferJSON.replacer)); };
  const creds = read('creds') || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: (type, ids) => { const data = {}; for (const id of ids) { const v = read(`${type}-${id}`); if (v) data[id] = v; } return data; },
        set: (data) => {
          for (const type in data) for (const id in data[type]) {
            const v = data[type][id];
            if (v) write(v, `${type}-${id}`); else delete bucket[`${type}-${id}`];
          }
          save();
        }
      }
    },
    saveCreds: () => { write(creds, 'creds'); save(); }
  };
}

export async function startWhatsApp({ bucket, save, onPairingCode, onMessage, onGroupEvent }) {
  const { state, saveCreds } = authStateFromStore(bucket, save);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
    logger,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: true,
    syncFullHistory: false
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, qr } = u;
    if (qr) { globalThis.__lastQr = qr; console.log('[wa] qr available (pairing code flow)'); }
    if (connection === 'open') { console.log('[wa] connected as', sock.user?.id); saveCreds(); save(); }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('[wa] closed', code, DisconnectReason[code] || '');
      if (code === DisconnectReason.loggedOut) { console.log('[wa] logged out; need new pairing'); if (onPairingCode) await onPairingCode('LOGOUT', '').catch(()=>{}); return; }
      setTimeout(() => startWhatsApp({ bucket, save, onPairingCode, onMessage, onGroupEvent }).catch(e => console.log('[wa] restart fail', e.message)), 5000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      try { await onMessage(sock, m); } catch (e) { console.log('[wa] msg handler fail', e.message); }
    }
  });

  sock.ev.on('groups.upsert', async (groups) => {
    for (const g of groups) { try { await onGroupEvent(sock, g); } catch (e) { console.log('[wa] group event fail', e.message); } }
  });

  globalThis.__wa = sock;
  return sock;
}

export function messageText(m) {
  const msg = m.message || {};
  return msg.conversation
    || msg.extendedTextMessage?.text
    || msg.imageMessage?.caption
    || msg.videoMessage?.caption
    || msg.documentMessage?.caption
    || '';
}

export function isVoice(m) {
  const msg = m.message || {};
  return !!(msg.audioMessage || msg.pttMessage);
}

export async function mediaBuffer(sock, m) {
  try {
    return await downloadMediaMessage(m, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
  } catch (e) { console.log('[wa] media fail', e.message); return null; }
}

export async function groupMeta(sock, jid) {
  try {
    const g = await sock.groupMetadata(jid);
    return { title: g.subject || '', description: g.desc || '', size: (g.participants || []).length };
  } catch (e) { return { title: '', description: '' }; }
}

export async function requestPairingCode(phone) {
  const sock = globalThis.__wa;
  if (!sock) throw new Error('whatsapp socket not ready');
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) throw new Error('no phone');
  return await sock.requestPairingCode(digits);
}

export function waStatus() {
  const sock = globalThis.__wa;
  if (!sock) return 'starting';
  if (sock.authState?.creds?.registered && sock.user?.id) return 'linked';
  return 'not linked';
}
