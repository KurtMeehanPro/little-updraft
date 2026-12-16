(function () {
  const engine = LittleUpdraft;
  const pilot = LittleUpdraftTestPilot;
  const seeded = window.insaneRegression === true;
  const original = engine.Game.prototype.start;
  let game;
  engine.Game.prototype.start = function (mode) {
    game = this;
    if (seeded) {
      const {courseRandom,modeRandom,windRandom} = pilot.knownCourse();
      game.random = courseRandom; game.modeRandom = modeRandom; game.windRandom = windRandom;
    }
    return original.call(this, mode);
  };
  const button = document.getElementById('insane');
  if (button.disabled) return {error:'Insane was not ready'};
  button.click();
  stepFrame(0);
  let frames = 0;
  while (frames < pilot.maxFrames && game.state === 'playing') {
    if (pilot.shouldFlap(game, engine)) document.getElementById('flap').click();
    stepFrame(++frames * 1000 / pilot.fps);
  }
  return {
    run: seeded ? 'repeatable' : 'fresh', score:game.score,
    speed:+(game.speed / engine.C.speed).toFixed(2),
    end:game.state === 'over' ? 'collision' : 'frame budget',
    frames
  };
})()
