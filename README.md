# Space Arena

A real-time multiplayer spaceship shooter built with **Node.js**, **Socket.IO**, and **Phaser 3**.

---

## How to Run

**Prerequisites:** Node.js (v16+)

```bash
# Install dependencies
npm install

# Start the server (production)
npm start

# Start with auto-reload on file changes (development)
npm run dev
```

Then open your browser at **http://localhost:3000**.

Open multiple tabs or share the URL on a local network to play with others. Each tab is a separate player.

---

## Project Structure

```
space-arena/
├── server.js          # Node.js server — game logic, socket handling, game loop
└── public/
    ├── index.html     # HTML shell + HUD markup
    └── game.js        # Browser client — Phaser scene, socket listeners, input
```

---

## How It Works

### Sockets (Socket.IO)

This project uses **WebSockets** via Socket.IO to keep all clients in sync in real time.

A WebSocket is a persistent, two-way connection between the browser and the server — unlike a normal HTTP request, it stays open so either side can send data at any moment without the other having to ask first.

Socket.IO wraps WebSockets with extras like automatic reconnection and a simple event-based API.

**Events emitted by the server → client:**

| Event | Payload | Purpose |
|---|---|---|
| `init` | `{ id, worldWidth, worldHeight }` | Sent once on connect; gives the client its own socket ID and world dimensions |
| `gameState` | `{ players[], bullets[] }` | Full world snapshot broadcast every tick (30×/sec) |
| `playerDied` | `{ id, killerId, killerName, victimName }` | Triggers kill feed and dead overlay |
| `playerRespawned` | `id` | Hides dead overlay for the respawning player |

**Events emitted by the client → server:**

| Event | Payload | Purpose |
|---|---|---|
| `setName` | `string` | Player sets their callsign before launching |
| `input` | `{ left, right, up, fire }` | Sent every Phaser frame; server uses this to move the ship |

### The Event Emitter / Observer Pattern

Socket.IO's API is an implementation of the **Observer pattern** (also called pub/sub or event emitter).

The core idea:
- A **subject** (emitter) maintains a list of **observers** (listeners)
- When something happens, the subject emits a named event
- Any code that called `.on('eventName', handler)` gets notified automatically
- The emitter doesn't know or care who's listening — it just broadcasts

In this project:

**Server side (`server.js`)**
```js
// io is the emitter — all connected clients are observers
io.emit('gameState', { players, bullets });     // broadcast to everyone

// socket is a single-client emitter
socket.emit('init', { id: socket.id, ... });    // send only to this client
socket.on('input', (input) => { ... });         // listen for events from this client
```

**Client side (`game.js`)**
```js
// socket listens for server events
socket.on('gameState', (state) => { ... });     // observer: react to world updates
socket.on('playerDied', (data) => { ... });     // observer: show kill feed

// socket also emits back to the server
socket.emit('input', { left, right, up, fire });
```

This decouples the emitter from the receiver — the server's game loop doesn't call rendering functions directly; it just emits `gameState` and any listener (the Phaser scene, a future spectator view, a logging tool) can independently react.

### Game Loop

The server runs a `setInterval` at **30 ticks per second** (`TICK_RATE = 30`). Each tick:

1. **Process player inputs** — rotate, thrust, apply friction, clamp speed, wrap world edges
2. **Fire bullets** — spawn a bullet object if the fire input is held and cooldown allows
3. **Move bullets** — advance position, wrap world edges, count down lifetime
4. **Collision detection** — check each bullet against each player (squared distance vs `HIT_RADIUS_SQ`); apply damage and trigger death/respawn logic
5. **Broadcast** — emit `gameState` to all connected sockets

The client's Phaser `update()` loop runs at the browser's frame rate (typically 60fps). It:
- Reads keyboard input and emits it to the server
- Drains the `pendingEvents` queue (events buffered from socket listeners)
- Re-renders all ships and bullets based on the latest `gameState`

Because the server is the single source of truth, there's no client-side physics prediction — every position you see came from the server's last broadcast.

---

## Controls

| Key | Action |
|---|---|
| `W` / `↑` | Thrust |
| `A` / `←` | Rotate left |
| `D` / `→` | Rotate right |
| `Space` | Fire |
