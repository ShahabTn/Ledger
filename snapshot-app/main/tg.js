'use strict';
// Telegram as YOU (your own account, "client API" via gramjs) — so the picture arrives under your name.
// The `telegram` package is loaded only when needed, so the app still starts if it is missing.
const { parseLink } = require('./link');

let client = null;
let clientKey = '';
const destCache = new Map(); // link → entity

function lib() {
  try {
    return {
      ...require('telegram'),
      StringSession: require('telegram/sessions').StringSession,
      CustomFile: require('telegram/client/uploads').CustomFile,
    };
  } catch (e) {
    throw new Error('The Telegram package is not installed yet — run "npm install" in the SnapShot folder. (' + e.message + ')');
  }
}

async function getClient({ apiId, apiHash, session }, { fresh = false } = {}) {
  if (!apiId || !apiHash) throw new Error('Enter your Telegram API ID and API hash first (Settings).');
  const key = apiId + ':' + apiHash;
  if (client && clientKey === key && !fresh) {
    if (!client.connected) await client.connect();
    return client;
  }
  await drop();
  const { TelegramClient, StringSession } = lib();
  client = new TelegramClient(new StringSession(fresh ? '' : session || ''), Number(apiId), apiHash, {
    connectionRetries: 3,
    deviceModel: 'SnapShot (Mac)',
    appVersion: require('../version'),
  });
  try { client.setLogLevel('error'); } catch {}
  clientKey = key;
  await client.connect();
  return client;
}

async function drop() {
  if (client) { try { await client.disconnect(); } catch {} try { await client.destroy(); } catch {} }
  client = null; clientKey = ''; destCache.clear();
}

function who(me) {
  return me.username ? '@' + me.username : [me.firstName, me.lastName].filter(Boolean).join(' ') || 'your account';
}

// Sign in. `ask(kind)` gives back what the person types: 'phone' | 'code' | 'password'.
async function login(cfg, ask) {
  const c = await getClient(cfg, { fresh: true });
  let lastError = null;
  try {
    await c.start({
      phoneNumber: () => ask('phone'),
      phoneCode: () => ask('code'),
      password: () => ask('password'),
      onError: (e) => { lastError = e; return true; }, // true = stop, do not loop
    });
  } catch (e) {
    const err = lastError || e;
    await drop();
    throw new Error(friendly(err));
  }
  const session = c.session.save();
  const me = await c.getMe();
  return { session, name: who(me) };
}

// Is the saved session still good? Returns the account name or null.
async function status(cfg) {
  if (!cfg.apiId || !cfg.apiHash || !cfg.session) return null;
  try {
    const c = await getClient(cfg);
    if (!(await c.checkAuthorization())) return null;
    return who(await c.getMe());
  } catch { return null; }
}

async function resolveDest(c, link) {
  if (destCache.has(link)) return destCache.get(link);
  const dest = parseLink(link);
  if (!dest) throw new Error('That is not a Telegram link. In Telegram: right-click the topic → Copy Link.');
  const { Api } = lib();
  let entity;
  if (dest.username) {
    entity = await c.getEntity(dest.username);
  } else {
    await c.getDialogs({ limit: 300 }); // lets Telegram hand us the access hash of private groups
    const bigInt = require('big-integer');
    entity = await c.getEntity(new Api.PeerChannel({ channelId: bigInt(dest.channelId) }));
  }
  destCache.set(link, entity);
  return entity;
}

async function check(cfg, link) {
  const c = await getClient(cfg);
  const entity = await resolveDest(c, link);
  const dest = parseLink(link);
  return { title: entity.title || entity.username || 'group', topicId: dest.topicId };
}

async function send(cfg, { link, data, name, asFile }) {
  const c = await getClient(cfg);
  const entity = await resolveDest(c, link);
  const dest = parseLink(link);
  const { CustomFile } = lib();
  const buf = Buffer.from(data);
  const msg = await c.sendFile(entity, {
    file: new CustomFile(name || 'snap.png', buf.length, '', buf),
    forceDocument: !!asFile,
    replyTo: dest.topicId || undefined, // replying to the topic's first message = posting inside that topic
  });
  return msg && msg.id ? msg.id : null;
}

function friendly(e) {
  const m = String((e && (e.errorMessage || e.message)) || e);
  if (/PHONE_CODE_INVALID/.test(m)) return 'The code is wrong.';
  if (/PHONE_CODE_EXPIRED/.test(m)) return 'The code expired — connect again.';
  if (/PASSWORD_HASH_INVALID/.test(m)) return 'The 2-step password is wrong.';
  if (/API_ID_INVALID/.test(m)) return 'API ID / API hash not accepted — copy them again from my.telegram.org.';
  if (/PHONE_NUMBER_INVALID/.test(m)) return 'Phone number not accepted — use the +49… form.';
  if (/FLOOD/.test(m)) return 'Telegram says: too many tries, wait a bit. (' + m + ')';
  if (/AUTH_USER_CANCEL/.test(m)) return 'Sign-in stopped.';
  return m;
}

module.exports = { login, status, check, send, drop, friendly };
