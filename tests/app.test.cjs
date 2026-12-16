const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {Game,C}=require('../scripts/engine.js');
function boot(hostname='localhost',search='',events){
 const listeners={}, nodes={};let callback,instance;
 const context=new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(o,k)=>k in o?o[k]:()=>{}});
 for(const id of ['game','score','best','pause','overlay','badge','heading','message','start','flap','status','flight-label','speed-box','speed','speed-status','modes','normal','hard','insane','change-mode']){
   const classes = new Set();
   nodes[id]={hidden:false,textContent:'',events:{},classList:{contains:k=>classes.has(k),toggle(k,on){if(on)classes.add(k);else classes.delete(k);}},addEventListener(k,f){this.events[k]=f;},setAttribute(){},getContext:()=>context};
 }
 class Observed extends Game{constructor(random,options){super(()=>.5,{...options,modeRandom:()=>.5});instance=this;}}
 const document={hidden:false,getElementById:id=>nodes[id],addEventListener:(k,f)=>listeners[k]=f};
 nodes.insane.disabled=true;
 const window={location:{hostname,search},matchMedia:()=>({matches:false}),requestAnimationFrame:f=>callback=f,addEventListener:(k,f)=>listeners[k]=f};
 if (events) {
   const {createAnalytics}=require('../scripts/analytics.js');
   window.LittleUpdraftSend=event=>events.push(event);
   window.LittleUpdraftAnalytics={createAnalytics: ({send})=>createAnalytics({send, now:()=>time, visit:'test-visit'})};
 }
 let time=0;
 vm.runInNewContext(fs.readFileSync(require.resolve('../scripts/app.js'),'utf8'),{document,window,URLSearchParams,LittleUpdraft:{...require('../scripts/engine.js'),Game:Observed}});
 return {listeners,nodes,step:t=>{time=t;callback(t);},instance,document};
}
test('synthetic UI: start, flap, pause, visibility, game over and restart',()=>{
 const {listeners,nodes,step:callback,instance,document}=boot();
 callback(0);assert.equal(nodes.pause.disabled,true);
 assert.equal(nodes['flight-label'].textContent,'NORMAL');
 assert.equal(nodes.speed.textContent,'1×');
 nodes.normal.events.click();assert.equal(instance.state,'playing');assert.equal(nodes.overlay.hidden,true);
 callback(16);nodes.pause.events.click();const y=instance.y;callback(1000);assert.equal(instance.y,y);assert.equal(nodes.overlay.hidden,false);
 nodes.start.events.click();callback(1016);callback(1032);assert.equal(nodes.overlay.hidden,true);assert.notEqual(instance.y,y);
 document.hidden=true;listeners.visibilitychange();assert.equal(nodes.overlay.hidden,false);document.hidden=false;nodes.start.events.click();
 instance.y=600;callback(1050);callback(1066);assert.equal(instance.state,'over');assert.equal(nodes.overlay.hidden,false);assert.match(nodes.status.textContent,/Flight complete/);
 let prevented=false;listeners.keydown({code:'Space',repeat:false,preventDefault(){prevented=true;}});assert.equal(prevented,true);assert.equal(instance.state,'playing');assert.equal(instance.score,0);assert.equal(instance.y,270);assert.equal(nodes.overlay.hidden,true);
 instance.score=3;instance.y=600;callback(1084);nodes['change-mode'].events.click();
 assert.equal(nodes.modes.hidden,false);assert.equal(instance.state,'ready');
 nodes.hard.events.click();assert.equal(instance.mode,'hard');assert.equal(instance.state,'playing');
 assert.equal(nodes['flight-label'].textContent,'HARD');
 instance.score=4;callback(1102);
 assert.equal(nodes.speed.textContent,'1×');
 assert.equal(nodes['speed-box'].classList.contains('speed-up'),false);
 instance.score=5;callback(1120);
 assert.equal(nodes.speed.textContent,'1.05×');
 assert.equal(nodes['speed-box'].classList.contains('speed-up'),true);
 instance.score=114;callback(1138);
 assert.equal(nodes.speed.textContent,'2.93×');
 instance.score=115;callback(1156);
 assert.equal(nodes.speed.textContent,'3×');
 assert.equal(nodes['speed-box'].classList.contains('speed-up'),true);
 instance.time+=1.1;instance.score=120;callback(1174);
 assert.equal(nodes['speed-box'].classList.contains('speed-up'),false);
 instance.y=600;callback(1192);
 assert.equal(nodes.best.textContent,'120');nodes.start.events.click();
 assert.equal(instance.mode,'hard');assert.equal(instance.score,0);
 assert.equal(nodes.speed.textContent,'1×');
 assert.equal(nodes['speed-box'].classList.contains('speed-up'),false);
 instance.y=600;callback(1210);callback(1228);nodes['change-mode'].events.click();
 assert.equal(nodes.best.textContent,'03');nodes.normal.events.click();
 assert.equal(instance.mode,'normal');
 const velocity=instance.velocity;listeners.keydown({code:'Space',repeat:true,preventDefault(){}});assert.equal(instance.velocity,velocity);
 nodes.game.events.pointerdown({button:0,isPrimary:true,preventDefault(){}});assert.equal(instance.velocity,-365);
});

test('iPhone selection and callout prevention is scoped to the play cabinet', () => {
  const css = fs.readFileSync(require.resolve('../style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
  const guards = rules.filter(([, , value]) => /(?:-webkit-touch-callout|-webkit-user-select|(?<![-\w])user-select)\s*:\s*none\b/.test(value));
  assert.equal(guards.length, 1);
  assert.equal(guards[0][1].trim(), '.cabinet');
  const cabinet = guards[0][2];
  for (const property of ['-webkit-touch-callout', '-webkit-user-select', 'user-select']) {
    assert.match(cabinet, new RegExp('(?:^|;)\\s*' + property + '\\s*:\\s*none\\b'));
  }
  assert.match(cabinet, /touch-action\s*:\s*manipulation\b/);
});

test('the game and surrounding hints suppress double-tap zoom without locking the viewport', () => {
  const css = fs.readFileSync(require.resolve('../style.css'), 'utf8');
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  assert.match(css, /canvas\{[^}]*touch-action:manipulation/);
  assert.match(css, /main\{touch-action:manipulation\}/);
  assert.doesNotMatch(html, /user-scalable\s*=\s*no|maximum-scale\s*=|Made for a little play|Everything stays on this page/);
  assert.match(html, />Flap · Space · Tap<\/button>/);
  assert.match(html, /SPACE \/ CLICK \/ TAP TO FLAP/);
});

test('release makes Insane available without a preview link', () => {
 for (const host of ['kurtmeehanpro.github.io','localhost']) {
   const {nodes, instance}=boot(host);
   assert.equal(nodes.insane.disabled,false);
   nodes.insane.events.click();
   assert.equal(instance.mode,'insane');
 }
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 assert.match(html, /<button id="insane"[^>]*>Insane<\/button>/);
 assert.doesNotMatch(html, /Soon|Insane \(preview\)/);
});

test('Insane starts and retries with a separate session best', () => {
 for (const host of ['127.0.0.1','192.168.1.5']) {
   const {nodes, instance, step}=boot(host);
   assert.equal(nodes.insane.disabled,false);
   step(0); nodes.insane.events.click();
   assert.equal(instance.mode,'insane');
   assert.equal(instance.state,'playing');
   assert.equal(nodes['flight-label'].textContent,'INSANE');
   instance.score=115; step(20);
   assert.equal(nodes.speed.textContent,'3.07×');
   assert.equal(nodes['speed-box'].classList.contains('speed-up'),true);
   instance.score=120; step(40);
   assert.equal(nodes.speed.textContent,'3.23×');
   assert.equal(nodes['speed-box'].classList.contains('speed-up'),true);
   instance.y=600; step(60);
   assert.equal(nodes.best.textContent,'120');
   assert.equal(nodes.badge.textContent,'INSANE FLIGHT COMPLETE');
   nodes.start.events.click();
   assert.equal(instance.mode,'insane'); assert.equal(instance.score,0);
   assert.equal(nodes.speed.textContent,'1×');
   instance.y=600;step(80);step(100);
   nodes['change-mode'].events.click(); nodes.hard.events.click();
   assert.equal(nodes.best.textContent,'00');
 }
});

test('release entry point spawns an actual slider after 25 clears and resets on retry', () => {
  const {nodes, instance, step}=boot('localhost');
  nodes.insane.events.click();
  step(0);
  instance.score=25;
  step(10);
  const [tower]=instance.pipes;
  assert.equal(tower.type,'slider');
  assert.equal(tower.maxGap,C.gap);
  instance.y=600; step(20);
  nodes.start.events.click(); step(30);
  assert.equal(instance.score,0);
  assert.equal(instance.pipes[0].type,'fixed');
});

test('Insane wind badge shows only the active wind, persists through pause and flips at 50', () => {
  const {nodes, step, instance: g} = boot('localhost');
  const {C} = require('../scripts/engine.js');
  let draws = 0, now = 0;
  g.windRandom = () => [.5, .75, .5, .75, .5, .75][draws++];
  const text = [];
  nodes.game.getContext('2d').fillText = (label, x, y) => { if (y > C.floor) { assert.equal(x, C.width / 2); text.push(label); } };
  function frame() { text.length = 0; step(now += 10); }
  function through(score) {
    while (g.score < score) {
      g.y = 280; g.velocity = 0; g.nextX = 1000;
      g.pipes = [{x: C.birdX - C.radius - C.pipeWidth + 1, center: 280, scored: false}];
      const before = g.score;
      frame(); assert.equal(g.score, before + 1);
    }
  }
  function tap(multiplier) {
    nodes.game.events.pointerdown({button: 0, isPrimary: true, preventDefault() {}});
    assert.equal(g.velocity, C.flap * multiplier);
  }
  nodes.insane.events.click(); frame();
  through(4); assert.deepEqual(text, ['No wind']); tap(1);
  through(5); assert.deepEqual(text, ['Tailwind']); tap(1.15);
  through(8); assert.deepEqual(text, ['Tailwind']); tap(1.15);
  through(9); assert.deepEqual(text, ['Tailwind']);
  through(10); assert.deepEqual(text, ['No wind']); tap(1); assert.equal(draws, 1);
  through(49); assert.deepEqual(text, ['Tailwind']);
  nodes.pause.events.click(); frame(); nodes.start.events.click(); frame();
  assert.deepEqual(text, ['Tailwind']); tap(1.15);
  through(50); assert.deepEqual(text, ['Headwind']); tap(.85);
  assert.equal(draws, 6);
  g.y = C.floor; frame(); assert.deepEqual(text, []);
  nodes.start.events.click(); frame(); assert.deepEqual(text, ['No wind']); tap(1);
  g.y = C.floor; frame(); nodes['change-mode'].events.click();
  nodes.hard.events.click(); frame(); through(5); assert.deepEqual(text, []); tap(1);
  assert.equal(draws, 6);
});


test('release records an Insane start, completion and retry under the same mode', async () => {
 const events=[];
 const {nodes, instance, step}=boot('kurtmeehanpro.github.io','',events);
 step(0); nodes.insane.events.click();
 step(20); instance.y=600; step(40);
 nodes.start.events.click();
 await Promise.resolve();
 assert.deepEqual(events.map(({type,mode,flight})=>[type,mode,flight]), [
   ['page_load',null,0], ['flight_start','insane',1],
   ['flight_end','insane',1], ['flight_start','insane',2],
 ]);
});
