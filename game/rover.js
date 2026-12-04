// rover.js — Voidlight Expedition 漫游车：地面驾驶、采样、扫描、行星灾害。
// 原创手写。dt 单位为秒；state.missionTime 为任务已用时间（秒）。

import { GROUND_W, terrainHeight } from './world.js';

const ROVER_ACCEL = 300; // 驾驶加速度
const ROVER_MAX_SPEED = 220; // 地面最高速
const SAMPLE_RANGE = 70; // 采样有效距离
const SAMPLE_TIME = 2.5; // 采样耗时（秒）
const SCAN_COOLDOWN = 3; // 扫描冷却（秒）
const SCAN_RANGE = 500; // 扫描揭示范围
const SAMPLE_DATA = 40; // 每次采样获得的数据
const FIRST_DISCOVERY_DATA = 50; // 首次发现奖励数据
const SCAN_REVEAL_DATA = 25; // 扫描揭示隐藏点获得的数据

const LAVA_PERIOD = 14; // Pyra 熔岩流扫过周期（秒）
const LAVA_WIDTH = 220; // 熔岩流宽度
const LAVA_DPS = 6; // 熔岩流内每秒扣船体
const STORM_RADIUS = 190; // Pelagia 风暴圈半径
const STORM_DPS = 4; // 风暴内每秒扣船体
const SPORE_DPS = 2; // Sylvane 孢子雾内每秒扣船体

function keyDown(input, ...names) {
  if (!input || !input.keys) return false;
  for (const n of names) {
    if (input.keys.has(n)) return true;
  }
  return false;
}

function clamp(v, min, max) {
  return Math.min(Math.max(v, min), max);
}

export function createRover(planet, site) {
  const x = site ? site.sx : GROUND_W / 2;
  return {
    planetId: planet.id,
    x,
    y: terrainHeight(planet, x),
    vx: 0,
    angle: 0,
    sampling: null, // { siteId, progress }，progress 0→1
    scanCd: 0,
  };
}

export function updateRover(rover, input, planet, state, dt) {
  if (!rover || dt <= 0) return;
  const res = state.resources;

  if (rover.scanCd > 0) rover.scanCd -= dt;

  // A/D 或左右键驾驶
  let dir = 0;
  if (keyDown(input, 'a', 'A', 'ArrowLeft', 'KeyA')) dir -= 1;
  if (keyDown(input, 'd', 'D', 'ArrowRight', 'KeyD')) dir += 1;
  rover.vx += dir * ROVER_ACCEL * dt;

  // 地面摩擦：有输入时仅轻微阻尼（保证能加速到最高速），无输入时迅速减速
  const friction = dir === 0 ? Math.pow(0.12, dt) : Math.pow(0.995, dt * 60);
  rover.vx *= friction;
  rover.vx = clamp(rover.vx, -ROVER_MAX_SPEED, ROVER_MAX_SPEED);

  rover.x = clamp(rover.x + rover.vx * dt, 0, GROUND_W);
  if ((rover.x === 0 && rover.vx < 0) || (rover.x === GROUND_W && rover.vx > 0)) {
    rover.vx = 0;
  }

  // y 始终贴合地形；angle 贴合地形坡度
  rover.y = terrainHeight(planet, rover.x);
  const slope = terrainHeight(planet, Math.min(rover.x + 12, GROUND_W))
    - terrainHeight(planet, Math.max(rover.x - 12, 0));
  rover.angle = Math.atan2(slope, 24);

  // 靠近未采样点 70 内且按住 E 时采样，进度 0→1 约 2.5 秒
  const holdingE = keyDown(input, 'e', 'E', 'KeyE');
  let nearSite = null;
  for (const site of planet.sites) {
    if (!site.sampled && Math.abs(rover.x - site.sx) <= SAMPLE_RANGE) {
      nearSite = site;
      break;
    }
  }

  if (nearSite && holdingE) {
    if (!rover.sampling || rover.sampling.siteId !== nearSite.id) {
      rover.sampling = { siteId: nearSite.id, progress: 0 };
    }
    rover.sampling.progress += dt / SAMPLE_TIME;
    if (rover.sampling.progress >= 1) {
      rover.sampling = null;
      nearSite.sampled = true;
      res[nearSite.kind] = (res[nearSite.kind] || 0) + 1;
      res.data += SAMPLE_DATA;
      if (!nearSite.discovered) {
        nearSite.discovered = true;
        res.data += FIRST_DISCOVERY_DATA;
        if (state.log) state.log.add(`sample-${nearSite.id}`, `首次发现：${nearSite.name}，样本已采集 +${FIRST_DISCOVERY_DATA} 数据`, state.missionTime);
      } else {
        if (state.log) state.log.add(`sample-${nearSite.id}`, `${nearSite.name} 样本已采集`, state.missionTime);
      }
      if (state.audio) state.audio.blip();
    }
  } else {
    // 松开 E 或离开采样点，采样中断（进度清零）
    rover.sampling = null;
  }
}

// 行星专属灾害：按 state.missionTime 演化；漫游车在灾害区内持续扣船体。
export function updateHazards(planet, state, dt) {
  if (!planet || !state || dt <= 0) return;
  const rover = state.rover;
  if (!rover || state.mode !== 'surface') return;
  const res = state.resources;
  const t = state.missionTime || 0;

  if (!planet.hazardState) {
    planet.hazardState = { lavaX: 0, stormX: GROUND_W / 2, stormDir: 1, fogX: 700 };
  }
  const hz = planet.hazardState;

  if (planet.hazard === 'lava') {
    // Pyra 熔岩流：每 14 秒扫过整片地面一次，宽度 220
    const phase = (t % LAVA_PERIOD) / LAVA_PERIOD;
    hz.lavaX = phase * (GROUND_W + LAVA_WIDTH) - LAVA_WIDTH;
    if (rover.x >= hz.lavaX && rover.x <= hz.lavaX + LAVA_WIDTH) {
      res.hull = Math.max(0, res.hull - LAVA_DPS * dt);
      if (!hz.warnedLava) {
        hz.warnedLava = true;
        if (state.log) state.log.add('warn-lava', '警告：熔岩流漫过地面！', state.missionTime);
        if (state.audio) state.audio.warn();
      }
    } else {
      hz.warnedLava = false;
    }
  } else if (planet.hazard === 'storm') {
    // Pelagia 风暴圈：缓慢来回移动，卷入则失控漂移 + 扣船体
    hz.stormX += hz.stormDir * 55 * dt;
    if (hz.stormX > GROUND_W - STORM_RADIUS) hz.stormDir = -1;
    if (hz.stormX < STORM_RADIUS) hz.stormDir = 1;
    if (Math.abs(rover.x - hz.stormX) <= STORM_RADIUS) {
      const drift = rover.x < hz.stormX ? -1 : 1;
      rover.vx += drift * 260 * dt; // 失控漂移
      res.hull = Math.max(0, res.hull - STORM_DPS * dt);
      if (!hz.warnedStorm) {
        hz.warnedStorm = true;
        if (state.log) state.log.add('warn-storm', '警告：被卷入风暴圈！', state.missionTime);
        if (state.audio) state.audio.warn();
      }
    } else {
      hz.warnedStorm = false;
    }
  } else if (planet.hazard === 'spores') {
    // Sylvane 孢子雾：雾区缓慢漂移，区内缓慢扣船体（render 层表现能见度）
    hz.fogX = 700 + Math.sin(t * 0.05) * 500;
    const fogHalf = 420;
    if (Math.abs(rover.x - hz.fogX) <= fogHalf) {
      res.hull = Math.max(0, res.hull - SPORE_DPS * dt);
      if (!hz.warnedSpores) {
        hz.warnedSpores = true;
        if (state.log) state.log.add('warn-spores', '孢子雾弥漫，能见度降低', state.missionTime);
      }
    } else {
      hz.warnedSpores = false;
    }
  }
}

// Space 触发扫描脉冲：冷却 3 秒；揭示 500 范围内隐藏点。
// 成功返回 true（并设置 state.scan 脉冲动画数据），冷却中返回 false。
export function scanPulse(state, rover, planet) {
  if (!rover || !planet) return false;
  if (rover.scanCd > 0) return false;
  rover.scanCd = SCAN_COOLDOWN;

  // 脉冲持续 1.4 秒：main.js 每帧推进 t、扩大 r，到时熄灭。
  state.scan = {
    active: true,
    t: 1.4,
    x: rover.x,
    y: rover.y,
    r: 0,
  };

  let found = 0;
  for (const site of planet.sites) {
    if (site.hidden && !site.revealed && Math.abs(rover.x - site.sx) <= SCAN_RANGE) {
      site.revealed = true;
      site.discovered = true; // 扫描发现即算首次发现，采样时不再重复给 +50
      state.resources.data += SCAN_REVEAL_DATA;
      if (state.log) state.log.add(`reveal-${site.id}`, `扫描发现隐藏点：${site.name} +${SCAN_REVEAL_DATA} 数据`, state.missionTime);
      found++;
    }
  }
  if (found > 0) {
    if (state.audio) state.audio.chord();
  } else if (state.log) {
    state.log.add('scan-empty', '扫描脉冲：附近没有隐藏点', state.missionTime);
  }
  return true;
}

// E 在无采样点附近时返回飞船：mode 回 orbit，rover 清空。成功返回 true。
export function returnToShip(state) {
  const rover = state.rover;
  const planet = state.planet;
  if (!rover || !planet) return false;
  for (const site of planet.sites) {
    if (!site.sampled && Math.abs(rover.x - site.sx) <= SAMPLE_RANGE) {
      return false; // 附近有未采样点，E 优先用于采样
    }
  }
  state.mode = 'orbit';
  state.rover = null;
  if (state.log) state.log.add(`leave-${planet.id}-${Math.floor(state.missionTime || 0)}`, `返回飞船，离开 ${planet.name} 地面`, state.missionTime);
  return true;
}
