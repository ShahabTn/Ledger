'use strict';
const assert = require('assert');
const { parseLink } = require('../../snapshot-app/main/link');

assert.deepStrictEqual(parseLink('https://t.me/c/1234567890/5'), { channelId: '1234567890', username: null, topicId: 5 });
assert.deepStrictEqual(parseLink('https://t.me/c/1234567890/5/77'), { channelId: '1234567890', username: null, topicId: 5 });
assert.deepStrictEqual(parseLink('t.me/c/1234567890'), { channelId: '1234567890', username: null, topicId: null });
assert.deepStrictEqual(parseLink('https://t.me/somegroup/12'), { channelId: null, username: 'somegroup', topicId: 12 });
assert.deepStrictEqual(parseLink('  https://t.me/somegroup?single  '), { channelId: null, username: 'somegroup', topicId: null });
assert.strictEqual(parseLink(''), null);
assert.strictEqual(parseLink('https://example.com/c/1/2'), null);
assert.strictEqual(parseLink('https://t.me/c/abc/2'), null);
console.log('link.test.js ok');
