// render.js — Voidlight Expedition canvas renderer.
// Original code written for this game. Canvas 2D only, no images, no fonts
// loaded from network, no network requests. Works in a 1280x480 viewport.
//
// Coordinate conventions (shared with world.js / ship.js / rover.js / main.js):
// - Orbit mode: world space is bounds.w x bounds.h (3600 x 2400).
// - Surface mode: x is distance along the terrain, y is screen-style world
//   y (down positive); terrainHeight(planet, x) returns the ground y.
// - state.camera {x, y} is the view-centre in world coordinates.

import { mulberry32 } from './world.js';
import * as WorldModule from './world.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const WORLD_W = 3600;
const WORLD_H = 2400;

const PLANET_STYLE = {
  pyra: { color: '#ff6a2a', glow: '#ff9a3d', dark: '#7a2408', ring: true },
  pelagia: { color: '#35c8e8', glow: '#7fe3ff', dark: '#0a4a63', ring: true },
  sylvane: { color: '#7dff5e', glow: '#b8ff9a', dark: '#1d5c10', ring: true },
};

const NEBULA_COLORS = [
  'rgba(124, 77, 255, 0.20)',
  'rgba(53, 200, 232, 0.16)',
  'rgba(255, 106, 42, 0.12)',
  'rgba(125, 255, 94, 0.10)',
  'rgba(255, 77, 141, 0.12)',
];

const STAR_TINTS = ['#ffffff', '#ffffff', '#ffffff', '#cfe4ff', '#ffe9c9', '#d8ffd0'];

// ---------------------------------------------------------------------------
// Starfield data
// ---------------------------------------------------------------------------

// createStars(seed) -> { layers, nebulae }
// Star positions are normalised 0..1 across a virtual sky the size of the
// world; each layer scrolls with its own parallax factor against the camera.
export function createStars(seed) {
  const rng = mulberry32((seed >>> 0) || 1);
  const counts = [150, 110, 80];
  const parallaxes = [0.12, 0.30, 0.55];
  const layers = [];
  for (let l = 0; l < 3; l++) {
    const stars = [];
    for (let i = 0; i < counts[l]; i++) {
      stars.push({
        x: rng(),
        y: rng(),
        r: 0.5 + rng() * (l === 2 ? 1.7 : 1.0),
        a: 0.35 + rng() * 0.65,
        tw: rng() * Math.PI * 2,
        tint: STAR_TINTS[Math.floor(rng() * STAR_TINTS.length)],
      });
    }
    layers.push({ parallax: parallaxes[l], stars });
  }

  const nebulae = [];
  for (let i = 0; i < 5; i++) {
    nebulae.push({
      x: rng(),
      y: rng(),
      r: 0.16 + rng() * 0.22, // fraction of min(view.w, view.h) * 2
      color: NEBULA_COLORS[i % NEBULA_COLORS.length],
    });
  }
  return { layers, nebulae };
}

// ---------------------------------------------------------------------------
// Canvas sizing
// ---------------------------------------------------------------------------

// Size the canvas backing store for the current devicePixelRatio (capped
// at 2). Returns CSS-pixel dimensions plus the dpr used, so main.js can
// scale the context: ctx.setTransform(dpr, 0, 0, dpr, 0, 0).
export function resize(canvas) {
  const dpr =
    typeof window !== 'undefined' && window.devicePixelRatio
      ? Math.min(window.devicePixelRatio, 2)
      : 1;
  const w = canvas.clientWidth || canvas.width || 1280;
  const h = canvas.clientHeight || canvas.height || 480;
  const bw = Math.max(1, Math.round(w * dpr));
  const bh = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  return { w, h, dpr };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

function planetStyle(planet) {
  if (planet && planet.id && PLANET_STYLE[planet.id]) return PLANET_STYLE[planet.id];
  const color = (planet && planet.color) || '#9fb4d8';
  const glow = (planet && planet.glow) || color;
  return { color, glow, dark: '#1a2436', ring: false };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Deterministic fallback terrain (only used if world.js exposes no
// terrainHeight anywhere). Real terrain always comes from world.js.
function fallbackTerrain(planet, x) {
  const seed = hashString((planet && planet.id) || 'pyra');
  const rng = mulberry32(seed);
  const a1 = 40 + rng() * 50;
  const a2 = 25 + rng() * 35;
  const a3 = 12 + rng() * 18;
  const p1 = 0.004 + rng() * 0.004;
  const p2 = 0.011 + rng() * 0.006;
  const p3 = 0.03 + rng() * 0.02;
  return (
    620 +
    Math.sin(x * p1 + seed) * a1 +
    Math.sin(x * p2 + seed * 0.7) * a2 +
    Math.sin(x * p3 + seed * 1.3) * a3
  );
}

function terrainY(state, planet, x) {
  const w = state.world;
  if (w && typeof w.terrainHeight === 'function') return w.terrainHeight(planet, x);
  if (typeof WorldModule.terrainHeight === 'function') {
    return WorldModule.terrainHeight(planet, x);
  }
  return fallbackTerrain(planet, x);
}

function currentPlanet(state) {
  if (state.planet) return state.planet;
  const planets = (state.world && state.world.planets) || [];
  if (state.rover && state.rover.planetId) {
    const found = planets.find((p) => p.id === state.rover.planetId);
    if (found) return found;
  }
  return planets[0] || null;
}

function isThrusting(state) {
  // updateShip() already reduces the keys to this one flag.
  return !!(state.ship && state.ship.thrusting);
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------

function cameraFor(state, view) {
  let cx;
  let cy;
  const world = state.world || {};
  const bounds = world.bounds || { w: WORLD_W, h: WORLD_H };

  if (state.mode === 'surface' && state.rover) {
    const planet = currentPlanet(state);
    const gy = planet ? terrainY(state, planet, state.rover.x) : 620;
    cx = state.rover.x;
    cy = gy - view.h * 0.42;
    // Clamp horizontally to the explored strip (sites + margin).
    const sites = (planet && planet.sites) || [];
    let maxX = 2400;
    for (const s of sites) maxX = Math.max(maxX, (s.sx || 0) + 500);
    cx = clamp(cx, view.w / 2 - 200, Math.max(view.w / 2 - 200, maxX - view.w / 2));
    cy = clamp(cy, 120, Math.max(120, gy - view.h * 0.2));
  } else if (state.ship) {
    cx = state.ship.x;
    cy = state.ship.y;
    if (bounds.w > view.w) cx = clamp(cx, view.w / 2, bounds.w - view.w / 2);
    else cx = bounds.w / 2;
    if (bounds.h > view.h) cy = clamp(cy, view.h / 2, bounds.h - view.h / 2);
    else cy = bounds.h / 2;
  } else {
    cx = bounds.w / 2;
    cy = bounds.h / 2;
  }

  state.camera = state.camera || { x: 0, y: 0 };
  state.camera.x = cx;
  state.camera.y = cy;
  return state.camera;
}

// ---------------------------------------------------------------------------
// Background: starfield + nebulae
// ---------------------------------------------------------------------------

function drawBackground(ctx, state, view, now, camX, camY, parallaxScale) {
  // Deep-space vertical gradient.
  const bg = ctx.createLinearGradient(0, 0, 0, view.h);
  bg.addColorStop(0, '#04060f');
  bg.addColorStop(0.55, '#070b1d');
  bg.addColorStop(1, '#0b1026');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, view.w, view.h);

  const stars = state.stars || (state.stars = createStars(state.seed || 1));

  // Nebulae drift very slowly against the camera.
  for (const n of stars.nebulae) {
    const r = n.r * Math.min(view.w, view.h) * 2;
    const px = mod(n.x * view.w - camX * 0.08 * parallaxScale, view.w + r * 2) - r;
    const py = mod(n.y * view.h - camY * 0.08 * parallaxScale, view.h + r * 2) - r;
    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, n.color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(px - r, py - r, r * 2, r * 2);
  }

  // Three parallax star layers, wrapping across the view.
  for (const layer of stars.layers) {
    for (const s of layer.stars) {
      const px = mod(s.x * view.w - camX * layer.parallax * parallaxScale, view.w);
      const py = mod(s.y * view.h - camY * layer.parallax * parallaxScale, view.h);
      const twinkle = 0.65 + 0.35 * Math.sin(now / 900 + s.tw);
      ctx.globalAlpha = s.a * twinkle;
      ctx.fillStyle = s.tint;
      ctx.beginPath();
      ctx.arc(px, py, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Orbit-mode drawing
// ---------------------------------------------------------------------------

function drawOrbitCircle(ctx, cx, cy, r, dash) {
  ctx.save();
  ctx.strokeStyle = 'rgba(160, 190, 255, 0.28)';
  ctx.lineWidth = 1;
  ctx.setLineDash(dash || [6, 8]);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawPlanet(ctx, sx, sy, r, planet, now) {
  const st = planetStyle(planet);

  // Atmosphere glow.
  const glow = ctx.createRadialGradient(sx, sy, r * 0.7, sx, sy, r * 1.9);
  glow.addColorStop(0, st.glow + '55');
  glow.addColorStop(0.5, st.glow + '22');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(sx, sy, r * 1.9, 0, Math.PI * 2);
  ctx.fill();

  // Sphere body: radial gradient, light from upper-left.
  const g = ctx.createRadialGradient(
    sx - r * 0.35, sy - r * 0.4, r * 0.1,
    sx, sy, r,
  );
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.18, st.glow);
  g.addColorStop(0.55, st.color);
  g.addColorStop(1, st.dark);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.fill();

  // Surface detail: darker bands clipped to the disc.
  ctx.save();
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  const rng = mulberry32(hashString(planet.id || 'planet'));
  for (let i = 0; i < 4; i++) {
    const by = sy - r + rng() * r * 2;
    const bh = r * (0.08 + rng() * 0.16);
    ctx.beginPath();
    ctx.ellipse(sx, by, r * 1.05, bh, (rng() - 0.5) * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // Slow drifting bright patch (cloud / lava glow).
  const drift = (now / 9000 + rng()) % 1;
  ctx.fillStyle = planet.id === 'pyra' ? 'rgba(255, 220, 120, 0.35)' : 'rgba(255,255,255,0.20)';
  ctx.beginPath();
  ctx.ellipse(sx - r * 0.5 + drift * r, sy - r * 0.25, r * 0.45, r * 0.16, 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Thin tilted ring.
  if (st.ring) {
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-0.35);
    ctx.strokeStyle = st.glow + 'aa';
    ctx.lineWidth = Math.max(1.5, r * 0.06);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.55, r * 0.34, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Name label.
  ctx.save();
  ctx.fillStyle = 'rgba(230, 238, 255, 0.92)';
  ctx.font = `600 ${Math.max(11, Math.round(r * 0.16))}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText((planet.name || '').toUpperCase(), sx, sy + r * 1.35);
  if (planet.sub) {
    ctx.fillStyle = 'rgba(180, 195, 230, 0.75)';
    ctx.font = `${Math.max(10, Math.round(r * 0.11))}px system-ui, sans-serif`;
    ctx.fillText(planet.sub, sx, sy + r * 1.35 + 14);
  }
  ctx.restore();
}

function drawStation(ctx, sx, sy, r, now) {
  // Docked-ring station with spokes, rotating slowly.
  ctx.save();
  ctx.translate(sx, sy);

  // Glow.
  const glow = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 2.1);
  glow.addColorStop(0, 'rgba(255, 214, 130, 0.30)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, r * 2.1, 0, Math.PI * 2);
  ctx.fill();

  // Rotating outer ring.
  ctx.rotate(now / 9000);
  ctx.strokeStyle = '#d8c690';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#8a7a4d';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.rotate(-now / 9000);

  // Spokes + hub.
  ctx.strokeStyle = '#b7a86e';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3);
    ctx.lineTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
    ctx.stroke();
  }
  const hub = ctx.createRadialGradient(-4, -5, 1, 0, 0, r * 0.34);
  hub.addColorStop(0, '#fff6d8');
  hub.addColorStop(0.5, '#e8c96a');
  hub.addColorStop(1, '#7a6420');
  ctx.fillStyle = hub;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
  ctx.fill();

  // Blinking beacon.
  const blink = 0.5 + 0.5 * Math.sin(now / 350);
  ctx.globalAlpha = 0.4 + 0.6 * blink;
  ctx.fillStyle = '#ff5d5d';
  ctx.beginPath();
  ctx.arc(0, -r * 0.34, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();

  ctx.save();
  ctx.fillStyle = 'rgba(230, 238, 255, 0.92)';
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('LIGHTHOUSE STATION', sx, sy + r + 16);
  ctx.restore();
}

function drawAsteroid(ctx, sx, sy, r, seed, now) {
  const rng = mulberry32(seed);
  const points = 8;
  const verts = [];
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2;
    const rr = r * (0.7 + rng() * 0.5);
    verts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
  }
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(now / 20000 + seed * 0.01);
  ctx.fillStyle = '#6d6a63';
  ctx.strokeStyle = '#3d3b36';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(verts[0][0], verts[0][1]);
  for (let i = 1; i < points; i++) ctx.lineTo(verts[i][0], verts[i][1]);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.beginPath();
  ctx.arc(-r * 0.25, -r * 0.3, r * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBuoy(ctx, sx, sy, now) {
  const pulse = 0.6 + 0.4 * Math.sin(now / 400);
  ctx.save();
  ctx.translate(sx, sy);
  ctx.globalAlpha = pulse;
  ctx.strokeStyle = '#37e0ff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#37e0ff';
  ctx.beginPath();
  ctx.moveTo(0, -7);
  ctx.lineTo(6, 0);
  ctx.lineTo(0, 7);
  ctx.lineTo(-6, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#062a33';
  ctx.font = '700 9px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('F', 0, 0.5);
  ctx.restore();
}

function drawShip(ctx, sx, sy, angle, thrusting, now) {
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(angle);

  // Thrust flame (flickers with time).
  if (thrusting) {
    const flick = 14 + Math.sin(now / 40) * 4 + Math.random() * 5;
    const flame = ctx.createLinearGradient(-10, 0, -10 - flick, 0);
    flame.addColorStop(0, 'rgba(255, 220, 120, 0.95)');
    flame.addColorStop(0.5, 'rgba(255, 120, 40, 0.8)');
    flame.addColorStop(1, 'rgba(255, 60, 20, 0)');
    ctx.fillStyle = flame;
    ctx.beginPath();
    ctx.moveTo(-9, -5);
    ctx.lineTo(-10 - flick, 0);
    ctx.lineTo(-9, 5);
    ctx.closePath();
    ctx.fill();
    // Flame particles.
    ctx.fillStyle = 'rgba(255, 180, 80, 0.8)';
    for (let i = 0; i < 4; i++) {
      const px = -14 - Math.random() * flick;
      const py = (Math.random() - 0.5) * 10;
      ctx.beginPath();
      ctx.arc(px, py, 1.2 + Math.random() * 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Hull: dart-shaped vector polygon.
  const hull = ctx.createLinearGradient(-12, 0, 16, 0);
  hull.addColorStop(0, '#8fa3c8');
  hull.addColorStop(0.6, '#dfe8f7');
  hull.addColorStop(1, '#9fb2d4');
  ctx.fillStyle = hull;
  ctx.strokeStyle = '#4a5a78';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(17, 0);
  ctx.lineTo(-8, -10);
  ctx.lineTo(-13, -4);
  ctx.lineTo(-6, 0);
  ctx.lineTo(-13, 4);
  ctx.lineTo(-8, 10);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Cockpit + wing lights.
  ctx.fillStyle = '#35c8e8';
  ctx.beginPath();
  ctx.arc(6, 0, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ff5d5d';
  ctx.beginPath();
  ctx.arc(-9, -7.5, 1.8, 0, Math.PI * 2);
  ctx.arc(-9, 7.5, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSiteMarker(ctx, sx, sy, site, now) {
  if (site.hidden && !site.revealed) return;
  ctx.save();
  ctx.translate(sx, sy);
  if (site.sampled) {
    // Sampled: green check in a circle.
    ctx.strokeStyle = '#7dff5e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#7dff5e';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(-1, 3.5);
    ctx.lineTo(4.5, -3.5);
    ctx.stroke();
  } else {
    // Unsampled: pulsing diamond; hidden sites use a violet tint.
    const pulse = site.hidden ? 0.55 + 0.45 * Math.sin(now / 300) : 1;
    ctx.globalAlpha = pulse;
    ctx.fillStyle = site.hidden ? '#c07dff' : '#ffd166';
    ctx.strokeStyle = site.hidden ? '#e9ccff' : '#fff3c4';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(7, 0);
    ctx.lineTo(0, 8);
    ctx.lineTo(-7, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.fillStyle = 'rgba(230, 238, 255, 0.85)';
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(site.name || '', sx, sy - 12);
    ctx.restore();
    return;
  }
  ctx.restore();
}

function drawScanPulse(ctx, sx, sy, scan, now) {
  if (!scan || !scan.active) return;
  const age = now - (scan.startedAt || now);
  const r = scan.r != null ? scan.r : Math.min(260, age * 0.35);
  const alpha = clamp(1 - age / 1400, 0, 1);
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#7fe3ff';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = alpha * 0.5;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(sx, sy, r * 0.7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawOrbit(ctx, state, view, now) {
  const cam = cameraFor(state, view);
  drawBackground(ctx, state, view, now, cam.x, cam.y, 1);
  const toX = (wx) => wx - cam.x + view.w / 2;
  const toY = (wy) => wy - cam.y + view.h / 2;
  const world = state.world || {};
  const station = world.station || { x: 600, y: 600, r: 46 };

  // Landing circles (dashed rings around each planet): fly inside one and
  // slow down, then press E to land.
  for (const p of world.planets || []) {
    if (p.orbitR) drawOrbitCircle(ctx, toX(p.x), toY(p.y), p.orbitR);
  }

  // Fuel buoys.
  for (const b of world.buoys || []) {
    if (!b.taken) drawBuoy(ctx, toX(b.x), toY(b.y), now);
  }

  // Asteroids.
  (world.asteroids || []).forEach((a, i) => {
    drawAsteroid(ctx, toX(a.x), toY(a.y), a.r || 14, i * 7 + 3, now);
  });

  // Planets.
  for (const p of world.planets || []) {
    drawPlanet(ctx, toX(p.x), toY(p.y), p.r || 90, p, now);
  }

  // Station.
  drawStation(ctx, toX(station.x), toY(station.y), station.r || 46, now);

  // Sampling-site markers (orbit positions).
  for (const p of world.planets || []) {
    for (const s of p.sites || []) {
      drawSiteMarker(ctx, toX(s.x), toY(s.y), s, now);
    }
  }

  // Auto-route: dashed line to the clicked target + target marker.
  const ship = state.ship;
  if (ship && ship.target) {
    ctx.save();
    ctx.strokeStyle = 'rgba(127, 227, 255, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(toX(ship.x), toY(ship.y));
    ctx.lineTo(toX(ship.target.x), toY(ship.target.y));
    ctx.stroke();
    ctx.setLineDash([]);
    const tx = toX(ship.target.x);
    const ty = toY(ship.target.y);
    ctx.strokeStyle = '#7fe3ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(tx, ty, 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tx - 15, ty);
    ctx.lineTo(tx - 6, ty);
    ctx.moveTo(tx + 6, ty);
    ctx.lineTo(tx + 15, ty);
    ctx.moveTo(tx, ty - 15);
    ctx.lineTo(tx, ty - 6);
    ctx.moveTo(tx, ty + 6);
    ctx.lineTo(tx, ty + 15);
    ctx.stroke();
    ctx.restore();
  }

  // Ship.
  if (ship) {
    drawShip(ctx, toX(ship.x), toY(ship.y), ship.angle || 0, isThrusting(state), now);
  }

  // Scan pulse.
  if (state.scan && state.scan.active) {
    drawScanPulse(ctx, toX(state.scan.x), toY(state.scan.y), state.scan, now);
  }
}

// ---------------------------------------------------------------------------
// Surface-mode drawing
// ---------------------------------------------------------------------------

function drawRover(ctx, sx, sy, angle, sampling, now) {
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(angle || 0);

  // Sampling arm (raised while sampling).
  if (sampling) {
    ctx.strokeStyle = '#c9d6ee';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(8, -6);
    ctx.lineTo(20, -16 - Math.sin(now / 200) * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(20, -16 - Math.sin(now / 200) * 2, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Body: angular vector rover.
  const body = ctx.createLinearGradient(-16, 0, 16, 0);
  body.addColorStop(0, '#7d8aa5');
  body.addColorStop(0.6, '#d5deef');
  body.addColorStop(1, '#8fa0c0');
  ctx.fillStyle = body;
  ctx.strokeStyle = '#3c4a66';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-16, -4);
  ctx.lineTo(-10, -12);
  ctx.lineTo(10, -12);
  ctx.lineTo(16, -4);
  ctx.lineTo(14, 2);
  ctx.lineTo(-14, 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Mast + sensor dish.
  ctx.strokeStyle = '#c9d6ee';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-4, -12);
  ctx.lineTo(-4, -20);
  ctx.stroke();
  ctx.fillStyle = '#35c8e8';
  ctx.beginPath();
  ctx.arc(-4, -21, 3, 0, Math.PI * 2);
  ctx.fill();

  // Wheels.
  ctx.fillStyle = '#23262e';
  ctx.strokeStyle = '#565b66';
  ctx.lineWidth = 1.5;
  for (const wx of [-10, 10]) {
    ctx.beginPath();
    ctx.arc(wx, 4, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#8a8f9c';
    ctx.beginPath();
    ctx.moveTo(wx - 4, 4);
    ctx.lineTo(wx + 4, 4);
    ctx.moveTo(wx, 0);
    ctx.lineTo(wx, 8);
    ctx.stroke();
    ctx.strokeStyle = '#565b66';
  }
  ctx.restore();
}

function drawSurfaceSite(ctx, sx, sy, site, sampling, now) {
  if (site.hidden && !site.revealed) return;
  ctx.save();
  ctx.translate(sx, sy);
  // Marker post + beacon.
  ctx.strokeStyle = site.sampled ? '#7dff5e' : site.hidden ? '#c07dff' : '#ffd166';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -26);
  ctx.stroke();
  const pulse = 0.6 + 0.4 * Math.sin(now / 350);
  ctx.globalAlpha = pulse;
  ctx.fillStyle = site.sampled ? '#7dff5e' : site.hidden ? '#c07dff' : '#ffd166';
  ctx.beginPath();
  ctx.moveTo(0, -36);
  ctx.lineTo(7, -26);
  ctx.lineTo(0, -16);
  ctx.lineTo(-7, -26);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  // Sampling progress ring.
  if (sampling && sampling.siteId === site.id) {
    const p = clamp(sampling.progress || 0, 0, 1);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, -26, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(0, -26, 14, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Label.
  ctx.save();
  ctx.fillStyle = 'rgba(230, 238, 255, 0.9)';
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(site.name || '', sx, sy - 46);
  ctx.restore();
}

function drawHazard(ctx, state, view, now, planet, cam, toX, toY) {
  const hazard = (planet && planet.hazard) || {};
  const type = hazard.type || planet.id;
  const st = planetStyle(planet);
  // rover.js's live hazard positions (lavaX is the flow's left edge, 220
  // wide; stormX the storm's centre) so the picture matches the damage zone.
  const hz = (planet && planet.hazardState) || {};

  if (type === 'lava' || planet.id === 'pyra') {
    // Lava flow: a glowing band hugging the terrain, sweeping slowly.
    const baseX = hz.lavaX != null ? hz.lavaX + 110 : (hazard.x != null ? hazard.x : 900 + Math.sin(now / 6000) * 500);
    const half = hz.lavaX != null ? 110 : (hazard.half != null ? hazard.half : 260);
    ctx.save();
    ctx.beginPath();
    const step = 10;
    const x0 = Math.max(cam.x - view.w / 2, baseX - half);
    const x1 = Math.min(cam.x + view.w / 2, baseX + half);
    if (x1 > x0) {
      ctx.moveTo(toX(x0), toY(terrainY(state, planet, x0)));
      for (let wx = x0; wx <= x1; wx += step) {
        ctx.lineTo(toX(wx), toY(terrainY(state, planet, wx)));
      }
      for (let wx = x1; wx >= x0; wx -= step) {
        ctx.lineTo(toX(wx), toY(terrainY(state, planet, wx)) + 16 + Math.sin(wx / 40 + now / 300) * 4);
      }
      ctx.closePath();
      const lg = ctx.createLinearGradient(0, 0, 0, 40);
      lg.addColorStop(0, 'rgba(255, 210, 90, 0.95)');
      lg.addColorStop(0.5, 'rgba(255, 106, 42, 0.9)');
      lg.addColorStop(1, 'rgba(160, 20, 0, 0.85)');
      ctx.fillStyle = lg;
      ctx.shadowColor = '#ff6a2a';
      ctx.shadowBlur = 18;
      ctx.fill();
    }
    ctx.restore();
    // Rising embers.
    ctx.save();
    ctx.fillStyle = 'rgba(255, 170, 60, 0.8)';
    for (let i = 0; i < 10; i++) {
      const ex = baseX - half + ((i * 97 + now / 30) % (half * 2));
      const ey = terrainY(state, planet, ex) - ((now / 25 + i * 53) % 70);
      ctx.globalAlpha = 0.3 + 0.5 * Math.abs(Math.sin(now / 300 + i));
      ctx.beginPath();
      ctx.arc(toX(ex), toY(ey), 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (type === 'storm' || planet.id === 'pelagia') {
    // Moving storm circle: swirling arcs that drift across the terrain.
    const range = hazard.range != null ? hazard.range : 600;
    const cx0 = hazard.x != null ? hazard.x : 1100;
    const scx = hz.stormX != null ? hz.stormX : cx0 + Math.sin(now / 5000) * range;
    const scy = terrainY(state, planet, scx) - 90;
    const sr = hz.stormX != null ? 190 : (hazard.r != null ? hazard.r : 110);
    ctx.save();
    ctx.translate(toX(scx), toY(scy));
    ctx.strokeStyle = 'rgba(180, 230, 255, 0.55)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      const rr = sr * (0.4 + i * 0.3);
      const rot = now / 700 + i * 2.1;
      ctx.beginPath();
      ctx.arc(0, 0, rr, rot, rot + Math.PI * 1.3);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(53, 200, 232, 0.10)';
    ctx.beginPath();
    ctx.arc(0, 0, sr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (type === 'spores' || planet.id === 'sylvane') {
    // Spore fog: translucent drifting blobs + a soft green veil.
    ctx.save();
    ctx.fillStyle = 'rgba(125, 255, 94, 0.05)';
    ctx.fillRect(0, 0, view.w, view.h);
    for (let i = 0; i < 7; i++) {
      const fx = mod(i * 211 + now / 28, view.w + 240) - 120;
      const fy = view.h * (0.25 + ((i * 37) % 50) / 100);
      const fr = 60 + ((i * 53) % 70);
      const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr);
      g.addColorStop(0, 'rgba(150, 255, 120, 0.16)');
      g.addColorStop(1, 'rgba(150, 255, 120, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(fx, fy, fr, 0, Math.PI * 2);
      ctx.fill();
    }
    // Floating spores.
    ctx.fillStyle = 'rgba(190, 255, 150, 0.75)';
    for (let i = 0; i < 18; i++) {
      const px = mod(i * 173 + now / 12, view.w);
      const py = mod(i * 97 + now / 22, view.h);
      ctx.globalAlpha = 0.35 + 0.4 * Math.abs(Math.sin(now / 500 + i));
      ctx.beginPath();
      ctx.arc(px, py, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawSurface(ctx, state, view, now) {
  const planet = currentPlanet(state);
  const rover = state.rover || { x: 600, y: 0, vx: 0, angle: 0, sampling: null };
  const st = planetStyle(planet);

  // Sky gradient in the planet's palette.
  const sky = ctx.createLinearGradient(0, 0, 0, view.h);
  if (planet && planet.id === 'pyra') {
    sky.addColorStop(0, '#1c0703');
    sky.addColorStop(0.6, '#3d130a');
    sky.addColorStop(1, '#571f0c');
  } else if (planet && planet.id === 'pelagia') {
    sky.addColorStop(0, '#03121c');
    sky.addColorStop(0.6, '#0a2f42');
    sky.addColorStop(1, '#0e4a5e');
  } else {
    sky.addColorStop(0, '#04140a');
    sky.addColorStop(0.6, '#0a2e14');
    sky.addColorStop(1, '#0f4423');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, view.w, view.h);

  // Faint stars in the sky.
  const stars = state.stars || (state.stars = createStars(state.seed || 1));
  ctx.save();
  for (const layer of stars.layers.slice(0, 2)) {
    for (const s of layer.stars) {
      const px = mod(s.x * view.w, view.w);
      const py = mod(s.y * view.h * 0.6, view.h * 0.6);
      ctx.globalAlpha = s.a * 0.5;
      ctx.fillStyle = s.tint;
      ctx.beginPath();
      ctx.arc(px, py, s.r * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  const cam = cameraFor(state, view);
  const toX = (wx) => wx - cam.x + view.w / 2;
  const toY = (wy) => wy - cam.y + view.h / 2;

  // Distant planet silhouette in the sky (another world on the horizon).
  const others = ((state.world && state.world.planets) || []).filter(
    (p) => planet && p.id !== planet.id,
  );
  if (others.length > 0) {
    const other = others[Math.floor(now / 30000) % others.length];
    const ost = planetStyle(other);
    const ox = view.w * 0.78;
    const oy = view.h * 0.2;
    const or = Math.min(view.w, view.h) * 0.16;
    const og = ctx.createRadialGradient(ox - or * 0.3, oy - or * 0.3, or * 0.1, ox, oy, or);
    og.addColorStop(0, ost.glow);
    og.addColorStop(0.6, ost.color);
    og.addColorStop(1, ost.dark);
    ctx.fillStyle = og;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(ox, oy, or, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Terrain: sample terrainHeight across the view and fill below it.
  const groundTop = view.h;
  ctx.beginPath();
  ctx.moveTo(0, groundTop);
  const step = 8;
  for (let sx = 0; sx <= view.w; sx += step) {
    const wx = cam.x - view.w / 2 + sx;
    const gy = terrainY(state, planet, wx);
    ctx.lineTo(sx, toY(gy));
  }
  ctx.lineTo(view.w, groundTop);
  ctx.closePath();
  const tg = ctx.createLinearGradient(0, view.h * 0.3, 0, view.h);
  tg.addColorStop(0, st.color);
  tg.addColorStop(0.45, st.dark);
  tg.addColorStop(1, '#05070d');
  ctx.fillStyle = tg;
  ctx.fill();
  // Terrain rim highlight.
  ctx.save();
  ctx.strokeStyle = st.glow + 'cc';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let sx = 0; sx <= view.w; sx += step) {
    const wx = cam.x - view.w / 2 + sx;
    const gy = terrainY(state, planet, wx);
    if (sx === 0) ctx.moveTo(sx, toY(gy));
    else ctx.lineTo(sx, toY(gy));
  }
  ctx.stroke();
  ctx.restore();

  // Hazard layer (drawn over terrain, under rover/sites).
  drawHazard(ctx, state, view, now, planet, cam, toX, toY);

  // Sampling sites on this planet.
  for (const s of (planet && planet.sites) || []) {
    const sx = s.sx != null ? s.sx : s.x;
    const sy = terrainY(state, planet, sx);
    drawSurfaceSite(ctx, toX(sx), toY(sy), s, rover.sampling, now);
  }

  // Rover.
  const roverY = terrainY(state, planet, rover.x);
  drawRover(ctx, toX(rover.x), toY(roverY) - 2, rover.angle || 0, rover.sampling, now);

  // Scan pulse on the surface + reveal shimmer on just-revealed sites.
  if (state.scan && state.scan.active) {
    drawScanPulse(ctx, toX(state.scan.x), toY(state.scan.y), state.scan, now);
  }

  // Planet name tag (top-left of the scene, readable in screenshots).
  ctx.save();
  ctx.fillStyle = 'rgba(230, 238, 255, 0.9)';
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    `SURFACE — ${(planet && planet.name ? planet.name.toUpperCase() : 'UNKNOWN')} · ${(planet && planet.sub) || ''}`,
    14,
    22,
  );
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Title / end screens
// ---------------------------------------------------------------------------

function drawTitle(ctx, state, view, now) {
  drawBackground(ctx, state, view, now, 0, 0, 1);
  const planets = (state.world && state.world.planets) || [];
  const fallback = [
    { id: 'pyra', name: 'Pyra', color: '#ff6a2a', glow: '#ff9a3d' },
    { id: 'pelagia', name: 'Pelagia', color: '#35c8e8', glow: '#7fe3ff' },
    { id: 'sylvane', name: 'Sylvane', color: '#7dff5e', glow: '#b8ff9a' },
  ];
  const list = planets.length >= 3 ? planets : fallback;
  const spots = [
    { fx: 0.16, fy: 0.72, r: 0.30 },
    { fx: 0.5, fy: 0.82, r: 0.22 },
    { fx: 0.84, fy: 0.70, r: 0.26 },
  ];
  list.slice(0, 3).forEach((p, i) => {
    const spot = spots[i];
    const r = Math.min(view.w, view.h) * spot.r;
    const cx = view.w * spot.fx;
    const cy = view.h * spot.fy + Math.sin(now / 2500 + i * 2) * 4;
    const st = planetStyle(p);
    const glow = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r * 1.8);
    glow.addColorStop(0, st.glow + '44');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.8, 0, Math.PI * 2);
    ctx.fill();
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r);
    g.addColorStop(0, st.glow);
    g.addColorStop(0.5, st.color);
    g.addColorStop(1, st.dark);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.fillStyle = 'rgba(230, 238, 255, 0.85)';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText((p.name || '').toUpperCase(), cx, cy + r + 18);
    ctx.restore();
  });
}

function drawEndOverlay(ctx, state, view, now) {
  drawBackground(ctx, state, view, now, 0, 0, 1);
  ctx.fillStyle =
    state.mode === 'complete' ? 'rgba(4, 16, 10, 0.62)' : 'rgba(20, 6, 4, 0.66)';
  ctx.fillRect(0, 0, view.w, view.h);
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

// render(ctx, state, view, now)
// - ctx: CanvasRenderingContext2D (already scaled for devicePixelRatio by
//   main.js via resize(); all coordinates here are CSS pixels).
// - state: the shared game state object.
// - view: { w, h } CSS-pixel canvas size.
// - now: performance.now() milliseconds.
export function render(ctx, state, view, now) {
  if (!ctx || !state || !view) return;
  const t = typeof now === 'number' ? now : 0;
  ctx.save();
  switch (state.mode) {
    case 'orbit':
      drawOrbit(ctx, state, view, t);
      break;
    case 'surface':
      drawSurface(ctx, state, view, t);
      break;
    case 'complete':
    case 'stranded':
      drawEndOverlay(ctx, state, view, t);
      break;
    case 'title':
    default:
      drawTitle(ctx, state, view, t);
      break;
  }
  ctx.restore();
}
