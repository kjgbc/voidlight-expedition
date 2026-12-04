// Voidlight Expedition — shots.js
// ?shot= 截图预设：start | play | survey | end（未知值当作 start）。
// 每个预设直接把 state 置为可稳定渲染的画面，无需人工操作、不等待输入。
// 原创手写；漫游车用 rover.js 的 createRover 创建，与真实玩法一致。
import { createRover } from './rover.js';

export const SHOT_NAMES = ['start', 'play', 'survey', 'end'];

function findPlanet(world, id) {
  return (world.planets || []).find((p) => p.id === id) || (world.planets || [])[0] || null;
}

function findSite(planet, id) {
  return (planet && planet.sites) ? planet.sites.find((s) => s.id === id) || null : null;
}

function setResources(state, patch) {
  Object.assign(state.resources, patch);
}

function logEntries(state, list) {
  for (const [key, text, t] of list) state.log.add(key, text, t);
}

export function applyShot(state, shot) {
  const name = SHOT_NAMES.includes(shot) ? shot : 'start';
  const world = state.world;
  const station = world.station;
  const planets = world.planets || [];

  if (name === 'start') {
    // 标题画面：相机居中在灯塔站与三行星之间，三行星剪影同框。
    state.mode = 'title';
    state.missionTime = 0;
    let cx = station.x;
    let cy = station.y;
    let n = 1;
    for (const p of planets) { cx += p.x; cy += p.y; n += 1; }
    state.camera.x = cx / n;
    state.camera.y = cy / n;
    state.ship.x = station.x;
    state.ship.y = station.y + 90;
    state.ship.vx = 0;
    state.ship.vy = 0;
    state.ship.target = null;
    state.message = '点击或按任意键开始远征';
    return;
  }

  if (name === 'play') {
    // 轨道飞行：飞船在 Pyra 附近，自动航线指向 Pyra。
    const pyra = findPlanet(world, 'pyra');
    state.mode = 'orbit';
    state.missionTime = 320;
    state.ship.x = 2250;
    state.ship.y = 800;
    state.ship.vx = 0;
    state.ship.vy = 0;
    if (pyra) {
      state.ship.angle = Math.atan2(pyra.y - 800, pyra.x - 2250);
      state.ship.target = { x: pyra.x, y: pyra.y };
    } else {
      state.ship.target = null;
    }
    state.camera.x = state.ship.x;
    state.camera.y = state.ship.y;
    setResources(state, { fuel: 78, hull: 92, mineral: 2, bio: 0, relic: 0, data: 340, credits: 0 });
    logEntries(state, [
      ['depart', '离开灯塔站，虚光远征开始', 0],
      ['approach-pyra', '接近 Pyra，进入轨道圈', 240],
      ['sample-pyra-obsidian', '采集样本：黑曜石平原矿物', 310],
    ]);
    state.message = '接近 Pyra：按 E 登陆，放出漫游车采样';
    return;
  }

  if (name === 'survey') {
    // 地面采样：漫游车在 pyra-1 熔岩裂谷旁，采样进度 62%，熔岩流在附近可见。
    const pyra = findPlanet(world, 'pyra');
    state.mode = 'surface';
    state.planet = pyra;
    state.missionTime = 400;
    const site = findSite(pyra, 'pyra-1');
    state.rover = createRover(pyra, site);
    // 采样进行中：进度环 62%。
    state.rover.sampling = { siteId: 'pyra-1', progress: 0.62 };
    state.camera.x = state.rover.x;
    state.camera.y = state.rover.y;
    setResources(state, { fuel: 64, hull: 85, mineral: 3, bio: 0, relic: 0, data: 520, credits: 0 });
    // 把一道熔岩流挪到漫游车附近，保证画面里出现灾害（rover.js 的灾害
    // 状态就是 render.js 画熔岩流的位置依据；截图模式下主循环冻结，
    // 这个位置不会被下一帧的 updateHazards 覆盖）。
    if (pyra) {
      pyra.hazardState = { lavaX: state.rover.x - 60, stormX: 1200, stormDir: 1, fogX: 700 };
    }
    logEntries(state, [
      ['depart', '离开灯塔站，虚光远征开始', 0],
      ['land-pyra', '首次登陆 Pyra，获得 50 数据', 96],
      ['approach-pyra-1', '接近采样点：熔岩裂谷', 380],
      ['hazard-lava', '扫描到熔岩流活动，谨慎通过', 395],
    ]);
    state.message = '正在采集：熔岩裂谷样本 62%';
    return;
  }

  // name === 'end'
  // 任务完成：9 个可见采样点全部已采，3 个隐藏点已揭示并采样。
  state.mode = 'complete';
  state.endReason = '任务完成';
  state.missionTime = 462;
  for (const p of planets) {
    for (const site of p.sites || []) {
      site.sampled = true;
      if (site.hidden) site.revealed = true;
    }
    state.visited.add(p.id);
  }
  state.ship.x = station.x;
  state.ship.y = station.y + 90;
  state.ship.vx = 0;
  state.ship.vy = 0;
  state.ship.target = null;
  state.camera.x = station.x;
  state.camera.y = station.y;
  state.rover = null;
  state.planet = null;
  setResources(state, { fuel: 41, hull: 85, mineral: 5, bio: 4, relic: 3, data: 1240, credits: 860 });
  const timeBonus = Math.max(0, 600 - 462);
  const hullBonus = 85;
  state.score = {
    data: 1240,
    samples: 12,
    credits: 860,
    timeBonus,
    hullBonus,
    total: 1240 + 860 + timeBonus + hullBonus,
  };
  logEntries(state, [
    ['depart', '离开灯塔站，虚光远征开始', 0],
    ['land-pyra', '首次登陆 Pyra，获得 50 数据', 96],
    ['hidden-pyra', '扫描发现隐藏点：冷却的王座，获得遗物', 210],
    ['land-pelagia', '首次登陆 Pelagia，获得 50 数据', 260],
    ['land-sylvane', '首次登陆 Sylvane，获得 50 数据', 350],
    ['hidden-sylvane', '扫描发现隐藏点：古树之心，获得遗物', 405],
    ['complete', '返回灯塔站，任务完成：数据 1240，总分 2323', 462],
  ]);
  state.message = '任务完成';
}
