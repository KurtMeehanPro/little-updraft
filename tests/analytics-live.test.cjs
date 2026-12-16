const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { readFileSync } = require('node:fs');
const source = readFileSync(require('node:path').join(__dirname, '../scripts/analytics-live.js'), 'utf8');

test('public sender posts gameplay without credentials or referrer', async () => {
  const calls = [];
  const page = {
    location: {origin: 'https://kurtmeehanpro.github.io', pathname: '/little-updraft/'},
    fetch: async (...args) => calls.push(args)
  };
  runInNewContext(source, page);
  const event = {type: 'page_load'};
  await page.LittleUpdraftSend(event);
  const [[url, options]] = calls;
  assert.equal(new URL(url).pathname, '/event');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), event);
});

test('the public sender stays off in local previews and unrelated sites', () => {
  for (const location of [
    {origin: 'http://localhost:8793', pathname: '/little-updraft/'},
    {origin: 'https://kurtmeehanpro.github.io', pathname: '/another-game/'}
  ]) {
    const page = {location};
    runInNewContext(source, page);
    assert.equal(page.LittleUpdraftSend, undefined);
  }
});
