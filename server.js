const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer);

app.use(express.static(path.join(__dirname, 'public')));

const WORLD_WIDTH = 3000;
const WORLD_HEIGHT = 2000;
const TICK_RATE = 30;
const ROTATION_SPEED = 4;
const THRUST = 0.22;
const FRICTION = 0.98;
const MAX_SPEED = 8;
const BULLET_SPEED = 10;
const BULLET_LIFETIME = 70;
const BULLET_DAMAGE = 10;
const FIRE_COOLDOWN = 10;
const PLAYER_HEALTH = 100;
const RESPAWN_MS = 3000;
const HIT_RADIUS_SQ = 400; // 20px radius

const PLAYER_COLORS = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf39c12, 0x9b59b6, 0x1abc9c, 0xe67e22, 0x16a085];

let players = {};
let bullets = {};
let bulletSeq = 0;

function pickColor() {
  const used = new Set(Object.values(players).map(p => p.color));
  const free = PLAYER_COLORS.filter(c => !used.has(c));
  return free.length > 0 ? free[0] : PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)];
}

function randomSpawn() {
  return {
    x: 80 + Math.random() * (WORLD_WIDTH - 160),
    y: 80 + Math.random() * (WORLD_HEIGHT - 160),
    angle: Math.floor(Math.random() * 360),
  };
}

io.on('connection', (socket) => {
  console.log('connected:', socket.id);

  const spawn = randomSpawn();
  players[socket.id] = {
    id: socket.id,
    name: 'Pilot',
    x: spawn.x,
    y: spawn.y,
    vx: 0,
    vy: 0,
    angle: spawn.angle,
    health: PLAYER_HEALTH,
    score: 0,
    kills: 0,
    deaths: 0,
    color: pickColor(),
    dead: false,
    thrusting: false,
    input: { left: false, right: false, up: false, fire: false },
    fireCooldown: 0,
  };

  socket.emit('init', {
    id: socket.id,
    worldWidth: WORLD_WIDTH,
    worldHeight: WORLD_HEIGHT,
  });

  socket.on('setName', (rawName) => {
    if (!players[socket.id]) return;
    players[socket.id].name = String(rawName).trim().slice(0, 16) || 'Pilot';
  });

  socket.on('input', (input) => {
    const p = players[socket.id];
    if (!p || p.dead) return;
    p.input = {
      left:  !!input.left,
      right: !!input.right,
      up:    !!input.up,
      down:  !!input.down,
      fire:  !!input.fire,
    };
  });

  socket.on('disconnect', () => {
    console.log('disconnected:', socket.id);
    delete players[socket.id];
  });
});

function gameLoop() {
  // Update players
  for (const p of Object.values(players)) {
    if (p.dead) continue;

    const { input } = p;
    if (input.left) p.angle -= ROTATION_SPEED;
    if (input.right) p.angle += ROTATION_SPEED;

    p.thrusting = input.up;
    if (input.up || input.down) {
      const rad = (p.angle - 90) * (Math.PI / 180);
      const dir = input.up ? 1 : -1;
      p.vx += Math.cos(rad) * THRUST * dir;
      p.vy += Math.sin(rad) * THRUST * dir;
    }

    const speed = Math.hypot(p.vx, p.vy);
    if (speed > MAX_SPEED) {
      p.vx = (p.vx / speed) * MAX_SPEED;
      p.vy = (p.vy / speed) * MAX_SPEED;
    }

    p.vx *= FRICTION;
    p.vy *= FRICTION;
    p.x = ((p.x + p.vx) % WORLD_WIDTH + WORLD_WIDTH) % WORLD_WIDTH;
    p.y = ((p.y + p.vy) % WORLD_HEIGHT + WORLD_HEIGHT) % WORLD_HEIGHT;

    if (p.fireCooldown > 0) p.fireCooldown--;
    if (input.fire && p.fireCooldown === 0) {
      p.fireCooldown = FIRE_COOLDOWN;
      const rad = (p.angle - 90) * (Math.PI / 180);
      const id = bulletSeq++;
      bullets[id] = {
        id,
        x: p.x + Math.cos(rad) * 22,
        y: p.y + Math.sin(rad) * 22,
        vx: Math.cos(rad) * BULLET_SPEED + p.vx * 0.5,
        vy: Math.sin(rad) * BULLET_SPEED + p.vy * 0.5,
        ownerId: p.id,
        ownerColor: p.color,
        life: BULLET_LIFETIME,
      };
    }
  }

  // Update bullets + collision
  const toDelete = [];
  for (const b of Object.values(bullets)) {
    b.x = ((b.x + b.vx) % WORLD_WIDTH + WORLD_WIDTH) % WORLD_WIDTH;
    b.y = ((b.y + b.vy) % WORLD_HEIGHT + WORLD_HEIGHT) % WORLD_HEIGHT;
    b.life--;

    if (b.life <= 0) { toDelete.push(b.id); continue; }

    for (const p of Object.values(players)) {
      if (p.id === b.ownerId || p.dead) continue;
      const dx = b.x - p.x;
      const dy = b.y - p.y;
      if (dx * dx + dy * dy < HIT_RADIUS_SQ) {
        toDelete.push(b.id);
        p.health -= BULLET_DAMAGE;
        if (p.health <= 0) {
          p.health = 0;
          p.dead = true;
          p.deaths++;
          const killer = players[b.ownerId];
          if (killer) { killer.score += 100; killer.kills++; }
          io.emit('playerDied', {
            id: p.id,
            killerId: b.ownerId,
            killerName: killer ? killer.name : '???',
            victimName: p.name,
          });
          scheduleRespawn(p.id);
        }
        break;
      }
    }
  }
  for (const id of toDelete) delete bullets[id];

  // Broadcast state
  io.emit('gameState', {
    players: Object.values(players),
    bullets: Object.values(bullets),
  });
}

function scheduleRespawn(id) {
  setTimeout(() => {
    const p = players[id];
    if (!p) return;
    const spawn = randomSpawn();
    p.x = spawn.x;
    p.y = spawn.y;
    p.angle = spawn.angle;
    p.vx = 0;
    p.vy = 0;
    p.health = PLAYER_HEALTH;
    p.dead = false;
    p.thrusting = false;
    io.emit('playerRespawned', id);
  }, RESPAWN_MS);
}

setInterval(gameLoop, 1000 / TICK_RATE);

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`Space Arena running → http://localhost:${PORT}`);
});
