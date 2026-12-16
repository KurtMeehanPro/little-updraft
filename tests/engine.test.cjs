const {test} = require('node:test');
const assert = require('node:assert/strict');
const {Game,C,circleRect,towerOpening} = require('../scripts/engine.js');
function flight() {const g=new Game(()=>.5);g.flap();return g;}
test('ready waits; flap starts and gravity changes vertical velocity',()=>{
 const g=new Game();g.update(1);assert.equal(g.y,270);assert.equal(g.time,0);
 g.flap();assert.equal(g.state,'playing');assert.equal(g.velocity,C.flap);g.update(.1);assert.ok(g.y<270);assert.ok(g.velocity>C.flap);
});
test('circle collision includes tangencies but excludes diagonal near misses',()=>{
 assert.equal(circleRect(0,0,5,5,-5,10,10),true);
 assert.equal(circleRect(0,0,5,4,4,10,10),false);
 assert.equal(circleRect(8,8,1,5,5,10,10),true);
});
test('ceiling, floor, upper and lower towers end flight; gap stays safe',()=>{
 for(const y of [C.radius, C.floor-C.radius]){const g=flight();g.y=y;g.velocity=0;if(y===C.radius)g.velocity=-20;g.update(C.step);assert.equal(g.state,'over');}
 for(const y of [150,410]){const g=flight();g.y=y;g.velocity=0;g.pipes=[{x:C.birdX-20,center:280,scored:false}];g.update(C.step);assert.equal(g.state,'over');}
 const g=flight();g.y=280;g.velocity=0;g.pipes=[{x:C.birdX-20,center:280,scored:false}];g.update(C.step);assert.equal(g.state,'playing');
});
test('score increments once only after entire bird clears a tower',()=>{
 const g=flight();g.y=280;g.velocity=0;g.nextX=1000;g.pipes=[{x:C.birdX-C.radius-C.pipeWidth+1,center:280,scored:false}];
 g.update(C.step);assert.equal(g.score,1);g.update(.05);assert.equal(g.score,1);
});
test('collision awards no point; game over freezes until explicit restart',()=>{
 const g=flight();g.y=C.floor;g.pipes=[{x:0,center:280,scored:false}];g.update(C.step);assert.equal(g.score,0);assert.equal(g.state,'over');
 const y=g.y;g.flap();g.update(.1);assert.equal(g.y,y);
 g.reset();assert.equal(g.state,'ready');assert.equal(g.score,0);assert.equal(g.y,270);assert.equal(g.velocity,0);assert.deepEqual(g.pipes,[]);assert.equal(g.accumulator,0);g.flap();assert.equal(g.state,'playing');
});
test('30, 60 and 144 Hz frame schedules produce identical fixed-step trajectories',()=>{
 const snapshots=[30,60,144].map(hz=>{const g=flight();for(let i=0;i<hz/2;i++)g.update(1/hz);return [g.y,g.velocity,g.time,g.pipes[0].x];});
 for(let i=1;i<snapshots.length;i++)snapshots[i].forEach((v,j)=>assert.ok(Math.abs(v-snapshots[0][j])<1e-8));
});
test('suspension and invalid deltas cannot teleport or corrupt simulation',()=>{
 const g=flight();for(const dt of [NaN,Infinity,-1,0])g.update(dt);assert.equal(g.time,0);g.update(20);assert.ok(g.time<=.100001);assert.equal(g.state,'playing');
});
test('seeded autopilot passes multiple gaps; spacing and score remain consistent',()=>{
 const g=flight();let steps=0;
 while(g.state==='playing'&&steps++<2400){const next=g.pipes.find(p=>p.x+C.pipeWidth>=C.birdX-C.radius);const target=next?next.center:280;if(g.y>target+12&&g.velocity>0)g.flap();g.update(C.step);}
 assert.equal(g.state,'playing');assert.ok(g.score>=10);for(let i=1;i<g.pipes.length;i++)assert.ok(Math.abs(g.pipes[i].x-g.pipes[i-1].x-C.spacing)<2);
});

test('hard speed compounds every five towers, caps at triple, and resets for a retry', () => {
 const g = new Game(() => .5);
 g.start('hard');
 for (const [score, multiplier] of [[0,1],[4,1],[5,1.05],[10,1.05**2],[114,1.05**22],[115,3],[120,3],[400,3]]) {
   g.score = score;
   assert.equal(g.speed, C.speed * multiplier);
 }
 g.score = 115;
 g.nextX = 1000;
 g.pipes = [{x: 450, center: 280, scored: false}];
 g.update(C.step);
 assert.ok(Math.abs(g.pipes[0].x - (450 - 3 * C.speed * C.step)) < 1e-8);
 g.reset();
 assert.equal(g.mode, 'hard');
 assert.equal(g.speed, C.speed);
 g.start('normal');
 g.score = 400;
 assert.equal(g.speed, C.speed);
 assert.throws(() => g.start('invalid'), /Unknown flight mode/);
});

test('Hard introduces moving towers at 50 and increases their frequency at 100', () => {
 function next(mode, score) {
   const g = new Game(() => .5);
   g.start(mode); g.score = score; g.update(C.step);
   return g.pipes[0].maxGap;
 }
 for (let score = 0; score < 160; score++) {
   assert.equal(next('normal', score), C.gap);
   if (score < 50) assert.equal(next('hard', score), C.gap);
 }
 const count = (first, n) => Array.from({length:n}, (_, i) => next('hard', first+i)).filter(gap => gap > C.gap).length;
 assert.equal(count(50, 15), 3);
 assert.equal(count(100, 15), 5);
 assert.equal(next('hard', 106), 3 * C.gap);
});
test('moving openings stay within 178 to 534 and use the same edges for collision', () => {
 for (const center of [170, 280, 390]) {
   for (let x = -230; x <= 500; x++) {
     const {top,bottom} = towerOpening({x,center,maxGap:3*C.gap});
     assert.ok(bottom-top >= C.gap-1e-8 && bottom-top <= 3*C.gap+1e-8);
     assert.ok(top >= 20-1e-8 && bottom <= C.floor-20+1e-8);
     assert.ok(top <= center-C.gap/2+1e-8 && bottom >= center+C.gap/2-1e-8);
   }
 }
 const peak = towerOpening({x:C.birdX+88,center:170,maxGap:3*C.gap});
 assert.equal(peak.bottom-peak.top, 534);
 for (const [maxGap, y, expected] of [[C.gap,410,'over'],[3*C.gap,410,'playing'],[3*C.gap,565,'over']]) {
   const g = new Game(() => .5); g.start('hard'); g.nextX = 1000;
   g.y = y; g.velocity = 0;
   g.pipes = [{x:C.birdX-10,center:280,scored:false,maxGap}];
   g.update(C.step); assert.equal(g.state,expected);
 }
});

function clearGate(g) {
  // Cross the actual trailing edge in the next fixed step, without a spawn.
  g.nextX = 1000; g.y = 280; g.velocity = 0;
  g.pipes = [{x: C.birdX - C.radius - C.pipeWidth + 1, center: 280, scored: false}];
  const score = g.score;
  g.update(C.step);
  assert.equal(g.score, score + 1);
  assert.equal(g.velocity, C.gravity * C.step, 'a change in wind never kicks the bird');
}

test('Insane wind splits all 256 random bytes evenly across the four quarters', () => {
  const counts = {calm: 0, tailwind: 0, headwind: 0};
  for (let byte = 0; byte < 256; byte++) {
    let draws = 0;
    const g = new Game(() => assert.fail('course draw'), {windRandom: () => { draws++; return byte / 256; }});
    g.start('insane');
    for (let i = 1; i <= 5; i++) {
      clearGate(g);
      assert.equal(draws, i < 4 ? 0 : 1);
      if (i < 5) assert.equal(g.wind, 'calm');
    }
    counts[g.wind]++;
    assert.equal(g.nextWind, null);
  }
  assert.deepEqual(counts, {calm: 128, tailwind: 64, headwind: 64});
});

test('real flights keep five-gate wind blocks and allow consecutive reversals starting at 50 clears', () => {
  const rolls = [.5, .75, .6, .99, .7, .8, .55, .49];
  const blocks = ['calm', 'tailwind', 'calm', 'headwind', 'calm', 'tailwind', 'calm',
    'headwind', 'calm', 'tailwind', 'headwind', 'tailwind', 'calm'];
  for (const hz of [30, 60, 144]) {
    let draws = 0, towers = 0;
    const g = new Game(() => { towers++; return .5; }, {windRandom: () => rolls[draws++]});
    g.start('insane');
    for (let frame = 0; frame < 90 * hz && g.state === 'playing' && g.score < 60; frame++) {
      const block = Math.floor(g.score / 5);
      assert.equal(g.wind, blocks[block]);
      assert.equal(g.nextWind, g.score % 5 === 4 ? blocks[block + 1] : null);
      if (g.y > 302 && g.velocity > 0) {
        g.flap();
        assert.equal(g.velocity, C.flap * ({calm: 1, headwind: .85, tailwind: 1.15})[blocks[block]]);
      }
      g.update(1 / hz);
    }
    assert.equal(g.score, 60);
    assert.equal(g.wind, 'calm');
    assert.equal(draws, 8, 'forced calm blocks consume no rolls');
    assert.equal(towers, g.score + g.pipes.filter(p => !p.scored).length);
  }
});

test('collision, retry and mode changes do not leak wind, forecasts or random draws', () => {
  let draws = 0;
  const g = new Game(() => .5, {windRandom: () => { draws++; return .75; }});
  g.start('insane');
  for (let i = 0; i < 9; i++) clearGate(g);
  assert.equal(g.wind, 'headwind'); assert.equal(g.nextWind, 'calm');
  g.reset(); g.flap();
  assert.equal(g.mode, 'insane'); assert.equal(g.wind, 'calm');
  assert.equal(g.nextWind, null); assert.equal(g.velocity, C.flap);
  for (let i = 0; i < 3; i++) clearGate(g);
  g.y = C.floor; g.pipes = [{x: 30, center: 280, scored: false}]; g.update(C.step);
  assert.equal(g.state, 'over'); assert.equal(g.score, 3); assert.equal(draws, 1);
  g.start('insane');
  for (let i = 0; i < 5; i++) clearGate(g);
  assert.equal(g.wind, 'headwind');
  for (const mode of ['normal', 'hard']) {
    g.start(mode);
    for (let i = 0; i < 60; i++) {
      clearGate(g); g.flap();
      assert.equal(g.velocity, C.flap); assert.equal(g.wind, 'calm'); assert.equal(g.nextWind, null);
    }
  }
  assert.equal(draws, 2);
});

test('a fast Insane tick can forecast and activate in separate collision slices without rerolling', () => {
  let draws = 0;
  const g = new Game(() => .5, {windRandom: () => { draws++; return .5; }});
  g.start('insane'); g.score = 583; g.nextX = 1000;
  g.pipes = [60, 300].map(x => ({x, center: 280, scored: false}));
  g.update(C.step);
  assert.equal(g.score, 585); assert.equal(g.wind, 'tailwind');
  assert.equal(g.nextWind, null); assert.equal(draws, 1);
  g.flap(); assert.equal(g.velocity, C.flap * 1.15);
});

test('Calm Insane matches Hard with the same course and flaps before Hard caps', () => {
 const rng = () => { let x = 33; return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2**32); };
 const snapshot = g => ({speed:g.speed, y:g.y, velocity:g.velocity, score:g.score, pipes:g.pipes, state:g.state, time:g.time});
 for (const score of [0,4,5,49,50,55,99,100,103,114]) {
   const hard = new Game(rng()), insane = new Game(rng(), {windRandom: () => 0});
   hard.start('hard'); insane.start('insane');
   hard.score = insane.score = score;
   for (let step = 0; step < 1500 && hard.state === 'playing'; step++) {
     if (hard.y > 280 && hard.velocity > 0) { hard.flap(); insane.flap(); }
     hard.update(C.step); insane.update(C.step);
     if (hard.score >= 115) {
       const {speed:hardSpeed,...hardState}=snapshot(hard);
       const {speed:insaneSpeed,...insaneState}=snapshot(insane);
       assert.deepEqual(insaneState,hardState);
       assert.ok(insaneSpeed > hardSpeed);
       break;
     }
     assert.deepEqual(snapshot(insane),snapshot(hard));
   }
   assert.equal(insane.mode,'insane');
   insane.reset(); insane.flap();
   assert.equal(insane.mode,'insane'); assert.equal(insane.score,0); assert.equal(insane.speed,C.speed);
 }
});

test('Insane continues the five-gate speed ramp past 3x and resets on retry', () => {
 const g = new Game(() => .5); g.start('insane');
 for (const score of [0,4,5,114,115,119,120,200,400]) {
   g.score=score;
   assert.equal(g.speed,C.speed * 1.05 ** Math.floor(score/5));
 }
 g.score=120;
 assert.ok(g.speed > 3*C.speed);
 g.reset(); g.flap();
 assert.equal(g.mode,'insane'); assert.equal(g.speed,C.speed); assert.equal(g.score,0);
});

test('uncapped Insane cannot skip a tower collision in a fast update', () => {
 for (const [y,expected] of [[100,'over'],[280,'playing']]) {
   const g=new Game(()=>.5); g.start('insane'); g.score=500;
   g.y=y; g.velocity=0; g.nextX=1000;
   g.pipes=[{x:200, center:280, scored:false}];
   assert.ok(g.speed*C.step > 200+C.pipeWidth-(C.birdX-C.radius));
   g.update(C.step);
   assert.equal(g.state,expected); assert.equal(g.score,expected==='over'?500:501);
 }
});


test('experimental Insane towers use the combined cadence and never mix mechanics', () => {
  let rolls = 0;
  const g = new Game(() => .5, {experimentalInsane:true, modeRandom:() => ++rolls % 2 ? .1 : .9});
  g.start('insane');
  function sample(score, n) {
    g.score=score;
    return Array.from({length:n}, () => {
      g.nextX=480; g.pipes=[];
      g.advanceTowers(C.speed*C.step);
      return g.pipes[0];
    });
  }
  assert.ok(sample(24,10).every(p=>p.type==='fixed'));
  for (const [score,cadence] of [[25,5],[49,5],[50,3],[99,3]]) {
    const towers=sample(score,cadence*4);
    const specials=towers.filter(p=>p.type!=='fixed');
    assert.equal(specials.length,4);
    assert.equal(specials.filter(p=>p.type==='slider').length,2);
    for (const p of towers) {
      assert.equal(p.maxGap>C.gap,p.type==='chomper');
      assert.equal(Object.hasOwn(p,'slide'),p.type==='slider');
    }
  }
});

test('slider changes vertical position but never changes gap size or crosses bounds', () => {
  for(const center of [108,170,280,390,466])
    for(const slide of [-48,48]) {
      const tops=new Set();
      for(let x=-68;x<=486;x+=2) {
        const {top,bottom}=towerOpening({x,center,slide,type:'slider'});
        assert.ok(Math.abs(bottom-top-C.gap)<1e-9);
        assert.ok(top>=20 && bottom<=C.floor-20);
        tops.add(top);
      }
      assert.ok(tops.size>50);
    }
});
