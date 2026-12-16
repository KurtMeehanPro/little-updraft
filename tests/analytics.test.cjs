const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createAnalytics } = require('../scripts/analytics.js');
const engine = require('../scripts/engine.js');

const visit = '983ebfed-555d-4c2f-a8c3-bec8673ed3bc';
const event = (type, flight, mode, activeMs, visitMs) => ({ type, visit, flight, mode, activeMs, visitMs });
const flush = () => new Promise(resolve => setImmediate(resolve));

test('one load, numbered retries, precise paused segments, and exactly six fields per snapshot', async () => {
  const events = [];
  let time = 0;
  const a = createAnalytics({ send: e => events.push(e), now: () => time, visit });
  a.pause(); a.resume(); a.endFlight(); // idle
  a.startFlight('normal');
  time = 4.25;
  a.startFlight('hard'); a.resume(); // already flying
  time = 10.375;
  a.pause(); a.pause();
  time = 20000;
  a.startFlight('insane'); // still paused
  a.resume(); a.pause(); // no new active milliseconds
  a.resume();
  time += 10.375;
  a.endFlight(); a.endFlight();
  time += 50000; // menu
  a.startFlight('hard');
  time += 23;
  a.endFlight();
  assert.equal(events.length, 0, 'sender is deferred beyond the game callback');
  await flush();
  assert.deepEqual(events, [
    event('page_load', 0, null, 0, 0),
    event('flight_start', 1, 'normal', 0, 0),
    event('visit_progress', 1, 'normal', 10, 10),
    event('flight_end', 1, 'normal', 21, 21),
    event('flight_start', 2, 'hard', 0, 21),
    event('flight_end', 2, 'hard', 23, 44)
  ]);
});

test('only supported modes can open a flight, including future Insane analytics', async () => {
  const events = [];
  let time = 10;
  const a = createAnalytics({ visit, now: () => time, send: e => events.push(e) });
  for (const mode of [null, undefined, 'HARD', 'expert', '', 1, ['normal']]) {
    a.startFlight(mode);
    a.pause(); a.resume(); a.endFlight();
  }
  a.startFlight('insane');
  time += 200;
  a.pause();
  time += 500;
  a.resume();
  time += 50;
  a.endFlight();
  await flush();
  assert.deepEqual(events, [
    event('page_load', 0, null, 0, 0),
    event('flight_start', 1, 'insane', 0, 0),
    event('visit_progress', 1, 'insane', 200, 200),
    event('flight_end', 1, 'insane', 250, 250)
  ]);
});

test('progress can be the only received record for an abandoned flight', async () => {
  const received = [];
  let time = 0;
  const a = createAnalytics({ visit, now: () => time, send(e) {
    if (e.type === 'flight_start') throw new Error('start lost');
    received.push(e);
  } });
  a.startFlight('hard');
  time = 375;
  a.pause(); a.pause();
  await flush();
  assert.deepEqual(received, [
    event('page_load', 0, null, 0, 0),
    event('visit_progress', 1, 'hard', 375, 375)
  ]);
});

test('a failed send cannot block later events or cause a repeat', async () => {
  const seen = [];
  const a = createAnalytics({ visit, now: () => 0, send(e) {
    seen.push(e.type);
    if (e.type === 'page_load') throw new Error('blocked');
    if (e.type === 'flight_start') return Promise.reject(new Error('offline'));
  } });
  a.startFlight('hard'); a.endFlight(); a.endFlight();
  await flush();
  assert.deepEqual(seen, ['page_load', 'flight_start', 'flight_end']);
});

// Run the real browser scripts with a clock independent of requestAnimationFrame.
// The only sender is an in-memory array. No network or browser storage is provided.
function browser({ uuid = () => visit, enabled = true } = {}) {
  const events = [], nodes = {}, handlers = {};
  let game, frame, time = 0;
  class ObservedGame extends engine.Game {
    constructor() { super(() => 0.5); game = this; }
  }
  const ctx = new Proxy({ createLinearGradient: () => ({ addColorStop() {} }) },
    { get: (target, key) => target[key] ?? (() => {}) });
  function getElementById(id) {
    return nodes[id] ??= {
      classList: { toggle() {} }, setAttribute() {}, getContext: () => ctx,
      addEventListener(name, fn) { this[name] = fn; }
    };
  }
  const listen = (name, fn) => { handlers[name] = fn; };
  const document = { hidden: false, getElementById, addEventListener: listen };
  const page = vm.createContext({
    document, crypto: { randomUUID: uuid }, performance: { now: () => time },
    matchMedia: () => ({ matches: false }), addEventListener: listen,
    requestAnimationFrame(fn) { frame = fn; },
    LittleUpdraft: { ...engine, Game: ObservedGame }
  });
  page.window = page;
  if (enabled) page.LittleUpdraftSend = e => events.push({ ...e });
  for (const name of ['analytics', 'app']) {
    const file = require.resolve('../scripts/' + name + '.js');
    vm.runInContext(fs.readFileSync(file, 'utf8'), page, { filename: file });
  }
  return {
    game, events, handlers,
    tick(ms) { time += ms; frame(time); },
    click(id) { nodes[id].click(); },
    tap() { nodes.game.pointerdown({ button: 0, isPrimary: true, preventDefault() {} }); },
    key(code, repeat = false) { handlers.keydown({ code, repeat, preventDefault() {} }); },
    hidden(value) { document.hidden = value; handlers.visibilitychange(); },
    crash(ms) {
      game.y = 600;
      time += ms;
      frame(time);
      assert.equal(game.state, 'over');
    }
  };
}

test('mode selection, keyboard and button retries, and mode changes count actual takeoffs only', async () => {
  const b = browser();
  b.tick(6000);
  b.click('normal');
  b.tick(10);
  b.click('flap'); b.tap(); b.key('Space');
  b.game.score = 37;
  b.crash(4000);
  assert.ok(b.game.time <= 0.101, 'engine clamps long frames');
  b.tick(10000); b.tick(5000);
  b.key('Space', true);
  assert.equal(b.game.state, 'over');
  b.key('Space');
  b.crash(150);
  b.click('change-mode');
  b.tick(60000);
  b.click('hard');
  b.tick(10);
  b.crash(70);
  b.click('start');
  b.crash(100);
  b.tick(5000); b.hidden(true);
  await flush();
  assert.deepEqual(b.events, [
    event('page_load', 0, null, 0, 0),
    event('flight_start', 1, 'normal', 0, 0), event('flight_end', 1, 'normal', 4010, 4010),
    event('flight_start', 2, 'normal', 0, 4010), event('flight_end', 2, 'normal', 150, 4160),
    event('flight_start', 3, 'hard', 0, 4160), event('flight_end', 3, 'hard', 80, 4240),
    event('flight_start', 4, 'hard', 0, 4240), event('flight_end', 4, 'hard', 100, 4340)
  ]);
});

test('takeoff uses the engine mode, even if a button requests a different one', async () => {
  const b = browser();
  // Simulate the engine selecting Hard in response to a Normal request.
  b.game.start = () => engine.Game.prototype.start.call(b.game, 'hard');
  b.click('normal'); b.tick(50); b.crash(30);
  b.tap(); b.tick(20); b.crash(90);
  await flush();
  assert.deepEqual(b.events, [
    event('page_load', 0, null, 0, 0),
    event('flight_start', 1, 'hard', 0, 0),
    event('flight_end', 1, 'hard', 80, 80),
    event('flight_start', 2, 'hard', 0, 80),
    event('flight_end', 2, 'hard', 110, 190)
  ]);
});

test('one visit across modes, cumulative midflight pauses and an abandoned Hard retry', async () => {
  const b = browser();
  b.click('normal'); b.tick(20); b.crash(180);
  b.click('change-mode'); b.tick(8000);
  b.click('hard'); b.tick(90); b.click('pause');
  b.tick(3000); b.click('start'); b.tick(40);
  b.hidden(true); b.handlers.blur(); b.tick(7000); b.hidden(false);
  b.tick(2000); b.key('KeyP'); b.tick(30); b.crash(50);
  b.key('Space'); b.tick(70); b.handlers.pagehide(); b.hidden(true);
  await flush();
  assert.deepEqual(b.events, [
    event('page_load', 0, null, 0, 0),
    event('flight_start', 1, 'normal', 0, 0),
    event('flight_end', 1, 'normal', 200, 200),
    event('flight_start', 2, 'hard', 0, 200),
    event('visit_progress', 2, 'hard', 90, 290),
    event('visit_progress', 2, 'hard', 130, 330),
    event('flight_end', 2, 'hard', 210, 410),
    event('flight_start', 3, 'hard', 0, 410),
    event('visit_progress', 3, 'hard', 70, 480)
  ]);
});

test('overlapping pauses, hides and blur count once and require explicit visible resume', async () => {
  const b = browser();
  b.tap();
  b.tick(120);
  b.click('pause'); b.handlers.blur(); b.hidden(true); b.handlers.pagehide();
  b.tick(5000); b.key('KeyP'); b.click('start'); b.tap();
  b.hidden(false); b.tick(6000);
  b.click('start'); b.tick(150);
  b.hidden(true); b.handlers.blur(); b.hidden(true);
  b.tick(9000); b.hidden(false); b.tick(5000);
  b.key('KeyP'); b.tick(30);
  b.handlers.blur(); b.hidden(true); b.hidden(false);
  b.tick(12000); b.tap(); b.tick(10); b.crash(220);
  await flush();
  assert.deepEqual(b.events, [
    event('page_load', 0, null, 0, 0), event('flight_start', 1, 'normal', 0, 0),
    event('visit_progress', 1, 'normal', 120, 120), event('visit_progress', 1, 'normal', 270, 270),
    event('visit_progress', 1, 'normal', 300, 300), event('flight_end', 1, 'normal', 530, 530)
  ]);
});

test('pagehide alone saves an unfinished retry, without manufacturing a completion', async () => {
  const b = browser();
  b.key('Space'); b.tick(20); b.crash(60);
  b.tap(); b.tick(100);
  b.handlers.pagehide(); b.handlers.pagehide(); b.tick(9000);
  await flush();
  assert.deepEqual(b.events, [
    event('page_load', 0, null, 0, 0), event('flight_start', 1, 'normal', 0, 0),
    event('flight_end', 1, 'normal', 80, 80), event('flight_start', 2, 'normal', 0, 80),
    event('visit_progress', 2, 'normal', 100, 180)
  ]);
});

test('new pages get fresh in-memory UUIDs and reset counters', async () => {
  const ids = [visit, '0f9d023c-5deb-47e8-8004-e3afccde0407'];
  let calls = 0;
  const uuid = () => ids[calls++];
  const first = browser({ uuid });
  first.click('hard'); first.tick(10); first.crash(80); first.tap();
  const second = browser({ uuid });
  second.hidden(true); second.tap(); second.click('normal'); second.hidden(false);
  assert.equal(second.game.state, 'ready');
  second.click('flap');
  await flush();
  assert.equal(calls, 2);
  assert.ok(first.events.every(e => e.visit === ids[0]));
  assert.deepEqual(second.events, [
    { ...event('page_load', 0, null, 0, 0), visit: ids[1] },
    { ...event('flight_start', 1, 'normal', 0, 0), visit: ids[1] }
  ]);
});

test('absent sender or unavailable secure UUID leaves gameplay functional', async () => {
  for (const options of [{ enabled: false }, { uuid: null }, { uuid() { throw new Error('blocked'); } }]) {
    const b = browser(options);
    b.click('normal'); b.tick(10); b.crash(100); b.tap();
    assert.equal(b.game.state, 'playing');
    await flush();
    assert.deepEqual(b.events, []);
  }
});
