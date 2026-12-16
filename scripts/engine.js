/* Shared browser/Node simulation. Fixed 120 Hz steps make motion frame-rate independent. */
(function (root) {
  'use strict';
  const C = Object.freeze({ width: 420, height: 640, floor: 574, birdX: 112, radius: 14, gravity: 1250, flap: -365, speed: 155, pipeWidth: 66, gap: 178, spacing: 240, step: 1 / 120 });
  function circleRect(x, y, r, rx, ry, w, h) {
    const dx = x - Math.max(rx, Math.min(x, rx + w));
    const dy = y - Math.max(ry, Math.min(y, ry + h));
    return dx * dx + dy * dy <= r * r;
  }
  const usesHardRules = mode => mode === 'hard' || mode === 'insane';

  function movingGapLimit(mode, score, towerNumber) {
    if (!usesHardRules(mode) || score < 50) return C.gap;
    const first = score < 100 ? 51 : 101;
    const interval = score < 100 ? 5 : 3;
    const offset = towerNumber - first;
    if (offset % interval !== 0) return C.gap;
    // Cycle through three amplitudes without changing the tower-height random stream.
    const size = 1 + (Math.floor(offset / interval) % 3);
    return C.gap * (1 + 2 * size / 3);
  }
  function towerOpening(tower, x = tower.x) {
    if (tower.type === 'slider') {
      const half = C.gap / 2;
      const progress = Math.max(0, Math.min(1, (C.width + C.pipeWidth - x) / (C.width + 2 * C.pipeWidth)));
      const shift = tower.slide * Math.sin(Math.PI * 2 * progress);
      const center = Math.max(20 + half, Math.min(C.floor - 20 - half, tower.center + shift));
      return { top: center - half, bottom: center + half };
    }
    const maxGap = tower.maxGap ?? C.gap;
    if (maxGap === C.gap) return { top: tower.center - C.gap / 2, bottom: tower.center + C.gap / 2 };

    const peakX = C.birdX + 88;
    const travel = x >= peakX ? C.width + C.pipeWidth - peakX : peakX + 220;
    const progress = Math.max(0, 1 - Math.abs(x - peakX) / travel);
    const eased = progress * progress * (3 - 2 * progress);
    const half = (C.gap + (maxGap - C.gap) * eased) / 2;
    // Shift very wide openings just enough to leave both towers visible.
    const center = Math.max(20 + half, Math.min(tower.center, C.floor - 20 - half));
    return { top: center - half, bottom: center + half };
  }
  function hitsTower(tower, x, y) {
    const { top, bottom } = towerOpening(tower, x);
    return circleRect(C.birdX, y, C.radius, x, 0, C.pipeWidth, top) ||
      circleRect(C.birdX, y, C.radius, x, bottom, C.pipeWidth, C.floor - bottom);
  }
  function movingEdgeContact(tower, travel, startY, endY) {
    // Check integer x crossings inside the bird's span, including the slider's
    // turning point. Interpolate the bird without advancing the game again.
    const left = C.birdX - C.radius - C.pipeWidth;
    const right = C.birdX + C.radius;
    const fromX = tower.x + travel;
    if (tower.x > right || fromX < left) return null;
    for (let x = Math.min(right, Math.floor(fromX)); x > tower.x && x >= left; x--) {
      const y = endY + (startY - endY) * ((x - tower.x) / travel);
      if (hitsTower(tower, x, y)) return { rewind: x - tower.x, y };
    }
    return null;
  }
  // Keep the course and artwork RNGs untouched, even in the default browser game.
  const randomWind = () => root.crypto.getRandomValues(new Uint8Array(1))[0] / 256;
  class Game {
    constructor(random = Math.random, { experimentalInsane = false, modeRandom = Math.random, windRandom = randomWind } = {}) {
      this.random = random; this.experimentalInsane = experimentalInsane; this.modeRandom = modeRandom;
      this.windRandom = windRandom;
      this.reset();
    }
    start(mode) {
      if (mode !== 'normal' && !usesHardRules(mode)) throw new RangeError('Unknown flight mode');
      this.reset(mode);
      this.flap();
    }
    get speed() {
      if (!usesHardRules(this.mode)) return C.speed;
      const multiplier = 1.05 ** Math.floor(this.score / 5);
      return C.speed * (this.mode === 'insane' ? multiplier : Math.min(3, multiplier));
    }
    reset(mode = this.mode ?? 'normal') {
      this.mode = mode; this.state = 'ready'; this.y = 270; this.velocity = 0;
      this.score = 0; this.time = 0; this.accumulator = 0; this.pipes = []; this.nextX = 480;
      this.specialCadence = 0; this.specialIndex = 0; this.chomperIndex = 0;
      this.wind = 'calm'; this.nextWind = null;
    }
    pickWind(clears) {
      if (clears < 50 && this.wind !== 'calm') return 'calm';
      const roll = this.windRandom();
      return roll < .5 ? 'calm' : roll < .75 ? 'tailwind' : 'headwind';
    }
    advanceWind() {
      // Forecast one gate ahead. Use the upcoming boundary for the 50-clear rule.
      if (this.score % 5 === 4) this.nextWind = this.pickWind(this.score + 1);
      if (this.score % 5 === 0) {
        this.wind = this.nextWind ?? this.pickWind(this.score);
        this.nextWind = null;
      }
    }
    flap() {
      if (this.state === 'over') return;
      if (this.state === 'ready') this.state = 'playing';
      this.velocity = C.flap * (this.wind === 'tailwind' ? 1.15 : this.wind === 'headwind' ? .85 : 1);
    }
    update(dt) {
      if (this.state !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      // Discard long suspension gaps rather than teleporting after a hidden tab.
      this.accumulator += Math.min(dt, 0.1);
      while (this.accumulator + 1e-10 >= C.step && this.state === 'playing') { this.tick(); this.accumulator -= C.step; }
    }
    tick() {
      this.time += C.step;
      const startY = this.y;
      this.velocity += C.gravity * C.step;
      const deltaY = this.velocity * C.step;
      const travel = this.speed * C.step;
      // Keep collision checks close together even when Insane scrolls
      // farther than a bird radius in one fixed update.
      const slices = Math.ceil(travel / C.radius);
      if (!Number.isSafeInteger(slices)) { this.state = 'over'; return; }
      if (slices === 1) {
        this.y += deltaY;
        this.advanceTowers(travel, startY);
        return;
      }
      for (let i = 1; i <= slices && this.state === 'playing'; i++) {
        const previousY = this.y;
        this.y = startY + deltaY * (i / slices);
        this.advanceTowers(travel / slices, previousY);
      }
    }
    nextInsaneType() {
      const cadence = this.score >= 50 ? 3 : this.score >= 25 ? 5 : 0;
      if (cadence !== this.specialCadence) {
        this.specialCadence = cadence;
        this.specialIndex = 0;
      }
      if (!cadence || this.specialIndex++ % cadence !== 0) return 'fixed';
      // One combined slot, then one provisional 50/50 choice for the playtest.
      return this.modeRandom() < 0.5 ? 'chomper' : 'slider';
    }
    advanceTowers(travel, previousY = this.y) {
      this.nextX -= travel;
      if (this.nextX <= C.width + C.pipeWidth) {
        const number = this.score + this.pipes.filter(pipe => !pipe.scored).length + 1;
        const tower = { x: this.nextX, center: 170 + this.random() * 220, scored: false };
        if (this.mode === 'insane' && this.experimentalInsane) {
          tower.type = this.nextInsaneType();
          tower.maxGap = C.gap;
          if (tower.type === 'chomper') {
            // Gate number modulo three freezes once every third tower is special.
            const size = 1 + this.chomperIndex++ % 3;
            tower.maxGap = C.gap * (1 + 2 * size / 3);
          } else if (tower.type === 'slider') {
            tower.slide = (number % 2 ? 1 : -1) * 48;
          }
        } else {
          tower.maxGap = movingGapLimit(this.mode, this.score, number);
        }
        this.pipes.push(tower);
        this.nextX += C.spacing;
      }
      for (const pipe of this.pipes) pipe.x -= travel;
      const hit = this.y - C.radius <= 0 || this.y + C.radius >= C.floor || this.pipes.some(p => {
        if (p.type === 'slider' || p.type === 'chomper') {
          const contact = movingEdgeContact(p, travel, previousY, this.y);
          if (contact) {
            // Freeze the bird and the whole course at the point of contact.
            this.y = contact.y;
            this.nextX += contact.rewind;
            for (const pipe of this.pipes) pipe.x += contact.rewind;
            return true;
          }
        }
        return hitsTower(p, p.x, this.y);
      });
      if (hit) { this.state = 'over'; return; }
      for (const p of this.pipes) if (!p.scored && p.x + C.pipeWidth < C.birdX - C.radius) {
        p.scored = true; this.score++;
        if (this.mode === 'insane') this.advanceWind();
      }
      this.pipes = this.pipes.filter(p => p.x + C.pipeWidth > -5);
    }
  }
  const api = { C, Game, circleRect, towerOpening };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LittleUpdraft = api;
})(globalThis);
