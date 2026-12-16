const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const engine = require('../scripts/engine.js');
const { Game, C, towerOpening } = engine;

// Boot the actual app with controlled art bytes and a separate, fixed course.
function boot(hostname = 'localhost') {
  const nodes = {}, images = [], strips = [], rolls = [], centers = [], edges = [];
  let next, game;
  const ctx = new Proxy({
    createLinearGradient: () => ({ addColorStop() {} }),
    fillRect(x, y, w) { if (w === C.pipeWidth - 8) centers.push(this.fillStyle); },
    drawImage(strip) { centers.push(strip); },
    strokeRect(...args) { edges.push([this.strokeStyle, this.lineWidth, ...args]); },
  }, { get: (obj, k) => obj[k] ?? (() => {}) });
  class Observed extends Game {
    constructor() { super(() => 0.5); game = this; }
  }
  const document = {
    addEventListener() {},
    getElementById(id) {
      return nodes[id] ??= {
        disabled: id === 'insane', classList: { toggle() {} }, setAttribute() {},
        getContext: () => ctx, addEventListener(k, fn) { this[k] = fn; },
      };
    },
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const draws = [];
      const strip = { draws, getContext: () => ({ drawImage: (...args) => draws.push(args) }) };
      strips.push(strip);
      return strip;
    },
  };
  document.getElementById('insane'); // Present and disabled in the HTML before app startup.
  const window = {
    location: { hostname, search: '' }, matchMedia: () => ({ matches: false }),
    requestAnimationFrame(fn) { next = fn; }, addEventListener() {},
    Image: class { constructor() { images.push(this); } },
    crypto: { getRandomValues(bytes) {
      assert.ok(rolls.length, 'unexpected visual roll');
      bytes.set(rolls.shift());
      return bytes;
    } },
  };
  const math = Object.create(Math);
  math.random = () => assert.fail('art must not draw from Math.random');
  vm.runInNewContext(fs.readFileSync(require.resolve('../scripts/app.js'), 'utf8'), {
    window, document, URLSearchParams, Math: math, LittleUpdraft: { ...engine, Game: Observed },
  });
  function draw(time = 0) {
    centers.length = edges.length = 0;
    next(time);
  }
  return { nodes, game, images, strips, rolls, centers, edges, draw };
}

test('Insane visual rolls use the full RGB range and exact 40/40/20 weights', () => {
  const { nodes, game, images, rolls, strips, draw, centers, edges } = boot();
  assert.equal(images.length, 4);
  assert.equal(nodes.insane.disabled, true);
  assert.equal(images[0].src, 'assets/insane-tower-fills/set-01.webp');
  for (const image of images) assert.ok(fs.existsSync(require.resolve('../' + image.src)));
  for (const image of images) image.onload();
  assert.equal(nodes.insane.disabled, false);
  nodes.insane.click();
  for (let b = 250; b <= 255; b++) rolls.push([b, 0, 0, 0]);
  const counts = [0, 0, 0];
  for (let b = 0; b < 250; b++) {
    const rgb = b === 0 ? [0, 0, 0] : b === 1 ? [255, 255, 255] : [b % 234, 82, 203];
    rolls.push([b, ...rgb]);
    game.pipes = [Object.freeze({ x: 180, center: 280 })];
    draw();
    const fill = centers[0];
    const kind = strips.includes(fill) ? 1 : fill === undefined ? 2 : 0;
    if (kind === 0) assert.equal(fill, 'rgb(' + rgb.join(',') + ')');
    assert.equal(centers.length, kind === 2 ? 0 : 2);
    assert.equal(centers[1], fill);
    assert.deepEqual(edges, [
      ['#132631', 4, 182, 2, 62, 187], ['#fffde9', 2, 184, 4, 58, 183],
      ['#132631', 4, 182, 371, 62, 201], ['#fffde9', 2, 184, 373, 58, 197],
    ]);
    counts[kind]++;
  }
  assert.deepEqual(counts, [100, 100, 50]);
  assert.equal(rolls.length, 0);
});

test('Insane keeps a stable baked strip per tower pair through moving openings, pause and retry', () => {
  const { nodes, game, images, strips, rolls, draw, centers, edges } = boot();
  for (const image of images) image.onload();
  rolls.push([4, 0, 0, 0], [6, 1, 0, 0]);
  nodes.insane.click();
  draw(); draw(16);
  const p = game.pipes[0];
  p.maxGap = C.gap * 3;
  for (const x of [331.75, 200, 128.25]) {
    p.x = x;
    const { top, bottom } = towerOpening(p);
    draw(16);
    assert.deepEqual(centers, [strips[0], strips[0]]);
    assert.deepEqual(edges[0], ['#132631', 4, x+2, 2, C.pipeWidth-4, top-4]);
    assert.deepEqual(edges[2], ['#132631', 4, x+2, bottom+2, C.pipeWidth-4, C.floor-bottom-4]);
  }
  nodes.pause.click(); draw(1000);
  assert.deepEqual(centers, [strips[0], strips[0]]);
  nodes.start.click(); draw(1100);
  game.y = 600; draw(1120);
  assert.equal(game.state, 'over');
  nodes.start.click(); draw(1140);
  assert.equal(game.state, 'playing');
  assert.deepEqual(centers, [strips[1], strips[1]]);
  assert.equal(rolls.length, 0);
  const { fills } = require('../assets/insane-tower-fills/manifest.json');
  assert.equal(strips.length, 39);
  for (const [i, strip] of strips.entries()) {
    const { atlas, x, y } = fills[i];
    assert.equal(strip.width, C.pipeWidth);
    assert.equal(strip.height, C.floor);
    const image = images.find(image => image.src.endsWith(atlas));
    assert.deepEqual(strip.draws, [0, 198, 396].map(dy =>
      [image, x, y, 132, 396, 0, dy, C.pipeWidth, 198]));
  }

});

test('Normal and Hard never roll or paint Insane fills', () => {
  for (const mode of ['normal', 'hard']) {
    const { nodes, game, images, draw, centers, edges } = boot();
    for (const image of images) image.onload();
    nodes[mode].click(); draw(); draw(16);
    assert.equal(game.pipes.length, 1);
    assert.deepEqual(centers, []);
    assert.deepEqual(edges, []);
  }
});

test('a missing atlas keeps Insane playable with opaque edges', () => {
  const { nodes, images, rolls, draw, centers, edges } = boot();
  for (const image of images) image.onerror();
  assert.equal(nodes.insane.disabled, false);
  rolls.push([4, 0, 0, 0]);
  nodes.insane.click(); draw(); draw(16);
  assert.deepEqual(centers, ['#709c74', '#709c74']);
  assert.equal(edges.length, 4);
});


test('all 39 swatches are equally likely and out-of-range bytes are rejected', () => {
  const { nodes, game, images, strips, rolls, draw, centers } = boot();
  for (const image of images) image.onload();
  nodes.insane.click();
  const counts = new Array(39).fill(0);
  for (let b = 0; b < 234; b++) {
    rolls.push([4, 234, 0, 0], [0, b, 0, 0]);
    game.pipes = [{ x: 180, center: 280 }];
    draw();
    const index = strips.indexOf(centers[0]);
    assert.equal(index, b % 39);
    counts[index]++;
  }
  assert.deepEqual(counts, new Array(39).fill(6));
  assert.equal(rolls.length, 0);
});
