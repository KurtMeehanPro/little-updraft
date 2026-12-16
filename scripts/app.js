(function () {
  'use strict';
  const { Game, C, towerOpening } = LittleUpdraft;
  // Optional browser setup before app.js: load analytics.js and supply a callback.
  const analytics = window.LittleUpdraftAnalytics?.createAnalytics({
    send: window.LittleUpdraftSend
  });
  const canvas = document.getElementById('game'), ctx = canvas.getContext('2d');
  const $ = id => document.getElementById(id);
  const best = { normal: 0, hard: 0, insane: 0 };
  const game = new Game(Math.random, { experimentalInsane: true });
  const modeLabels = { normal: 'NORMAL', hard: 'HARD', insane: 'INSANE' };
  let lastSpeed = C.speed, speedCueUntil = 0;
  let paused = false, last = null, drift = 0, wasOver = false;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function overlay(badge, heading, message, button) {
    $('overlay').hidden = false; $('badge').textContent = badge; $('heading').textContent = heading;
    $('message').textContent = message; $('start').textContent = button;
    $('modes').hidden = true; $('start').hidden = false;
    $('change-mode').hidden = game.state !== 'over';
  }
  function showModes() {
    game.reset('normal'); wasOver = false; last = null;
    $('overlay').hidden = false; $('modes').hidden = false;
    $('start').hidden = true; $('change-mode').hidden = true;
    $('badge').textContent = 'READY FOR TAKEOFF';
    $('heading').textContent = 'Let’s fly.';
    $('message').textContent = 'Flap through the garden towers.';
    $('status').textContent = 'Choose Normal, Hard, or Insane.';
    sync();
  }
  function startMode(mode) {
    if (document.hidden) return;
    wasOver = false; last = null;
    game.start(mode);
    analytics?.startFlight(game.mode);
    announceFlight();
  }
  function announceFlight() {
    $('overlay').hidden = true;
    $('status').textContent = ({ normal: 'Flying. ', hard: 'Hard flight. ', insane: 'Insane flight. ' }[game.mode]) + 'Space or tap to flap. P to pause.';
    sync();
  }
  function syncSpeed() {
    const speed = game.speed;
    const display = `${Math.round(speed / C.speed * 100) / 100}×`;
    const active = game.state === 'playing' && !paused;
    if (active && speed > lastSpeed) {
      speedCueUntil = game.time + 1;
      $('speed-status').textContent = `Speed up: ${display}`;
    } else if (!active || speed < lastSpeed) {
      speedCueUntil = 0;
      $('speed-status').textContent = '';
    }
    $('speed').textContent = display;
    $('speed-box').classList.toggle('speed-up', active && game.time < speedCueUntil);
    lastSpeed = speed;
  }
  function sync() {
    $('score').textContent = String(game.score).padStart(2, '0');
    $('flight-label').textContent = modeLabels[game.mode];
    syncSpeed();
    $('best').textContent = String(best[game.mode]).padStart(2, '0');
    $('pause').disabled = game.state !== 'playing';
    $('pause').textContent = paused ? '▶' : 'Ⅱ';
    $('pause').setAttribute('aria-label', paused ? 'Resume game' : 'Pause game');
  }
  function act() {
    if (document.hidden) return;
    if (paused) { togglePause(); return; }
    if (game.state === 'over') { game.reset(); wasOver = false; }
    const takingOff = game.state === 'ready';
    game.flap();
    if (takingOff) analytics?.startFlight(game.mode);
    announceFlight();
  }
  function togglePause() {
    if (game.state !== 'playing' || (paused && document.hidden)) return;
    paused = !paused; last = null;
    if (paused) {
      analytics?.pause();
      overlay('TAKE A BREATHER', 'A moment in the sky.', 'Your flight is waiting right here.', 'Keep flying ↗');
    } else {
      analytics?.resume();
      $('overlay').hidden = true;
    }
    $('status').textContent = paused ? 'Paused.' : 'Flight resumed.'; sync();
  }
  $('start').addEventListener('click', act);
  $('normal').addEventListener('click', () => startMode('normal'));
  $('hard').addEventListener('click', () => startMode('hard'));
  const drawInsanePair = makeInsanePainter($('insane'));
  $('insane').addEventListener('click', () => startMode('insane'));
  $('status').textContent = 'Choose Normal, Hard, or Insane.';
  $('change-mode').addEventListener('click', showModes);
  $('flap').addEventListener('click', act);
  $('pause').addEventListener('click', togglePause);
  canvas.addEventListener('pointerdown', event => {
    if (event.isPrimary === false || event.button !== 0) return;
    event.preventDefault();
    act();
  });

  // Some iOS WebKit releases still smart-zoom on canvas despite touch-action.
  // Cancel only a completed one-finger tap; pointerdown already flapped.
  let canvasTap = null;
  canvas.addEventListener('touchstart', event => {
    const touch = event.touches[0];
    canvasTap = event.touches.length === 1 && event.changedTouches.length === 1
      ? { id: touch.identifier, x: touch.clientX, y: touch.clientY, start: event.timeStamp }
      : null;
  }, { passive: true });
  const isNearCanvasTap = touch => canvasTap && touch.identifier === canvasTap.id
    && Math.hypot(touch.clientX - canvasTap.x, touch.clientY - canvasTap.y) <= 12;
  canvas.addEventListener('touchmove', event => {
    if (event.touches.length !== 1 || !isNearCanvasTap(event.touches[0])) canvasTap = null;
  }, { passive: true });
  canvas.addEventListener('touchcancel', () => { canvasTap = null; }, { passive: true });
  canvas.addEventListener('touchend', event => {
    const quickTap = event.touches.length === 0 && event.changedTouches.length === 1
      && isNearCanvasTap(event.changedTouches[0]) && event.timeStamp - canvasTap.start <= 350;
    canvasTap = null;
    if (quickTap && event.cancelable) event.preventDefault();
  }, { passive: false });
  document.addEventListener('keydown', event => {
    if (event.code === 'Space') {
      if (event.target?.closest?.('button') && !event.target.matches('#flap')) return;
      event.preventDefault();
      if (!event.repeat) act();
    }
    if (event.code === 'KeyP' && !event.repeat) togglePause();
  });
  function autoPause() {
    if (game.state === 'playing' && !paused) togglePause();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) autoPause();
    last = null;
  });
  window.addEventListener('blur', autoPause);
  window.addEventListener('pagehide', autoPause);
  function rect(x, y, w, h, fill) { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); }
  function ellipse(x, y, rx, ry, fill) { ctx.fillStyle = fill; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); }
  function cloud(x, y, s) { ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ellipse(0,0,30,10,'#fffdf1a0'); ellipse(-12,-8,15,14,'#fffdf1a0'); ellipse(10,-11,19,17,'#fffdf1a0'); ctx.restore(); }
  function tower(x, y, h, top) {
    if (h <= 0) return;
    rect(x,y,C.pipeWidth,h,'#709c74'); rect(x+6,y,10,h,'#8eb58a'); rect(x+C.pipeWidth-8,y,8,h,'#527e60');
    const capY = top ? y+h-20 : y;
    rect(x-4,capY,C.pipeWidth+8,20,'#456f53'); rect(x-4,capY+3,C.pipeWidth+8,10,'#92b284');
    for (let yy = y+36; yy < y+h-23; yy += 40) { rect(x+22,yy,2,10,'#5f8b66'); rect(x+34,yy+6,15,2,'#5f8b66'); }
    for (let i=0;i<5;i++) { const xx=x+5+i*13, yy=top?y+h+1:y-1; ellipse(xx, yy, 7, 4, '#b8c58c'); }
  }
  const windLabels = { calm: 'No wind', tailwind: 'Tailwind', headwind: 'Headwind' };
  const windColors = { calm: '#454b52', tailwind: '#5ce45b', headwind: '#a92430' };
  function windCue(wind) {
    const width = 164;
    rect((C.width - width) / 2, C.floor + 22, width, 35, windColors[wind]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = wind === 'tailwind' ? '#132631' : '#fffbea';
    ctx.font = '800 21px system-ui';
    ctx.fillText(windLabels[wind], C.width / 2, C.floor + 39.5);
  }
  function makeInsanePainter(button) {
    const fills = new WeakMap();
    const bytes = new Uint8Array(4);
    const textures = [];
    const fallback = '#709c74';

    // Tile positions are generated from assets/insane-tower-fills/manifest.json.
    const atlases = [["set-01.webp",[[0,0],[132,0],[264,0],[396,0],[528,0],[0,396],[132,396],[264,396],[396,396]]],["set-02.webp",[[0,0],[132,0],[264,0],[396,0],[528,0],[0,396],[132,396],[264,396],[396,396],[528,396]]],["set-03.webp",[[0,0],[132,0],[264,0],[396,0],[528,0],[0,396],[132,396],[264,396],[396,396],[528,396]]],["set-04.webp",[[0,0],[132,0],[264,0],[396,0],[528,0],[0,396],[132,396],[264,396],[396,396],[528,396]]]];
    if (window.Image) {
      let pending = atlases.length, offset = 0;
      for (const [name, cells] of atlases) {
        const atlas = new window.Image();
        const first = offset;
        offset += cells.length;
        function ready() { if (--pending === 0) button.disabled = false; }
        atlas.onload = () => {
          for (const [i, [sx, sy]] of cells.entries()) {
            const strip = document.createElement('canvas');
            strip.width = C.pipeWidth;
            strip.height = C.floor;
            const pen = strip.getContext('2d');
            if (!pen) continue;
            for (let y = 0; y < strip.height; y += 198) {
              pen.drawImage(atlas, sx, sy, 132, 396, 0, y, strip.width, 198);
            }
            textures[first + i] = strip;
          }
          ready();
        };
        atlas.onerror = ready;
        atlas.src = 'assets/insane-tower-fills/' + name;
      }
    } else button.disabled = false;

    function roll() {
      // Rejection sampling keeps the 10 fill slots and 39 swatches uniform.
      // This is completely separate from the course and wind RNGs.
      if (!window.crypto?.getRandomValues) return fallback;
      do { window.crypto.getRandomValues(bytes); } while (bytes[0] >= 250);
      const slot = bytes[0] % 10;
      if (slot < 4) return `rgb(${bytes[1]},${bytes[2]},${bytes[3]})`;
      if (slot >= 8) return null; // Outline only: leave the actual scenery visible.
      let swatch = bytes[1];
      while (swatch >= 234) {
        window.crypto.getRandomValues(bytes);
        swatch = bytes[1];
      }
      return textures[swatch % 39] ?? fallback;
    }

    function half(x, y, h, fill) {
      if (h <= 0) return;
      const w = C.pipeWidth;
      // Both strokes are fully inside the hitbox, with a one-pixel overlap.
      // The center also overlaps the inner stroke to prevent subpixel seams.
      if (h > 8 && fill !== null) {
        if (typeof fill === 'string') rect(x+4, y+4, w-8, h-8, fill);
        else ctx.drawImage(fill, 4, y+4, w-8, h-8, x+4, y+4, w-8, h-8);
      }
      ctx.strokeStyle = '#132631';
      ctx.lineWidth = 4;
      ctx.strokeRect(x+2, y+2, w-4, h-4);
      ctx.strokeStyle = '#fffde9';
      ctx.lineWidth = 2;
      ctx.strokeRect(x+4, y+4, w-8, h-8);
    }

    return (pair, top, bottom) => {
      if (!fills.has(pair)) fills.set(pair, roll());
      const fill = fills.get(pair);
      ctx.save();
      half(pair.x, 0, top, fill);
      half(pair.x, bottom, C.floor - bottom, fill);
      ctx.restore();
    };
  }

  function draw() {
    const sky = ctx.createLinearGradient(0,0,0,C.floor); sky.addColorStop(0,'#b9d9d1'); sky.addColorStop(1,'#edf0c7'); rect(0,0,C.width,C.height,sky);
    ellipse(334,100,42,42,'#f8edb7'); ellipse(334,100,55,55,'#fff7d324');
    cloud(80-(drift*9)%550,115,.9); cloud(330-(drift*6)%550,200,.65); cloud(530-(drift*9)%550,115,.9);
    ctx.fillStyle='#bbd0a4';ctx.beginPath();ctx.moveTo(0,480);ctx.quadraticCurveTo(90,350,195,465);ctx.quadraticCurveTo(320,350,420,450);ctx.lineTo(420,574);ctx.lineTo(0,574);ctx.fill();
    ctx.fillStyle='#9eba91';ctx.beginPath();ctx.moveTo(0,525);ctx.quadraticCurveTo(150,435,300,515);ctx.quadraticCurveTo(380,460,420,500);ctx.lineTo(420,574);ctx.lineTo(0,574);ctx.fill();
    for(let i=0;i<10;i++){const x=((i*57-drift*22)%570+570)%570-50;rect(x,540,2,34,'#7b9d7d');ellipse(x-4,550,5,2,'#7b9d7d');ellipse(x+5,544,6,3,'#7b9d7d');}
    for (const p of game.pipes) {
      const { top, bottom } = towerOpening(p);
      if (drawInsanePair && game.mode === 'insane') {
        drawInsanePair(p, top, bottom);
        continue;
      }
      tower(p.x, 0, top, true);
      tower(p.x, bottom, C.floor - bottom, false);
    }
    rect(0,C.floor,C.width,6,'#486e53');rect(0,C.floor+6,C.width,7,'#b8c888');rect(0,C.floor+13,C.width,53,'#ded8b6');
    for(let i=0;i<16;i++)rect(((i*31-drift*50)%496+496)%496-30,604,14,2,'#c4bc99');
    const bob=game.state==='ready'&&!reducedMotion?Math.sin(drift*3)*7:0;
    ctx.save();ctx.translate(C.birdX,game.y+bob);ctx.rotate(game.state==='ready'?-.1:Math.max(-.45,Math.min(1.1,game.velocity/650)));
    ellipse(-2,3,18,15,'#b8753d');ellipse(0,0,18,15,'#f2bc5d');ellipse(3,6,12,8,'#ffe2a0');
    const wing= reducedMotion?0:Math.sin(drift*24)*3;ellipse(-8,3+wing,9,6,'#d78d46');
    ctx.fillStyle='#d6753d';ctx.beginPath();ctx.moveTo(15,-1);ctx.lineTo(27,4);ctx.lineTo(15,7);ctx.fill();
    ellipse(9,-5,5,6,'#fff8df');ellipse(11,-5,2,3,'#28463e');ellipse(12,-6,0.8,1,'#fff');
    ctx.fillStyle='#e7a74d';ctx.beginPath();ctx.moveTo(-15,0);ctx.lineTo(-25,-6);ctx.lineTo(-23,6);ctx.closePath();ctx.fill();ctx.restore();
    if (game.state === 'playing' && !paused) {
      ctx.textAlign='center';ctx.font='800 54px system-ui';
      ctx.fillStyle='#294f4440';ctx.fillText(game.score,211,83);
      // A full-range RGB tower can be pure white behind the score.
      if (drawInsanePair && game.mode === 'insane') {
        ctx.save(); ctx.strokeStyle = '#132631'; ctx.lineWidth = 4;
        ctx.strokeText(game.score, 210, 81); ctx.restore();
      }
      ctx.fillStyle='#fffbea';ctx.fillText(game.score,210,81);
    }
    if (game.mode === 'insane' && game.state === 'playing') {
      ctx.save();
      windCue(game.wind);
      ctx.restore();
    }
  }
  function frame(now) {
    const dt=last===null?0:Math.max(0,(now-last)/1000);last=now;
    if(!paused){if(game.state!=='over')drift+=Math.min(dt,.1);game.update(dt);}
    if (game.state === 'over' && !wasOver) {
      wasOver = true;
      analytics?.endFlight();
      best[game.mode] = Math.max(best[game.mode], game.score);
      overlay({ normal: 'FLIGHT COMPLETE', hard: 'HARD FLIGHT COMPLETE', insane: 'INSANE FLIGHT COMPLETE' }[game.mode],
        game.score ? 'Nicely flown.' : 'A little more lift.',
        `You cleared ${game.score} ${game.score === 1 ? 'gap' : 'gaps'}. Session best: ${best[game.mode]}.`, 'Fly again ↗');
      $('status').textContent = `Flight complete. Score ${game.score}. Activate Fly again or press Space to restart.`;
    }
    sync();draw();window.requestAnimationFrame(frame);
  }
  sync(); window.requestAnimationFrame(frame);
})();
