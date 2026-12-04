// world.js — Voidlight Expedition 星系数据：纯数据 + 判定函数，无网络、无外部资源。
// 原创手写，与 DESIGN.md / BUILD-PLAN.md 一致。

export const WORLD_W = 3600;
export const WORLD_H = 2400;

// 地面横向卷轴宽度（漫游车模式下的地面坐标范围）
export const GROUND_W = 2400;

// 确定性种子随机（mulberry32），同一 seed 永远生成同一星系。
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function dist(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy);
}

function makeSite(id, name, planet, sx, kind, hidden) {
  // x/y 为轨道视角下的行星附近坐标（渲染用）；sx 为地面模式横向坐标。
  const spread = 0.55;
  const ang = (sx / GROUND_W) * Math.PI * 2 * spread - Math.PI * spread;
  return {
    id,
    name,
    x: planet.x + Math.cos(ang) * planet.r * 0.8,
    y: planet.y + Math.sin(ang) * planet.r * 0.8,
    sx,
    kind, // 'mineral' | 'bio' | 'relic'
    hidden: !!hidden,
    revealed: !hidden,
    sampled: false,
    discovered: false,
  };
}

function makePlanet(id, name, x, y, r, orbitR, color, glow, hazard, phase, sites) {
  return {
    id,
    name,
    x,
    y,
    r,
    orbitR,
    color,
    glow,
    hazard, // 'lava' | 'storm' | 'spores'
    phase, // 地形正弦相位，每行星不同
    sites,
    hazardState: null, // 运行时灾害状态，由 rover.js 惰性初始化
  };
}

export function createWorld(seed) {
  const rng = mulberry32(seed);

  // ---- 行星（固定位置，保证截图与玩法可复现）----
  const pyra = makePlanet(
    'pyra', 'Pyra', 2500, 650, 150, 260,
    '#ff6a3d', '#ff9a5c', 'lava', 0.7, [],
  );
  pyra.sites = [
    makeSite('pyra-1', '熔岩裂谷', pyra, 320, 'mineral', false),
    makeSite('pyra-2', '黑曜石平原', pyra, 1150, 'mineral', false),
    makeSite('pyra-3', '余烬火山口', pyra, 1980, 'mineral', false),
    makeSite('pyra-hidden', '冷却的王座', pyra, 1620, 'relic', true),
  ];

  const pelagia = makePlanet(
    'pelagia', 'Pelagia', 900, 1750, 140, 250,
    '#3fc9e8', '#7fe3f5', 'storm', 2.4, [],
  );
  pelagia.sites = [
    makeSite('pelagia-1', '潮汐浅滩', pelagia, 420, 'bio', false),
    makeSite('pelagia-2', '沉没环礁', pelagia, 1250, 'bio', false),
    makeSite('pelagia-3', '风暴之眼', pelagia, 2050, 'bio', false),
    makeSite('pelagia-hidden', '沉没信标', pelagia, 820, 'relic', true),
  ];

  const sylvane = makePlanet(
    'sylvane', 'Sylvane', 2900, 1750, 145, 255,
    '#7dff6a', '#b8ff9e', 'spores', 4.1, [],
  );
  sylvane.sites = [
    makeSite('sylvane-1', '孢子林', sylvane, 380, 'bio', false),
    makeSite('sylvane-2', '巨蕨谷', sylvane, 1180, 'bio', false),
    makeSite('sylvane-3', '发光苔原', sylvane, 2020, 'mineral', false),
    makeSite('sylvane-hidden', '古树之心', sylvane, 1560, 'relic', true),
  ];

  const planets = [pyra, pelagia, sylvane];

  // ---- 小行星带：26 颗，分布在灯塔站与行星之间的斜向带状区域 ----
  const asteroids = [];
  for (let i = 0; i < 26; i++) {
    const t = rng(); // 沿带方向 0..1
    const across = (rng() - 0.5) * 420; // 带宽
    const x = 1250 + t * 1150 + across * 0.55;
    const y = 950 + t * 650 + across;
    asteroids.push({
      x: Math.min(Math.max(x, 60), WORLD_W - 60),
      y: Math.min(Math.max(y, 60), WORLD_H - 60),
      r: 12 + rng() * 22,
      angle: rng() * Math.PI * 2,
      spin: (rng() - 0.5) * 0.6,
    });
  }

  // ---- 燃料浮标：4 个，散布在航线沿途 ----
  const buoys = [
    { x: 1250, y: 420, taken: false },
    { x: 1850, y: 1250, taken: false },
    { x: 1500, y: 2050, taken: false },
    { x: 2350, y: 1250, taken: false },
  ];

  return {
    seed,
    station: { x: 600, y: 600, r: 46, name: '灯塔站' },
    planets,
    asteroids,
    buoys,
    bounds: { minX: 0, minY: 0, maxX: WORLD_W, maxY: WORLD_H, w: WORLD_W, h: WORLD_H },
  };
}

// 确定性地形高度：正弦叠加，每行星 phase 不同，同一行星同一 x 永远同一高度。
// 返回地面模式下的 y 坐标（canvas 向下为正，数值越大越靠下）。
export function terrainHeight(planet, x) {
  const p = planet.phase || 0;
  const cx = Math.min(Math.max(x, 0), GROUND_W);
  const base = 430;
  const h =
    Math.sin(cx * 0.0042 + p) * 46 +
    Math.sin(cx * 0.0113 + p * 2.1) * 22 +
    Math.sin(cx * 0.027 + p * 3.7) * 9;
  return base + h;
}

// 离 (x, y) 最近的行星（无论距离）。
export function nearestPlanet(world, x, y) {
  let best = null;
  let bestD = Infinity;
  for (const planet of world.planets) {
    const d = dist(x, y, planet.x, planet.y);
    if (d < bestD) {
      bestD = d;
      best = planet;
    }
  }
  return best;
}

// (x, y) 落在某行星轨道圈（orbitR）内时返回该行星，否则 null。
export function planetAt(world, x, y) {
  for (const planet of world.planets) {
    if (dist(x, y, planet.x, planet.y) <= planet.orbitR) {
      return planet;
    }
  }
  return null;
}
