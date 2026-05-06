const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const W = 960;
const H = 560;
const WIN_SCORE = 5;
const TICK = 1000 / 60;
const COLORS = { p1: "#25d0a4", p2: "#ff5d73" };
const clients = new Set();
const rooms = new Map();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const safePath = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.normalize(path.join(ROOT, safePath));

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    res.writeHead(200, { "content-type": mimeTypes[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
});

server.on("upgrade", (req, socket) => {
  if (req.headers.upgrade?.toLowerCase() !== "websocket") {
    socket.destroy();
    return;
  }

  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");

  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"),
  );

  const client = { socket, room: null, playerId: null, buffer: Buffer.alloc(0), alive: true };
  clients.add(client);
  socket.on("data", (chunk) => handleData(client, chunk));
  socket.on("close", () => removeClient(client));
  socket.on("error", () => removeClient(client));
});

function createRoom(code) {
  const room = {
    code,
    clients: new Set(),
    inputs: { p1: { x: 0, y: 0 }, p2: { x: 0, y: 0 } },
    state: makeInitialState(),
    lastTick: Date.now(),
    timer: null,
  };
  room.timer = setInterval(() => tickRoom(room), TICK);
  rooms.set(code, room);
  return room;
}

function makeInitialState() {
  return {
    running: false,
    winner: null,
    message: "2台目の端末を待っています",
    score: { p1: 0, p2: 0 },
    players: {
      p1: makePlayer("p1", 230, H / 2),
      p2: makePlayer("p2", W - 230, H / 2),
    },
    core: spawnCore(),
    particles: [],
  };
}

function makePlayer(id, x, y) {
  return { id, x, y, vx: 0, vy: 0, r: 24, color: COLORS[id], boost: 0 };
}

function resetRound(room) {
  room.state.players.p1 = makePlayer("p1", 230, H / 2);
  room.state.players.p2 = makePlayer("p2", W - 230, H / 2);
  room.state.core = spawnCore();
  room.state.particles = [];
  room.inputs.p1 = { x: 0, y: 0 };
  room.inputs.p2 = { x: 0, y: 0 };
}

function spawnCore() {
  return {
    x: 160 + Math.random() * (W - 320),
    y: 100 + Math.random() * (H - 200),
    r: 14,
    pulse: 0,
  };
}

function handleMessage(client, message) {
  if (message.type === "join") {
    joinRoom(client, cleanRoomCode(message.room));
    return;
  }

  if (!client.room || !client.playerId) return;

  if (message.type === "input") {
    client.room.inputs[client.playerId] = normalizeAxis(message);
    return;
  }

  if (message.type === "start") {
    startGame(client.room);
    return;
  }

  if (message.type === "reset") {
    resetGame(client.room);
  }
}

function joinRoom(client, code) {
  if (client.room) {
    client.room.clients.delete(client);
  }

  const room = rooms.get(code) || createRoom(code);
  client.room = room;
  client.playerId = choosePlayerId(room);
  room.clients.add(client);

  send(client, { type: "joined", room: code, playerId: client.playerId });
  updateWaitingMessage(room);
  broadcastState(room);
}

function choosePlayerId(room) {
  const used = new Set([...room.clients].map((client) => client.playerId));
  if (!used.has("p1")) return "p1";
  if (!used.has("p2")) return "p2";
  return "spectator";
}

function cleanRoomCode(code) {
  const cleaned = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  return cleaned || crypto.randomBytes(3).toString("hex").toUpperCase();
}

function normalizeAxis(message) {
  const x = Math.max(-1, Math.min(1, Number(message.x) || 0));
  const y = Math.max(-1, Math.min(1, Number(message.y) || 0));
  const len = Math.hypot(x, y);
  if (len <= 1) return { x, y };
  return { x: x / len, y: y / len };
}

function startGame(room) {
  if (room.state.score.p1 >= WIN_SCORE || room.state.score.p2 >= WIN_SCORE) {
    room.state.score = { p1: 0, p2: 0 };
  }

  resetRound(room);
  room.state.running = true;
  room.state.winner = null;
  room.state.message = "先に5点で勝利";
  room.lastTick = Date.now();
  broadcastState(room);
}

function resetGame(room) {
  room.state = makeInitialState();
  updateWaitingMessage(room);
  broadcastState(room);
}

function updateWaitingMessage(room) {
  if (!room.state.running) {
    room.state.message = hasBothPlayers(room) ? "Startで開始" : "2台目の端末を待っています";
  }
}

function hasBothPlayers(room) {
  const ids = new Set([...room.clients].map((client) => client.playerId));
  return ids.has("p1") && ids.has("p2");
}

function tickRoom(room) {
  const now = Date.now();
  const dt = Math.min(0.033, (now - room.lastTick) / 1000);
  room.lastTick = now;

  if (room.state.running) {
    updateGame(room, dt);
  }

  room.state.core.pulse += dt * 7;
  updateParticles(room, dt);
  broadcastState(room);
}

function updateGame(room, dt) {
  const accel = 1700;
  const friction = Math.pow(0.07, dt);
  const state = room.state;

  for (const id of ["p1", "p2"]) {
    const p = state.players[id];
    const axis = room.inputs[id];
    const len = Math.hypot(axis.x, axis.y) || 1;
    p.vx = (p.vx + (axis.x / len) * accel * dt) * friction;
    p.vy = (p.vy + (axis.y / len) * accel * dt) * friction;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.boost = Math.max(0, p.boost - dt);

    if (p.x < -p.r || p.x > W + p.r || p.y < -p.r || p.y > H + p.r) {
      awardPoint(room, id === "p1" ? "p2" : "p1", "相手をアリーナの外へ押し出しました");
      return;
    }
  }

  collidePlayers(room);
  collectCore(room);
}

function collidePlayers(room) {
  const a = room.state.players.p1;
  const b = room.state.players.p2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy) || 1;
  const minDist = a.r + b.r;

  if (dist >= minDist) return;

  const nx = dx / dist;
  const ny = dy / dist;
  const overlap = minDist - dist;
  a.x -= nx * overlap * 0.5;
  a.y -= ny * overlap * 0.5;
  b.x += nx * overlap * 0.5;
  b.y += ny * overlap * 0.5;

  const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (rel < 0) {
    const impulse = -rel * 0.72 + 190;
    a.vx -= nx * impulse;
    a.vy -= ny * impulse;
    b.vx += nx * impulse;
    b.vy += ny * impulse;
    burst(room, (a.x + b.x) / 2, (a.y + b.y) / 2, "#f7f3ea", 10);
  }
}

function collectCore(room) {
  for (const id of ["p1", "p2"]) {
    const p = room.state.players[id];
    const d = Math.hypot(p.x - room.state.core.x, p.y - room.state.core.y);
    if (d < p.r + room.state.core.r) {
      room.state.score[id] += 1;
      burst(room, room.state.core.x, room.state.core.y, p.color, 24);
      p.vx *= 1.25;
      p.vy *= 1.25;
      p.boost = 0.4;

      if (room.state.score[id] >= WIN_SCORE) {
        endGame(room, id, "コアを5個集めました");
        return;
      }

      room.state.message = `${id.toUpperCase()} collected`;
      room.state.core = spawnCore();
      return;
    }
  }
}

function awardPoint(room, winnerId, reason) {
  room.state.score[winnerId] += 1;
  burst(room, room.state.players[winnerId].x, room.state.players[winnerId].y, COLORS[winnerId], 28);

  if (room.state.score[winnerId] >= WIN_SCORE) {
    endGame(room, winnerId, reason);
    return;
  }

  room.state.running = false;
  room.state.winner = winnerId;
  room.state.message = `${winnerId.toUpperCase()} +1: ${reason}`;
}

function endGame(room, winnerId, reason) {
  room.state.running = false;
  room.state.winner = winnerId;
  room.state.message = `${winnerId.toUpperCase()} Wins: ${reason}`;
}

function burst(room, x, y, color, count) {
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 90 + Math.random() * 250;
    room.state.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.35 + Math.random() * 0.45,
      color,
    });
  }
}

function updateParticles(room, dt) {
  room.state.particles = room.state.particles.filter((p) => {
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.96;
    p.vy *= 0.96;
    return p.life > 0;
  });
}

function broadcastState(room) {
  const payload = { type: "state", room: room.code, state: room.state, players: playerCount(room) };
  for (const client of room.clients) {
    send(client, payload);
  }
}

function playerCount(room) {
  return [...room.clients].filter((client) => client.playerId === "p1" || client.playerId === "p2").length;
}

function handleData(client, chunk) {
  client.buffer = Buffer.concat([client.buffer, chunk]);

  while (client.buffer.length >= 2) {
    const parsed = parseFrame(client.buffer);
    if (!parsed) return;
    client.buffer = client.buffer.subarray(parsed.length);

    if (parsed.opcode === 0x8) {
      removeClient(client);
      return;
    }

    if (parsed.opcode === 0x9) {
      writeFrame(client.socket, parsed.payload, 0xA);
      continue;
    }

    if (parsed.opcode === 0x1) {
      try {
        handleMessage(client, JSON.parse(parsed.payload.toString("utf8")));
      } catch {
        send(client, { type: "error", message: "Invalid message" });
      }
    }
  }
}

function parseFrame(buffer) {
  const first = buffer[0];
  const second = buffer[1];
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  let length = second & 0x7f;
  let offset = 2;

  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    const high = buffer.readUInt32BE(2);
    const low = buffer.readUInt32BE(6);
    length = high * 2 ** 32 + low;
    offset = 10;
  }

  const maskLength = masked ? 4 : 0;
  if (buffer.length < offset + maskLength + length) return null;

  let payload = buffer.subarray(offset + maskLength, offset + maskLength + length);
  if (masked) {
    const mask = buffer.subarray(offset, offset + 4);
    payload = Buffer.from(payload.map((byte, index) => byte ^ mask[index % 4]));
  }

  return { opcode, payload, length: offset + maskLength + length };
}

function send(client, data) {
  if (client.socket.destroyed) return;
  writeFrame(client.socket, Buffer.from(JSON.stringify(data), "utf8"));
}

function writeFrame(socket, payload, opcode = 0x1) {
  const length = payload.length;
  let header;

  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(length, 6);
  }

  socket.write(Buffer.concat([header, payload]));
}

function removeClient(client) {
  if (!clients.has(client)) return;
  clients.delete(client);

  if (client.room) {
    const room = client.room;
    room.clients.delete(client);
    updateWaitingMessage(room);
    broadcastState(room);

    if (room.clients.size === 0) {
      clearInterval(room.timer);
      rooms.delete(room.code);
    }
  }

  client.socket.destroy();
}

server.listen(PORT, () => {
  console.log(`Dash Duel Online: http://localhost:${PORT}`);
});
