const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { readFileSync } = require('node:fs');
const sources = [
  {
    filename: 'analytics-live.js',
    endpoint: 'https://little-updraft-analytics.kurt-meehan-pro.workers.dev/event'
  },
  {
    filename: 'analytics-km.js',
    endpoint: 'https://km-analytics.kurt-meehan-pro.workers.dev/event'
  }
].map(({filename, endpoint}) => ({
  filename, endpoint,
  source: readFileSync(require('node:path').join(__dirname, '../scripts', filename), 'utf8')
}));

for (const {filename, endpoint, source} of sources) {
test(filename + ' posts gameplay without credentials or referrer', async () => {
  const calls = [];
  const page = {
    location: {origin: 'https://kurtmeehanpro.github.io', pathname: '/little-updraft/'},
    fetch: async (...args) => calls.push(args)
  };
  runInNewContext(source, page);
  const event = {type: 'page_load'};
  await page.LittleUpdraftSend(event);
  const [[url, options]] = calls;
  assert.equal(url, endpoint);
  const html = readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(csp, 'actual game HTML must retain its CSP');
  const connectSrc = csp[1].split(';').map(value => value.trim()).find(value => value.startsWith('connect-src '));
  assert.ok(connectSrc, 'CSP must explicitly allow analytics origins');
  const allowed = connectSrc.split(/\s+/).slice(1);
  assert.ok(allowed.includes(new URL(url).origin), 'CSP must permit actual sender origin');
  assert.deepEqual(allowed.sort(), [
    'https://km-analytics.kurt-meehan-pro.workers.dev',
    'https://little-updraft-analytics.kurt-meehan-pro.workers.dev'
  ], 'allow only exact old and new origins during transition');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.method, 'POST');
  assert.equal(options.keepalive, true);
  assert.equal(options.headers['Content-Type'], 'text/plain;charset=UTF-8');
  assert.deepEqual(JSON.parse(options.body), event);
});

test(filename + ' stays off in local previews and unrelated sites', () => {
  for (const location of [
    {origin: 'http://localhost:8793', pathname: '/little-updraft/'},
    {origin: 'https://kurtmeehanpro.github.io', pathname: '/another-game/'}
  ]) {
    const page = {location};
    runInNewContext(source, page);
    assert.equal(page.LittleUpdraftSend, undefined);
  }
});
}

test('current game entry point loads only the new sender; cached HTML can retain the old one', () => {
  const html = readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
  assert.match(html, /<script defer src="scripts\/analytics-km\.js\?v=[a-f0-9]+"><\/script>/);
  assert.doesNotMatch(html, /scripts\/analytics-live\.js/);
  const [{source: legacy}, {source: migrated}] = sources;
  assert.equal(migrated, legacy.replace(
    'little-updraft-analytics.kurt-meehan-pro.workers.dev',
    'km-analytics.kurt-meehan-pro.workers.dev'
  ), 'only the endpoint differs between historical and migrated senders');
});
