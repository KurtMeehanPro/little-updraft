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
 assert.throws(() => g.start('insane'), /Unknown flight mode/);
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
