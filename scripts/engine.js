/* Shared browser/Node simulation. Fixed 120 Hz steps make motion frame-rate independent. */
(function (root) {
  'use strict';
  const C = Object.freeze({ width: 420, height: 640, floor: 574, birdX: 112, radius: 14, gravity: 1250, flap: -365, speed: 155, pipeWidth: 66, gap: 178, spacing: 240, step: 1 / 120 });
  function circleRect(x, y, r, rx, ry, w, h) {
    const dx = x - Math.max(rx, Math.min(x, rx + w));
    const dy = y - Math.max(ry, Math.min(y, ry + h));
    return dx * dx + dy * dy <= r * r;
  }
  class Game {
    constructor(random = Math.random) { this.random = random; this.reset(); }
    reset() { this.state = 'ready'; this.y = 270; this.velocity = 0; this.score = 0; this.time = 0; this.accumulator = 0; this.pipes = []; this.nextX = 480; }
    flap() { if (this.state === 'over') return; if (this.state === 'ready') this.state = 'playing'; this.velocity = C.flap; }
    update(dt) {
      if (this.state !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      // Discard long suspension gaps rather than teleporting after a hidden tab.
      this.accumulator += Math.min(dt, 0.1);
      while (this.accumulator + 1e-10 >= C.step && this.state === 'playing') { this.tick(); this.accumulator -= C.step; }
    }
    tick() {
      this.time += C.step;
      this.velocity += C.gravity * C.step;
      this.y += this.velocity * C.step;
      this.nextX -= C.speed * C.step;
      if (this.nextX <= C.width + C.pipeWidth) {
        this.pipes.push({ x: this.nextX, center: 170 + this.random() * 220, scored: false });
        this.nextX += C.spacing;
      }
      for (const pipe of this.pipes) pipe.x -= C.speed * C.step;
      const hit = this.y - C.radius <= 0 || this.y + C.radius >= C.floor || this.pipes.some(p =>
        circleRect(C.birdX, this.y, C.radius, p.x, 0, C.pipeWidth, p.center - C.gap / 2) ||
        circleRect(C.birdX, this.y, C.radius, p.x, p.center + C.gap / 2, C.pipeWidth, C.floor - p.center - C.gap / 2));
      if (hit) { this.state = 'over'; return; }
      for (const p of this.pipes) if (!p.scored && p.x + C.pipeWidth < C.birdX - C.radius) { p.scored = true; this.score++; }
      this.pipes = this.pipes.filter(p => p.x + C.pipeWidth > -5);
    }
  }
  const api = { C, Game, circleRect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LittleUpdraft = api;
})(globalThis);
