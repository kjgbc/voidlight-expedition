// ship.js — Voidlight Expedition 飞船：惯性物理、推力、自动航线、碰撞与停靠。
// 原创手写。dt 单位为秒。

import { WORLD_W, WORLD_H, dist, planetAt } from './world.js';

const SHIP_R = 14; // 碰撞半径
const THRUST_ACCEL = 240; // 推力加速度
const MAX_SPEED = 320; // 最高速
const DAMPING = 0.995; // 每帧速度保留率（按 60fps 折算）
const AUTO_SPEED = 240; // 自动航线巡航速度
const FUEL_THRUST = 2.5; // 全推力燃料消耗 / 秒
const FUEL_AUTO = 1.2; // 自动航线燃料消耗 / 秒
const BUOY_RADIUS = 30;
const BUOY_FUEL = 25;
const ASTEROID_DAMAGE = 12;
const INVULN_TIME = 1; // 撞击后短暂无敌（秒）

function keyDown(input, ...names) {
  if (!input || !input.keys) return false;
  for (const n of names) {
    if (input.keys.has(n)) return true;
  }
  return false;
}

export function createShip(x, y) {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    angle: -Math.PI / 2, // 初始朝上
    target: null, // 自动航线目标 {x, y}，手动推力时清空
    thrusting: false,
    invuln: 0,
  };
}

export function updateShip(ship, input, world, state, dt) {
  if (!ship || dt <= 0) return;
  const res = state.resources;

  if (ship.invuln > 0) ship.invuln -= dt;

  // 鼠标点击：设定自动航线目标（main.js 在点击后设置 input.mouse.clicked）。
  if (input && input.mouse && input.mouse.clicked) {
    ship.target = { x: input.mouse.x, y: input.mouse.y };
    input.mouse.clicked = false;
  }

  // 手动推力：WASD / 方向键。任意手动推力取消自动航线。
  let ax = 0;
  let ay = 0;
  if (keyDown(input, 'w', 'W', 'ArrowUp', 'KeyW')) ay -= 1;
  if (keyDown(input, 's', 'S', 'ArrowDown', 'KeyS')) ay += 1;
  if (keyDown(input, 'a', 'A', 'ArrowLeft', 'KeyA')) ax -= 1;
  if (keyDown(input, 'd', 'D', 'ArrowRight', 'KeyD')) ax += 1;

  ship.thrusting = false;
  if (ax !== 0 || ay !== 0) {
    ship.target = null;
    const len = Math.hypot(ax, ay);
    ax /= len;
    ay /= len;
    ship.vx += ax * THRUST_ACCEL * dt;
    ship.vy += ay * THRUST_ACCEL * dt;
    ship.angle = Math.atan2(ay, ax);
    ship.thrusting = true;
    res.fuel = Math.max(0, res.fuel - FUEL_THRUST * dt);
  } else if (ship.target) {
    // 自动航线：转向目标并飞过去。接近目标时按距离减速（比例控制），
    // 到目标 30 内停下并急刹，否则 240 巡航速度会冲过目标几百单位。
    const d = dist(ship.x, ship.y, ship.target.x, ship.target.y);
    if (d <= 30) {
      ship.target = null;
      ship.vx *= 0.5;
      ship.vy *= 0.5;
    } else {
      const tx = (ship.target.x - ship.x) / d;
      const ty = (ship.target.y - ship.y) / d;
      ship.angle = Math.atan2(ty, tx);
      const cruise = Math.min(AUTO_SPEED, Math.max(45, d * 0.9));
      const desiredVx = tx * cruise;
      const desiredVy = ty * cruise;
      const k = Math.min(1, 2.2 * dt);
      ship.vx += (desiredVx - ship.vx) * k;
      ship.vy += (desiredVy - ship.vy) * k;
      ship.thrusting = true;
      res.fuel = Math.max(0, res.fuel - FUEL_AUTO * dt);
    }
  }

  // 阻尼（按 60fps 折算到 dt）与最高速限制
  const damp = Math.pow(DAMPING, dt * 60);
  ship.vx *= damp;
  ship.vy *= damp;
  const speed = Math.hypot(ship.vx, ship.vy);
  if (speed > MAX_SPEED) {
    ship.vx = (ship.vx / speed) * MAX_SPEED;
    ship.vy = (ship.vy / speed) * MAX_SPEED;
  }

  ship.x += ship.vx * dt;
  ship.y += ship.vy * dt;

  // 飞出边界则反弹回
  if (ship.x < SHIP_R) {
    ship.x = SHIP_R;
    ship.vx = Math.abs(ship.vx);
  } else if (ship.x > WORLD_W - SHIP_R) {
    ship.x = WORLD_W - SHIP_R;
    ship.vx = -Math.abs(ship.vx);
  }
  if (ship.y < SHIP_R) {
    ship.y = SHIP_R;
    ship.vy = Math.abs(ship.vy);
  } else if (ship.y > WORLD_H - SHIP_R) {
    ship.y = WORLD_H - SHIP_R;
    ship.vy = -Math.abs(ship.vy);
  }

  // 撞小行星：扣船体 12 并弹开（无敌 1 秒内不重复扣）
  if (ship.invuln <= 0) {
    for (const rock of world.asteroids) {
      const d = dist(ship.x, ship.y, rock.x, rock.y);
      if (d < rock.r + SHIP_R) {
        res.hull = Math.max(0, res.hull - ASTEROID_DAMAGE);
        ship.invuln = INVULN_TIME;
        // 沿撞击法线弹开
        const nx = d > 0.001 ? (ship.x - rock.x) / d : 1;
        const ny = d > 0.001 ? (ship.y - rock.y) / d : 0;
        ship.x = rock.x + nx * (rock.r + SHIP_R + 2);
        ship.y = rock.y + ny * (rock.r + SHIP_R + 2);
        const bounce = 180;
        ship.vx = nx * bounce;
        ship.vy = ny * bounce;
        if (state.log) state.log.add('asteroid-hit', `撞上小行星，船体受损 -${ASTEROID_DAMAGE}`, state.missionTime);
        if (state.audio) state.audio.warn();
        if (state.message !== undefined) state.message = '撞上小行星！船体受损';
        break;
      }
    }
  }

  // 燃料浮标：靠近即 +25 燃料并标记 taken
  for (const buoy of world.buoys) {
    if (!buoy.taken && dist(ship.x, ship.y, buoy.x, buoy.y) < BUOY_RADIUS + SHIP_R) {
      buoy.taken = true;
      res.fuel = Math.min(100, res.fuel + BUOY_FUEL);
      if (state.log) state.log.add(`buoy-${buoy.x}-${buoy.y}`, `燃料浮标补给 +${BUOY_FUEL}`, state.missionTime);
    }
  }
}

// 在行星 orbitR 内且速度 < 60 时返回该行星，否则 null。
export function tryLand(ship, world, state) {
  const planet = planetAt(world, ship.x, ship.y);
  if (!planet) return null;
  const speed = Math.hypot(ship.vx, ship.vy);
  if (speed >= 60) {
    if (state && state.message !== undefined) state.message = '速度太快，减速到 60 以下才能降落';
    return null;
  }
  return planet;
}

// 在灯塔站 r+30 内且速度 < 50 时停靠：燃料回满、船体修满，返回 true；否则 false。
export function dockStation(ship, world, state) {
  const station = world.station;
  const speed = Math.hypot(ship.vx, ship.vy);
  if (dist(ship.x, ship.y, station.x, station.y) > station.r + 30) return false;
  if (speed >= 50) {
    if (state && state.message !== undefined) state.message = '速度太快，减速到 50 以下才能停靠';
    return false;
  }
  state.resources.fuel = 100;
  state.resources.hull = 100;
  ship.vx = 0;
  ship.vy = 0;
  ship.target = null;
  if (state.log) state.log.add('dock', '停靠灯塔站，燃料与船体已补满', state.missionTime);
  return true;
}
