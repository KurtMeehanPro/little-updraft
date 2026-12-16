const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Game, C, towerOpening, circleRect } = require('../scripts/engine.js');

function preview(roll = () => 0.5) {
  const g = new Game(() => 0.5, { experimentalInsane: true, modeRandom: roll });
  g.start('insane');
  return g;
}

// Advance the real queue and scoring logic on a level course. The next tower
// already in flight at a milestone keeps its type until it leaves the screen.
function course(g, count) {
  const seen = new Set(), rows = [];
  for (let tick = 0; tick < 20000 && rows.length < count; tick++) {
    const before = g.score;
    g.y = 280;
    g.velocity = 0;
    g.update(C.step);
    assert.equal(g.state, 'playing');
    for (const p of g.pipes) {
      if (seen.has(p)) continue;
      seen.add(p);
      rows.push({ clears: before, p });
    }
  }
  assert.equal(rows.length, count);
  return rows;
}

test('only newly incoming Insane towers switch cadence at 25 and 50 clears', () => {
  let rolls = 0;
  const g = preview(() => ++rolls % 2 ? 0.4999 : 0.5);
  const rows = course(g, 62);
  const specials = rows.filter(row => row.p.type !== 'fixed');
  assert.deepEqual(specials.map(row => row.clears), [25, 30, 35, 40, 45, 50, 53, 56, 59]);
  assert.deepEqual(specials.map(row => rows.indexOf(row) + 1), [27, 32, 37, 42, 47, 52, 55, 58, 61]);
  assert.equal(rolls, specials.length);
  for (const [i, { p }] of specials.entries()) {
    assert.equal(p.type, i % 2 ? 'slider' : 'chomper');
    assert.equal(p.maxGap > C.gap, p.type === 'chomper');
    assert.equal(Object.hasOwn(p, 'slide'), p.type === 'slider');
  }
  g.reset(); g.flap();
  const retry = course(g, 27);
  assert.ok(retry.slice(0, 26).every(({ p }) => p.type === 'fixed'));
  assert.notEqual(retry[26].p.type, 'fixed');
});

test('three-tower cadence still permits all three chomper amplitudes', () => {
  const g = preview(() => 0);
  const chompers = course(g, 65).filter(row => row.clears >= 50 && row.p.type === 'chomper');
  assert.equal(new Set(chompers.slice(0, 3).map(row => row.p.maxGap)).size, 3);
  assert.equal(chompers[3].p.maxGap, chompers[0].p.maxGap);
  for (const { p } of chompers) {
    const { top, bottom } = towerOpening({ ...p, x: C.birdX + 88 });
    assert.ok(bottom - top > C.gap && bottom - top <= 3 * C.gap);
    assert.equal(Object.hasOwn(p, 'slide'), false);
  }
});

test('same course: slider translates both edges, fixed stays put, same center stream', () => {
  const seed = () => { let i = 0; return () => ((++i * 37) % 101) / 101; };
  const fixed = new Game(seed());
  const sliding = new Game(seed(), { experimentalInsane: true, modeRandom: () => 1 - Number.EPSILON });
  for (const g of [fixed, sliding]) { g.start('insane'); g.score = 25; g.update(C.step); }
  const a = fixed.pipes[0], b = sliding.pipes[0];
  assert.equal(a.center, b.center);
  assert.equal(b.type, 'slider');
  const base = towerOpening(a);
  for (const x of [348, 210, 72]) {
    assert.deepEqual(towerOpening({ ...a, x }), base);
    const { top, bottom } = towerOpening({ ...b, x });
    const shift = x === 348 ? b.slide : x === 72 ? -b.slide : 0;
    assert.ok(Math.abs(top - base.top - shift) < 1e-9);
    assert.ok(Math.abs(bottom - base.bottom - shift) < 1e-9);
  }
  for (const g of [fixed, sliding]) {
    g.pipes = []; g.nextX = 480; g.update(C.step);
  }
  assert.equal(fixed.pipes[0].center, sliding.pipes[0].center);
});

test('both slider edges match collision at tangency and just inside the gap', () => {
  for (const slide of [-48, 48]) {
    const p = { type: 'slider', x: 72, center: 280, slide, scored: false };
    const { top, bottom } = towerOpening(p);
    for (const [edge, sign] of [[top, 1], [bottom, -1]]) {
      for (const clearance of [0, 0.01]) {
        const g = preview();
        g.nextX = 1000;
        g.pipes = [{ ...p }];
        g.y = edge + sign * (C.radius + clearance);
        g.advanceTowers(0);
        assert.equal(g.state, clearance ? 'playing' : 'over');
      }
    }
  }
});

test('fast Insane catches moving corner contacts and scores nearby safe crossings once', () => {
  // At 500 clears a single 120 Hz tick travels ~170px, completely past this gate.
  for (const [type, x, slide, contactX, y, safe] of [
    ['slider', 186.5, 48, 116, 162, 163],
    ['slider', 186.5, -48, 116, 398, 397],
    ['slider', 186.5, 48, 72, 307, 306.99],
    ['slider', 186.5, -48, 72, 253, 253.01],
    ['chomper', 177, 0, 39, 83, 84],
    ['chomper', 177, 0, 39, 477, 476]
  ]) {
    const p = { x, center: 280, type, scored: false,
      ...(slide ? { slide, maxGap: C.gap } : { maxGap: 3 * C.gap }) };
    const { top, bottom } = towerOpening({ ...p, x: contactX });
    assert.ok(circleRect(C.birdX, y, C.radius, contactX, 0, C.pipeWidth, top) ||
      circleRect(C.birdX, y, C.radius, contactX, bottom, C.pipeWidth, C.floor - bottom));
    for (const height of [y, safe]) {
      const g = preview();
      g.score = 500; g.nextX = 1000; g.pipes = [{ ...p }];
      g.y = height; g.velocity = -C.gravity * C.step;
      assert.ok(g.speed * C.step > x + C.pipeWidth - (C.birdX - C.radius));
      g.update(C.step);
      assert.equal(g.state, height === safe ? 'playing' : 'over', type + ' at ' + height);
      if (height !== safe) {
        // The freeze frame must show the actual contact, even if the end of
        // the substep would have been clear again.
        const [stopped] = g.pipes;
        const edges = towerOpening(stopped);
        assert.ok(circleRect(C.birdX, g.y, C.radius, stopped.x, 0, C.pipeWidth, edges.top) ||
          circleRect(C.birdX, g.y, C.radius, stopped.x, edges.bottom, C.pipeWidth, C.floor - edges.bottom));
      }
      g.update(C.step);
      assert.equal(g.score, height === safe ? 501 : 500);
    }
  }
});

test('preview flag leaves Normal and Hard untouched across all thresholds', () => {
  for (const mode of ['normal', 'hard']) {
    for (const score of [0, 24, 25, 49, 50, 51, 99, 100, 101, 114, 115, 500]) {
      const regular = new Game(() => 0.5);
      const local = new Game(() => 0.5, { experimentalInsane: true, modeRandom: () => assert.fail('unexpected type roll') });
      for (const g of [regular, local]) { g.start(mode); g.score = score; }
      for (let tick = 0; tick < 18; tick++) {
        for (const g of [regular, local]) {
          g.y = 280; g.velocity = 0; g.update(0.1);
        }
        assert.deepEqual(local.pipes, regular.pipes);
        assert.equal(local.score, regular.score);
        assert.equal(local.speed, regular.speed);
        assert.equal(local.state, regular.state);
      }
    }
  }
});

test('a mid-step slider hit freezes the rising bird and both towers at the same instant', () => {
  const g = preview();
  g.score = 500;
  g.y = 309;
  g.velocity = -3 / C.step - C.gravity * C.step;
  g.nextX = 1000;
  g.pipes = [
    { x: 186.5, type: 'slider', center: 280, slide: 48, scored: false },
    { x: 186.5 + C.spacing, type: 'fixed', center: 280, scored: false }
  ];
  const travel = g.speed * C.step;
  g.update(C.step);
  assert.equal(g.state, 'over');
  const [p, next] = g.pipes;
  const fraction = (186.5 - p.x) / travel;
  assert.ok(fraction > 0 && fraction < 1);
  assert.ok(Math.abs(g.y - (309 - 3 * fraction)) < 1e-9);
  assert.ok(Math.abs(next.x - p.x - C.spacing) < 1e-9);
  assert.ok(g.y + C.radius >= towerOpening(p).bottom);
  assert.equal(g.score, 500);
});
