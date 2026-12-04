// Voidlight Expedition — main.js
// 游戏入口：状态机、主循环、键盘/鼠标输入、HUD 与覆盖层。
// 原创手写。依赖同约定的模块：world / ship / rover / render / audio / log / shots。
import { createWorld, mulberry32 } from './world.js';
import { createShip, updateShip, tryLand, dockStation } from './ship.js';
import { createRover, updateRover, updateHazards, scanPulse, returnToShip } from './rover.js';
import { createStars, render, resize } from './render.js';
import { createAudio } from './audio.js';
import { createLog, formatTime } from './log.js';
import { applyShot, SHOT_NAMES } from './shots.js';

const DEFAULT_SEED = 20261204;
const WIN_DATA = 1000; // 数据达到 1000 即可返航结算
const TIME_BONUS_CAP = 600; // 用时奖励按 600 秒封顶折算
const SAMPLE_CREDITS = { mineral: 20, bio: 25, relic: 60 }; // 样本回站兑换价
const DATA_CREDIT_RATE = 10; // 完成结算时，每 10 数据折 1 信用点

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const ctx = canvas.getContext('2d');

// ---------------------------------------------------------------------------
// 状态
// ---------------------------------------------------------------------------
function createState(seed) {
  const world = createWorld(seed);
  // 出生在灯塔站停靠圈外（站半径 46 + 停靠余量 30 = 76），避免开局第一帧
  // 就误触发停靠；玩家飞回站心时自动航线会停在圈内，正常停靠。
  const ship = createShip(world.station.x, world.station.y + 90);
  return {
    mode: 'title', // title | orbit | surface | complete | stranded
    seed,
    rng: mulberry32(seed),
    world,
    ship,
    rover: null,
    planet: null,
    resources: { fuel: 100, hull: 100, mineral: 0, bio: 0, relic: 0, data: 0, credits: 0 },
    log: createLog(),
    missionTime: 0,
    input: { keys: new Set(), mouse: { x: 0, y: 0, clicked: false } },
    camera: { x: ship.x, y: ship.y },
    scan: { active: false, t: 0, x: 0, y: 0, r: 0 },
    message: '点击开始远征',
    endReason: '',
    score: null,
    audio: createAudio(),
    muted: false,
    stars: createStars(seed),
    visited: new Set(), // 已首次登陆过的行星 id
    dockCount: 0,
    docked: false, // 上一帧是否处于停靠圈内（onDocked 边沿触发用）
    paused: false,
  };
}

const params = new URLSearchParams(location.search);
const seed = Number.parseInt(params.get('seed') || '', 10) || DEFAULT_SEED;
let state = createState(seed);

// ---------------------------------------------------------------------------
// HUD / 覆盖层 DOM
// ---------------------------------------------------------------------------
const els = {
  fuelBar: $('fuel-bar'),
  hullBar: $('hull-bar'),
  fuelNum: $('fuel-num'),
  hullNum: $('hull-num'),
  samplesMineral: $('samples-mineral'),
  samplesBio: $('samples-bio'),
  samplesRelic: $('samples-relic'),
  dataCount: $('data-count'),
  creditsCount: $('credits-count'),
  logList: $('log-list'),
  objective: $('objective'),
  titleScreen: $('title-screen'),
  endScreen: $('end-screen'),
  strandedScreen: $('stranded-screen'),
  pauseScreen: $('pause-screen'),
  endScore: $('end-score'),
  endStats: $('end-stats'),
  endTime: $('end-time'),
  endDiscoveries: $('end-discoveries'),
  strandedReason: $('stranded-reason'),
  strandedDiscoveries: $('stranded-discoveries'),
};

let lastOverlayKey = '';
let lastFilledKey = '';

function syncOverlays() {
  const key = state.paused ? 'pause' : state.mode;
  if (key === lastOverlayKey) return;
  lastOverlayKey = key;
  els.titleScreen.classList.toggle('hidden', key !== 'title');
  els.endScreen.classList.toggle('hidden', key !== 'complete');
  els.strandedScreen.classList.toggle('hidden', key !== 'stranded');
  els.pauseScreen.classList.toggle('hidden', key !== 'pause');
}

function fillDiscoveryList(ul, entries) {
  if (!ul) return;
  ul.textContent = '';
  const list = entries && entries.length ? entries : [{ text: '暂无发现', t: 0 }];
  for (const e of list) {
    const li = document.createElement('li');
    const t = typeof e.t === 'number' ? e.t : state.missionTime;
    li.textContent = `${formatTime(t)} — ${e.text || String(e)}`;
    ul.appendChild(li);
  }
}

function fillEndScreen() {
  const s = state.score;
  if (!s) return;
  els.endScore.textContent = `总分 ${s.total}`;
  els.endStats.textContent =
    `数据 ${s.data} · 样本 ${s.samples} · 信用点 ${s.credits} · 用时奖励 ${s.timeBonus} · 船体奖励 ${s.hullBonus}`;
  els.endTime.textContent = `任务用时 ${formatTime(state.missionTime)}`;
  fillDiscoveryList(els.endDiscoveries, state.log.entries);
}

function fillStrandedScreen() {
  els.strandedReason.textContent = state.endReason || '远征中断';
  fillDiscoveryList(els.strandedDiscoveries, state.log.entries);
}

// 截图预设（?shot=end / stranded）下分数与清单在首帧前就已就绪，
// 这里按需补填，避免 applyShot 后覆盖层内容还是空的。
function refreshEndScreens() {
  if (state.mode === 'complete' && state.score) {
    const key = `c${state.score.total}`;
    if (lastFilledKey !== key) { fillEndScreen(); lastFilledKey = key; }
  } else if (state.mode === 'stranded') {
    const key = `s${state.endReason}`;
    if (lastFilledKey !== key) { fillStrandedScreen(); lastFilledKey = key; }
  } else {
    lastFilledKey = '';
  }
}

function updateHUD() {
  const r = state.resources;
  const fuel = Math.max(0, Math.min(100, r.fuel));
  const hull = Math.max(0, Math.min(100, r.hull));
  els.fuelBar.style.width = `${fuel.toFixed(1)}%`;
  els.hullBar.style.width = `${hull.toFixed(1)}%`;
  els.fuelNum.textContent = String(Math.round(fuel));
  els.hullNum.textContent = String(Math.round(hull));
  els.samplesMineral.textContent = String(r.mineral);
  els.samplesBio.textContent = String(r.bio);
  els.samplesRelic.textContent = String(r.relic);
  els.dataCount.textContent = String(Math.floor(r.data));
  els.creditsCount.textContent = String(Math.floor(r.credits));
  els.objective.textContent = state.message;

  const latest = state.log.latest(4);
  els.logList.textContent = '';
  for (const e of latest) {
    const li = document.createElement('li');
    const t = typeof e.t === 'number' ? e.t : state.missionTime;
    li.textContent = `${formatTime(t)} — ${e.text || String(e)}`;
    els.logList.appendChild(li);
  }

  refreshEndScreens();
  syncOverlays();
}

// ---------------------------------------------------------------------------
// 胜负 / 计分
// ---------------------------------------------------------------------------
function countSampledSites() {
  let n = 0;
  for (const p of state.world.planets) {
    for (const site of p.sites || []) if (site.sampled) n += 1;
  }
  return n;
}

function allVisibleSamplesDone() {
  for (const p of state.world.planets) {
    for (const site of p.sites || []) {
      if (!site.hidden && !site.sampled) return false;
    }
  }
  return true;
}

function computeScore(s) {
  const data = Math.floor(s.resources.data);
  const samples = countSampledSites();
  const credits = Math.floor(s.resources.credits);
  const timeBonus = Math.max(0, Math.round(TIME_BONUS_CAP - s.missionTime));
  const hullBonus = Math.max(0, Math.round(s.resources.hull));
  return { data, samples, credits, timeBonus, hullBonus, total: data + credits + timeBonus + hullBonus };
}

function completeGame() {
  const s = state;
  if (s.mode === 'complete') return;
  // 完成结算：剩余数据按比例折算为信用点，再计分。
  const dataBonus = Math.floor(s.resources.data / DATA_CREDIT_RATE);
  if (dataBonus > 0) s.resources.credits += dataBonus;
  s.score = computeScore(s);
  s.mode = 'complete';
  s.endReason = '任务完成';
  s.audio.thrust(false);
  s.log.add('complete', `返回灯塔站，任务完成：数据 ${s.score.data}，总分 ${s.score.total}`, s.missionTime);
  s.audio.chord();
  fillEndScreen();
  syncOverlays();
}

function strand(reason) {
  const s = state;
  if (s.mode === 'stranded') return;
  s.mode = 'stranded';
  s.endReason = reason === 'fuel'
    ? '燃料耗尽，飞船在虚空中漂流'
    : '船体损毁，远征被迫终止';
  s.audio.thrust(false);
  s.audio.warn();
  fillStrandedScreen();
  syncOverlays();
}

// ---------------------------------------------------------------------------
// 流程事件
// ---------------------------------------------------------------------------
function startGame() {
  const audio = state.audio; // 复用同一个 AudioContext，避免反复创建
  const fresh = createState(state.seed);
  Object.assign(state, fresh);
  state.audio = audio;
  state.mode = 'orbit';
  state.message = '离开灯塔站，飞向最近的行星';
  state.log.add('depart', '离开灯塔站，虚光远征开始', 0);
  syncOverlays();
}

function nearestSite(planet) {
  const sites = planet.sites || [];
  return sites.find((x) => !x.hidden && !x.sampled) || sites[0] || null;
}

function tryLanding() {
  const s = state;
  if (s.mode !== 'orbit') return;
  const planet = tryLand(s.ship, s.world, s);
  if (!planet) {
    s.message = '这里没有可登陆的行星：靠近行星的登陆圈再按 E';
    return;
  }
  s.planet = planet;
  s.rover = createRover(planet, nearestSite(planet));
  s.mode = 'surface';
  s.camera.x = s.rover.x;
  s.camera.y = s.rover.y;
  if (!s.visited.has(planet.id)) {
    s.visited.add(planet.id);
    s.resources.data += 50;
    s.log.add(`land-${planet.id}`, `首次登陆 ${planet.name}，获得 50 数据`, s.missionTime);
    s.audio.chord();
  }
  s.message = `已登陆 ${planet.name}：驾驶漫游车采样，Space 扫描，按 E 返回飞船`;
}

function returnToOrbit() {
  const s = state;
  if (s.mode !== 'surface') return;
  // 采样点在附近时 E 留给采样：returnToShip 拒绝返回，这里就不切模式。
  if (!returnToShip(s)) return;
  s.mode = 'orbit';
  s.rover = null;
  s.planet = null;
  s.camera.x = s.ship.x;
  s.camera.y = s.ship.y;
  s.message = '已返回飞船，继续探索或回灯塔站交差';
}

function doScan() {
  const s = state;
  if (s.mode !== 'surface' || !s.rover || !s.planet) return;
  scanPulse(s, s.rover, s.planet);
}

function onDocked() {
  const s = state;
  const r = s.resources;
  s.dockCount += 1;
  const gained = r.mineral * SAMPLE_CREDITS.mineral
    + r.bio * SAMPLE_CREDITS.bio
    + r.relic * SAMPLE_CREDITS.relic;
  if (gained > 0) {
    r.credits += gained;
    s.log.add(`redeem-${s.dockCount}`, `样本已兑换，获得 ${gained} 信用点`, s.missionTime);
    r.mineral = 0;
    r.bio = 0;
    r.relic = 0;
  }
  s.audio.dock();
  if (allVisibleSamplesDone() || r.data >= WIN_DATA) {
    completeGame();
  } else {
    s.message = '灯塔站补给完成：燃料与船体已恢复，继续探索';
  }
}

function updateObjective() {
  const s = state;
  if (s.mode === 'orbit') {
    if (allVisibleSamplesDone() || s.resources.data >= WIN_DATA) {
      s.message = '目标达成！返回灯塔站停靠，完成任务';
    } else if (s.resources.fuel < 30) {
      s.message = '燃料不足：回灯塔站补给，或寻找燃料浮标';
    } else {
      s.message = '靠近行星按 E 登陆采样；点击星图设定自动航线';
    }
  } else if (s.mode === 'surface') {
    s.message = '靠近采样点采集样本；Space 扫描隐藏点；E 返回飞船';
  }
}

// ---------------------------------------------------------------------------
// 主循环
// ---------------------------------------------------------------------------
function update(dt) {
  const s = state;
  if (s.mode === 'orbit') {
    s.missionTime += dt;
    updateShip(s.ship, s.input, s.world, s, dt);
    s.audio.thrust(!!s.ship.thrusting);
    s.camera.x += (s.ship.x - s.camera.x) * Math.min(1, dt * 3);
    s.camera.y += (s.ship.y - s.camera.y) * Math.min(1, dt * 3);
    // 边沿触发：只在刚进入停靠圈的那一帧结算一次，避免 dockStation
    // 电平触发时每帧重复兑换/播音效。停靠只在不推力、不用自动航线时
    // 触发，否则飞船一进站就被按住速度、永远飞不出去。
    const dockedNow = (!s.ship.thrusting && !s.ship.target) ? !!dockStation(s.ship, s.world, s) : false;
    if (dockedNow && !s.docked) onDocked();
    s.docked = dockedNow;
    if (s.mode !== 'orbit') return; // onDocked 可能已结算 complete
    if (s.resources.fuel <= 0) return strand('fuel');
    if (s.resources.hull <= 0) return strand('hull');
    updateObjective();
  } else if (s.mode === 'surface') {
    s.missionTime += dt;
    s.audio.thrust(false);
    if (s.rover && s.planet) {
      updateRover(s.rover, s.input, s.planet, s, dt);
      updateHazards(s.planet, s, dt);
      s.camera.x += (s.rover.x - s.camera.x) * Math.min(1, dt * 4);
      s.camera.y += (s.rover.y - s.camera.y) * Math.min(1, dt * 4);
    }
    if (s.resources.fuel <= 0) return strand('fuel');
    if (s.resources.hull <= 0) return strand('hull');
    updateObjective();
  }
  // 扫描脉冲随时间扩散、衰减（scanPulse 只负责触发）。
  if (s.scan.active) {
    s.scan.t -= dt;
    s.scan.r += dt * 260;
    if (s.scan.t <= 0) s.scan.active = false;
  }
  s.input.mouse.clicked = false;
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  // ?shot= 预设是给截图用的静止画面：不推进它，否则采样进度环、熔岩流
  // 和扫描脉冲会在截图前漂走；正常游玩时 frozenShot 为 false。
  if (!state.paused && !frozenShot) update(dt);
  const view = resize(canvas);
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  render(ctx, state, { w: view.w, h: view.h }, now / 1000);
  updateHUD();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// 输入
// ---------------------------------------------------------------------------
function toggleMute() {
  state.muted = !state.muted;
  state.audio.setMuted(state.muted);
  state.message = state.muted ? '已静音（按 M 恢复声音）' : '声音已开启';
}

function togglePause() {
  if (state.mode !== 'orbit' && state.mode !== 'surface') return;
  state.paused = !state.paused;
  syncOverlays();
}

window.addEventListener('keydown', (e) => {
  state.audio.ensure();
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    e.preventDefault();
  }
  if (e.repeat) return;
  // 标题画面：任意键开始。
  if (state.mode === 'title') { startGame(); return; }
  const code = e.code;
  if (code === 'KeyM') { toggleMute(); return; }
  if (code === 'Escape' || code === 'KeyP') { togglePause(); return; }
  if (code === 'KeyR') {
    if (state.mode === 'complete' || state.mode === 'stranded') startGame();
    return;
  }
  if (state.paused) return;
  if (code === 'KeyE') {
    if (state.mode === 'orbit') tryLanding();
    else if (state.mode === 'surface') {
      // 按住 E 采样：先把按键记入 input.keys（updateRover 靠它判断按住），
      // 再看是否在采样点附近：在点附近时 E 用于采样，returnToOrbit 会拒绝；
      // 不在点附近时 E 返回飞船。
      state.input.keys.add(code);
      returnToOrbit();
    }
    return;
  }
  if (code === 'Space') { doScan(); return; }
  state.input.keys.add(code);
});

window.addEventListener('keyup', (e) => {
  state.input.keys.delete(e.code);
});

function canvasPos(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top, w: rect.width, h: rect.height };
}

window.addEventListener('mousedown', (e) => {
  state.audio.ensure();
  if (state.mode === 'title') { startGame(); return; }
  if (state.mode === 'complete' || state.mode === 'stranded') { startGame(); return; }
  if (state.mode === 'orbit' && !state.paused) {
    // 屏幕坐标 → 世界坐标：相机位于屏幕中心。input.mouse 存世界坐标，
    // updateShip 收到 clicked 后才设自动航线目标。
    const p = canvasPos(e);
    state.input.mouse.x = p.x + state.camera.x - p.w / 2;
    state.input.mouse.y = p.y + state.camera.y - p.h / 2;
    state.input.mouse.clicked = true;
    state.message = '已设定自动航线';
  }
});

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------
resize(canvas);
window.addEventListener('resize', () => resize(canvas));

// ?shot= 截图预设：首帧前直接进入指定画面，无需人工操作。
// frozenShot 为 true 时主循环不推进 update()，预设画面保持静止。
const shot = params.get('shot');
const frozenShot = !!(shot && SHOT_NAMES.includes(shot));
if (frozenShot) applyShot(state, shot);

// 测试与调试用句柄（不影响玩法）：自动化测试通过它读取当前状态。
window.__voidlight = state;

syncOverlays();
updateHUD();
requestAnimationFrame(frame);
