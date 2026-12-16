const { test } = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../scripts/engine.js');
const { shouldFlap, knownCourse, fps, maxFrames } = require('./fixtures/flight-pilot.js');

test('scripted input preserves score and speed invariants until the flight ends', () => {
  const { courseRandom, modeRandom, windRandom } = knownCourse();
  const game = new engine.Game(courseRandom, { experimentalInsane:true, modeRandom, windRandom });
  game.start('insane');
  assert.equal(game.state, 'playing');
  let previousScore = 0;
  for (let i=0; i<maxFrames && game.state==='playing'; i++) {
    if (shouldFlap(game, engine)) game.flap();
    game.update(1/fps);
    assert.ok(Number.isFinite(game.y));
    assert.ok(Number.isInteger(game.score) && game.score >= previousScore);
    previousScore = game.score;
    assert.equal(game.speed, engine.C.speed * 1.05 ** Math.floor(game.score/5));
  }
  assert.ok(['playing', 'over'].includes(game.state));
  assert.ok(game.score >= 5, `Pilot cleared ${game.score} gates; expected at least five`);
});
