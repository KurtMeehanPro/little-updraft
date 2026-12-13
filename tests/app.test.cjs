const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {Game}=require('../scripts/engine.js');
test('synthetic UI: start, flap, pause, visibility, game over and restart',()=>{
 const listeners={}, nodes={};let callback,instance;
 const context=new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(o,k)=>k in o?o[k]:()=>{}});
 for(const id of ['game','score','best','pause','overlay','badge','heading','message','start','flap','status','flight-label','speed-box','speed','speed-status','modes','normal','hard','change-mode']){
   const classes = new Set();
   nodes[id]={hidden:false,textContent:'',events:{},classList:{contains:k=>classes.has(k),toggle(k,on){if(on)classes.add(k);else classes.delete(k);}},addEventListener(k,f){this.events[k]=f;},setAttribute(){},getContext:()=>context};
 }
 class Observed extends Game{constructor(){super(()=>.5);instance=this;}}
 const document={hidden:false,getElementById:id=>nodes[id],addEventListener:(k,f)=>listeners[k]=f};
 const window={matchMedia:()=>({matches:false}),requestAnimationFrame:f=>callback=f,addEventListener:(k,f)=>listeners[k]=f};
 vm.runInNewContext(fs.readFileSync(require.resolve('../scripts/app.js'),'utf8'),{document,window,LittleUpdraft:{...require('../scripts/engine.js'),Game:Observed}});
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
 instance.score=9;callback(1102);
 assert.equal(nodes.speed.textContent,'1×');
 assert.equal(nodes['speed-box'].classList.contains('speed-up'),false);
 instance.score=10;callback(1120);
 assert.equal(nodes.speed.textContent,'1.05×');
 assert.equal(nodes['speed-box'].classList.contains('speed-up'),true);
 instance.score=149;callback(1138);
 assert.equal(nodes.speed.textContent,'1.98×');
 instance.score=150;callback(1156);
 assert.equal(nodes.speed.textContent,'2×');
 assert.equal(nodes['speed-box'].classList.contains('speed-up'),true);
 instance.time+=1.1;instance.score=160;callback(1174);
 assert.equal(nodes['speed-box'].classList.contains('speed-up'),false);
 instance.y=600;callback(1192);
 assert.equal(nodes.best.textContent,'160');nodes.start.events.click();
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
