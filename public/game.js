// ─── Shared state ────────────────────────────────────────────────────────────

const gameState = {
  myId: null,
  worldWidth: 1200,
  worldHeight: 800,
  players: {},   // id → player object (updated each tick from server)
  bullets: [],   // array of bullet objects
};

const pendingEvents = []; // { type, ...payload } queued from socket, consumed in update()

// ─── Socket ───────────────────────────────────────────────────────────────────

const socket = io();

socket.on('init', (data) => {
  gameState.myId = data.id;
  gameState.worldWidth = data.worldWidth;
  gameState.worldHeight = data.worldHeight;
});

socket.on('gameState', (state) => {
  const incoming = {};
  for (const p of state.players) {
    incoming[p.id] = p;
    if (!gameState.players[p.id]) {
      pendingEvents.push({ type: 'playerJoined', id: p.id });
    }
  }
  for (const id of Object.keys(gameState.players)) {
    if (!incoming[id]) pendingEvents.push({ type: 'playerLeft', id });
  }
  gameState.players = incoming;
  gameState.bullets = state.bullets;
});

socket.on('playerDied', (data) => {
  pendingEvents.push({ type: 'playerDied', ...data });
});

socket.on('playerRespawned', (id) => {
  pendingEvents.push({ type: 'playerRespawned', id });
});

// ─── HUD helpers ─────────────────────────────────────────────────────────────

const killFeedEntries = [];

function updateHUD(me) {
  if (!me) return;
  const pct = Math.max(0, me.health) / 100;
  const fill = document.getElementById('hp-bar-fill');
  fill.style.width = (pct * 100) + '%';
  fill.style.background = pct > 0.5 ? '#2ecc71' : pct > 0.25 ? '#f39c12' : '#e74c3c';
  document.getElementById('stats').textContent =
    `Score: ${me.score}  |  K: ${me.kills} / D: ${me.deaths}`;
}

function updateScoreboard() {
  const sorted = Object.values(gameState.players).sort((a, b) => b.score - a.score);
  const list = document.getElementById('score-list');
  list.innerHTML = sorted.map(p => {
    const hex = '#' + p.color.toString(16).padStart(6, '0');
    const marker = p.id === gameState.myId ? ' ◀' : '';
    return `<div class="score-row" style="color:${hex}">${p.name}: ${p.score}${marker}</div>`;
  }).join('');
}

function addKillFeed(killerName, victimName) {
  const feed = document.getElementById('killfeed');
  const el = document.createElement('div');
  el.className = 'kill-entry';
  el.textContent = `${killerName}  ✕  ${victimName}`;
  feed.appendChild(el);
  killFeedEntries.push(el);
  if (killFeedEntries.length > 5) {
    const old = killFeedEntries.shift();
    old.remove();
  }
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 0.5s'; }, 3500);
  setTimeout(() => { el.remove(); killFeedEntries.splice(killFeedEntries.indexOf(el), 1); }, 4000);
}

function showDeadOverlay(show) {
  document.getElementById('dead-overlay').style.display = show ? 'flex' : 'none';
}

// ─── Phaser Scene ─────────────────────────────────────────────────────────────

class GameScene extends Phaser.Scene {
  constructor() {
    super({ key: 'GameScene' });
    this.shipObjects = {};  // id → { gfx, nameText, hpBg, hpFg }
    this.bulletGfx = {};    // id → Graphics
    this.bgGfx = null;
    this.keys = null;
    this.started = false;
  }

  create() {
    // Stars and nebula are drawn lazily once we know the real world size
    // (received via the 'init' socket event after create() runs).
    this.bgGfx  = this.add.graphics().setDepth(0);
    this.nebula = this.add.graphics().setDepth(0).setAlpha(0.06);
    this.bgReady = false;

    // Input — addKeys() registers individual key captures internally,
    // so disableGlobalCapture() must be called AFTER addKeys() or the
    // keys get re-added to Phaser's capture list and preventDefault
    // fires again, swallowing W/A/D/Space in the name input.
    this.keys = this.input.keyboard.addKeys({
      up:    Phaser.Input.Keyboard.KeyCodes.W,
      down:  Phaser.Input.Keyboard.KeyCodes.S,
      left:  Phaser.Input.Keyboard.KeyCodes.A,
      right: Phaser.Input.Keyboard.KeyCodes.D,
      upArr: Phaser.Input.Keyboard.KeyCodes.UP,
      dnArr: Phaser.Input.Keyboard.KeyCodes.DOWN,
      ltArr: Phaser.Input.Keyboard.KeyCodes.LEFT,
      rtArr: Phaser.Input.Keyboard.KeyCodes.RIGHT,
      fire:  Phaser.Input.Keyboard.KeyCodes.SPACE,
    });
    this.input.keyboard.disableGlobalCapture();

    // Launch button wires up the name overlay and marks us ready
    const nameInput = document.getElementById('name-input');
    document.getElementById('launch-btn').addEventListener('click', () => this.launch());
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.launch();
    });
  }

  buildBackground() {
    const W = gameState.worldWidth;
    const H = gameState.worldHeight;

    // Camera bounds use the real world size received from the server.
    // The world wraps at edges so we don't clamp — pass false to disable clamping.
    this.cameras.main.setBounds(0, 0, W, H, false);

    this.bgGfx.clear();
    this.bgGfx.fillStyle(0xffffff, 1);
    const starCount = Math.floor((W * H) / 4400);
    for (let i = 0; i < starCount; i++) {
      const x = (i * 137.508) % W;
      const y = (i * 97.344 + 41) % H;
      this.bgGfx.fillCircle(x, y, i % 5 === 0 ? 1.5 : 0.8);
    }

    this.nebula.clear();
    this.nebula.fillStyle(0x3344cc); this.nebula.fillCircle(300,  200,  220);
    this.nebula.fillStyle(0x662244); this.nebula.fillCircle(900,  600,  180);
    this.nebula.fillStyle(0x224466); this.nebula.fillCircle(2200, 800,  300);
    this.nebula.fillStyle(0x443322); this.nebula.fillCircle(1500, 1600, 250);

    this.bgReady = true;
  }

  launch() {
    const nameInput = document.getElementById('name-input');
    const name = nameInput.value.trim() || 'Pilot';
    socket.emit('setName', name);
    document.getElementById('overlay').style.display = 'none';
    this.input.keyboard.enableGlobalCapture();
    this.started = true;
  }

  // ── Ship graphics helpers ──────────────────────────────────────────────────

  getOrCreateShip(id) {
    if (this.shipObjects[id]) return this.shipObjects[id];
    const gfx     = this.add.graphics().setDepth(2);
    const nameText = this.add.text(0, 0, '', {
      fontSize: '11px', color: '#ffffff',
      stroke: '#000000', strokeThickness: 2,
    }).setOrigin(0.5, 1).setDepth(3);
    const hpBg = this.add.graphics().setDepth(3);
    const hpFg = this.add.graphics().setDepth(3);
    this.shipObjects[id] = { gfx, nameText, hpBg, hpFg };
    return this.shipObjects[id];
  }

  destroyShip(id) {
    const obj = this.shipObjects[id];
    if (!obj) return;
    obj.gfx.destroy();
    obj.nameText.destroy();
    obj.hpBg.destroy();
    obj.hpFg.destroy();
    delete this.shipObjects[id];
  }

  renderShip(id, player) {
    const obj = this.getOrCreateShip(id);
    const { gfx, nameText, hpBg, hpFg } = obj;

    gfx.clear();

    if (player.dead) {
      nameText.setVisible(false);
      hpBg.clear();
      hpFg.clear();
      return;
    }

    const rad = (player.angle - 90) * (Math.PI / 180);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const { x, y, color } = player;

    // Engine flame when thrusting
    if (player.thrusting) {
      const flickerLen = 12 + Math.random() * 8;
      const flameX = x - cos * 13;
      const flameY = y - sin * 13;
      gfx.fillStyle(0xff8822, 0.9);
      gfx.fillTriangle(
        flameX - Math.cos(rad + Math.PI / 2) * 5, flameY - Math.sin(rad + Math.PI / 2) * 5,
        flameX + Math.cos(rad + Math.PI / 2) * 5, flameY + Math.sin(rad + Math.PI / 2) * 5,
        flameX - cos * flickerLen, flameY - sin * flickerLen
      );
      gfx.fillStyle(0xffee44, 0.6);
      gfx.fillCircle(flameX, flameY, 4);
    }

    // Ship body (triangle)
    const tip = { x: x + cos * 18,                      y: y + sin * 18 };
    const bl  = { x: x + Math.cos(rad + 2.45) * 13,     y: y + Math.sin(rad + 2.45) * 13 };
    const br  = { x: x + Math.cos(rad - 2.45) * 13,     y: y + Math.sin(rad - 2.45) * 13 };

    gfx.fillStyle(color, 1);
    gfx.fillTriangle(tip.x, tip.y, bl.x, bl.y, br.x, br.y);

    // White outline
    gfx.lineStyle(1, 0xffffff, 0.35);
    gfx.strokeTriangle(tip.x, tip.y, bl.x, bl.y, br.x, br.y);

    // Cockpit dot
    gfx.fillStyle(0xffffff, 0.6);
    gfx.fillCircle(x + cos * 6, y + sin * 6, 2.5);

    // Name
    nameText.setText(player.name || 'Pilot').setPosition(x, y - 26).setVisible(true);

    // Health bar
    const barW = 36;
    const barX = x - barW / 2;
    const barY = y - 30;
    hpBg.clear();
    hpBg.fillStyle(0x111111, 0.8);
    hpBg.fillRect(barX, barY, barW, 4);
    hpFg.clear();
    const ratio = Math.max(0, player.health) / 100;
    const barColor = ratio > 0.5 ? 0x2ecc71 : ratio > 0.25 ? 0xf39c12 : 0xe74c3c;
    hpFg.fillStyle(barColor, 1);
    hpFg.fillRect(barX, barY, barW * ratio, 4);
  }

  // ── Bullet graphics ────────────────────────────────────────────────────────

  renderBullets(bullets) {
    const liveIds = new Set(bullets.map(b => b.id));

    for (const bid of Object.keys(this.bulletGfx)) {
      if (!liveIds.has(Number(bid))) {
        this.bulletGfx[bid].destroy();
        delete this.bulletGfx[bid];
      }
    }

    for (const b of bullets) {
      let g = this.bulletGfx[b.id];
      if (!g) {
        g = this.add.graphics().setDepth(1);
        this.bulletGfx[b.id] = g;
      }
      g.clear();
      g.fillStyle(b.ownerColor || 0xffffff, 1);
      g.fillCircle(b.x, b.y, 3);
      // Small glow
      g.fillStyle(b.ownerColor || 0xffffff, 0.25);
      g.fillCircle(b.x, b.y, 6);
    }
  }

  // ── Main update loop ───────────────────────────────────────────────────────

  update() {
    // Build background once we have real world dimensions from the server.
    if (!this.bgReady && gameState.worldWidth !== 1200) this.buildBackground();

    if (!this.started || !gameState.myId) return;

    // Process pending socket events
    while (pendingEvents.length) {
      const ev = pendingEvents.shift();
      if (ev.type === 'playerLeft') {
        this.destroyShip(ev.id);
      } else if (ev.type === 'playerDied') {
        if (ev.id === gameState.myId) showDeadOverlay(true);
        addKillFeed(ev.killerName, ev.victimName);
      } else if (ev.type === 'playerRespawned') {
        if (ev.id === gameState.myId) showDeadOverlay(false);
      }
    }

    // Send input every frame
    const input = {
      left:  this.keys.left.isDown  || this.keys.ltArr.isDown,
      right: this.keys.right.isDown || this.keys.rtArr.isDown,
      up:    this.keys.up.isDown    || this.keys.upArr.isDown,
      down:  this.keys.down.isDown  || this.keys.dnArr.isDown,
      fire:  this.keys.fire.isDown,
    };
    socket.emit('input', input);

    // Render players
    const seenIds = new Set(Object.keys(gameState.players));
    for (const id of Object.keys(this.shipObjects)) {
      if (!seenIds.has(id)) this.destroyShip(id);
    }
    for (const [id, player] of Object.entries(gameState.players)) {
      this.renderShip(id, player);
    }

    // Render bullets
    this.renderBullets(gameState.bullets || []);

    // HUD + camera
    const me = gameState.players[gameState.myId];
    updateHUD(me);
    updateScoreboard();

    // Center camera on local player
    if (me && !me.dead) {
      this.cameras.main.centerOn(me.x, me.y);
    }
  }
}

// ─── Phaser config ────────────────────────────────────────────────────────────

const config = {
  type: Phaser.AUTO,
  width: 1200,
  height: 800,
  backgroundColor: '#04040f',
  scene: [GameScene],
  parent: document.body,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: 1200,
    height: 800,
  },
};

new Phaser.Game(config);
