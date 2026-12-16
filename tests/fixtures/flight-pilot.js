// Test-only flight policy. Loaded by Node and the offline WebKit harness.
(function (root) {
  'use strict';
  function shouldFlap(game, { C, towerOpening }) {
    const ahead = game.pipes.find(p => p.x + C.pipeWidth >= C.birdX - C.radius);
    const gap = ahead && ahead.x < C.birdX + 180 ? towerOpening(ahead, C.birdX) : null;
    const target = gap ? (gap.top + gap.bottom) / 2 + (ahead.type === 'slider' ? 0 : 6) : 286;
    return game.y >= target && game.velocity > 0;
  }
  function knownCourse() {
    let choices = 0, gusts = 0;
    const wind = [.5, .75, .25, .5, .75, .75, .5];
    return {
      courseRandom: () => .5,
      modeRandom: () => choices++ % 2 ? .75 : .25,
      windRandom: () => wind[gusts++ % wind.length]
    };
  }
  const pilot = { shouldFlap, knownCourse, fps: 60, maxFrames: 9000 };
  if (typeof module !== 'undefined' && module.exports) module.exports = pilot;
  else root.LittleUpdraftTestPilot = pilot;
})(globalThis);
