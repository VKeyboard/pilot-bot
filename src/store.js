import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || '/data';
const STATE_PATH = path.join(DATA_DIR, 'state.json');
const HF_TOKEN = process.env.HF_TOKEN || '';
const HF_STATE_REPO = process.env.HF_STATE_REPO || '';

let state = { users: {}, chats: {}, groups: {}, stats: {}, wa: null, news: [] };
let pushTimer = null;
let dirty = false;

export function getState() { return state; }

function ensureDir() {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
}

export async function pullRemote() {
  if (!HF_TOKEN || !HF_STATE_REPO) return false;
  try {
    const url = `https://huggingface.co/datasets/${HF_STATE_REPO}/resolve/main/state.json`;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${HF_TOKEN}` } });
    if (!r.ok) return false;
    const text = await r.text();
    const remote = JSON.parse(text);
    state = { ...state, ...remote };
    ensureDir();
    fs.writeFileSync(STATE_PATH, JSON.stringify(state));
    console.log('[store] pulled remote state', Object.keys(remote));
    return true;
  } catch (e) { console.log('[store] pull failed', e.message); return false; }
}

export function loadState() {
  ensureDir();
  try {
    const raw = fs.readFileSync(STATE_PATH, 'utf8');
    const local = JSON.parse(raw);
    state = { ...state, ...local };
  } catch {}
  return state;
}

function writeLocal() {
  ensureDir();
  try {
    const tmp = STATE_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, STATE_PATH);
  } catch (e) { console.log('[store] write failed', e.message); }
}

async function pushRemote() {
  if (!HF_TOKEN || !HF_STATE_REPO) return;
  try {
    const body = JSON.stringify(state);
    const r = await fetch(`https://huggingface.co/api/datasets/${HF_STATE_REPO}/upload/main`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${HF_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: body })
    });
    if (!r.ok) console.log('[store] push http', r.status, (await r.text()).slice(0, 200));
  } catch (e) { console.log('[store] push failed', e.message); }
}

export function saveState() {
  dirty = true;
  writeLocal();
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (dirty) { dirty = false; pushRemote(); }
  }, 90000);
}

export function user(id) {
  const k = String(id);
  if (!state.users[k]) state.users[k] = { voice: null, mode: 'auto', name: null, facts: [], seen: 0 };
  return state.users[k];
}

export function chat(id) {
  const k = String(id);
  if (!state.chats[k]) state.chats[k] = { history: [] };
  return state.chats[k];
}

export function pushHistory(chatId, role, text) {
  const c = chat(chatId);
  c.history.push({ role, text, at: Date.now() });
  if (c.history.length > 24) c.history = c.history.slice(-24);
}

export function groupInfo(id) {
  const k = String(id);
  return state.groups[k] || null;
}

export function setGroupInfo(id, info) {
  const k = String(id);
  state.groups[k] = { ...(state.groups[k] || {}), ...info, at: Date.now() };
  saveState();
}
