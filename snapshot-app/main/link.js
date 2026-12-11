'use strict';
// Reads a Telegram link and says which group and which topic it points to.
//   https://t.me/c/1234567890/5        private group, topic 5
//   https://t.me/c/1234567890/5/77     private group, topic 5 (77 is a message inside it)
//   https://t.me/somegroup/5           public group, topic 5
//   https://t.me/c/1234567890          group without a topic
// Tip for the user: right-click the TOPIC in Telegram → "Copy Link".
function parseLink(input) {
  const s = String(input || '').trim();
  const m = s.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([^?#\s]+)/i);
  if (!m) return null;
  const parts = m[1].split('/').filter(Boolean);
  const num = (x) => (/^\d+$/.test(x || '') ? Number(x) : null);
  if (parts[0] === 'c') {
    if (!/^\d+$/.test(parts[1] || '')) return null;
    return { channelId: parts[1], username: null, topicId: num(parts[2]) };
  }
  if (/^[A-Za-z][A-Za-z0-9_]{3,}$/.test(parts[0])) {
    return { channelId: null, username: parts[0], topicId: num(parts[1]) };
  }
  return null;
}

module.exports = { parseLink };
