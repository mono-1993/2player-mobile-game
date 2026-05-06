const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

const p1ScoreEl = document.getElementById("p1Score");
const p2ScoreEl = document.getElementById("p2Score");
const statusText = document.getElementById("statusText");
const overlay = document.getElementById("overlay");
const overlayTitle = document.getElementById("overlayTitle");
const overlayText = document.getElementById("overlayText");
const startButton = document.getElementById("startButton");
const resetButton = document.getElementById("resetButton");
const copyButton = document.getElementById("copyButton");
const roomCodeEl = document.getElementById("roomCode");
const playerBadge = document.getElementById("playerBadge");
const activePad = document.getElementById("activePad");
const padLabel = document.getElementById("padLabel");
const stick = document.getElementById("stick");

const W = canvas.width;
const H = canvas.height;
const keys = new Set();
const room = getRoomCode();

let socket;
let playerId = null;
let pointerId = null;
let currentInput = { x: 0, y: 0 };
let latestState = makeEmptyState();

roomCodeEl.textContent = room;
ensureRoomInUrl();
connect();
draw();

function getRoomCode() {
  const params = new URLSearchParams(window.location.search);
  const existing = params.get("room");
  if (existing) return existing.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function ensureRoomInUrl() {
  const url = new URL(window.location.href);
  url.searchParams.set("room", room);
  window.history.replaceState(null, "", url);
}

function connect() {
  if (window.location.protocol === "file:") {
    setOverlay("Server Needed", "オンライン対戦は http://localhost:3000 から開く必要があります。", "Retry");
    statusText.textContent = "サーバー未接続";
    return;
  }

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(`${protocol}//${window.location.host}`);
  statusText.textContent = "接続中";

  socket.addEventListener("open", () => {
    send({ type: "join", room });
  });

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "joined") {
      playerId = message.playerId;
      updatePlayerUi();
      return;
    }

    if (message.type === "state") {
      latestState = message.state;
      updateHud(message.players);
      draw();
    }
  });

  socket.addEventListener("close", () => {
    statusText.textContent = "再接続中";
    setOverlay("Disconnected", "接続が切れました。数秒後に再接続します。", "Retry");
    window.setTimeout(connect, 1400);
  });
}

function makeEmptyState() {
  return {
    running: false,
    winner: null,
    message: "接続中",
    score: { p1: 0, p2: 0 },
    players: {
      p1: { id: "p1", x: 230, y: H / 2, r: 24, color: "#25d0a4", boost: 0 },
      p2: { id: "p2", x: W - 230, y: H / 2, r: 24, color: "#ff5d73", boost: 0 },
    },
    core: { x: W / 2, y: H / 2, r: 14, pulse: 0 },
    particles: [],
  };
}

function updatePlayerUi() {
  const label = playerId === "spectator" ? "VIEW" : playerId.toUpperCase();
  playerBadge.textContent = label;
  padLabel.textContent = playerId === "spectator" ? "Watch" : `${label} Move`;
  activePad.classList.toggle("pad-two", playerId === "p2");
  activePad.classList.toggle("pad-one", playerId !== "p2");
}

function updateHud(playerCount) {
  p1ScoreEl.textContent = latestState.score.p1;
  p2ScoreEl.textContent = latestState.score.p2;
  statusText.textContent = latestState.message;

  if (latestState.running) {
    overlay.classList.add("hidden");
    return;
  }

  if (latestState.winner) {
    const winner = latestState.winner.toUpperCase();
    setOverlay(`${winner} Wins`, latestState.message, "New Match");
    return;
  }

  if (playerCount < 2) {
    setOverlay("Waiting", "このURLを2台目のスマホで開いてください。", "Start");
    return;
  }

  setOverlay("Ready", "Startを押すと同じ部屋の2台で試合が始まります。", "Start");
}

function setOverlay(title, text, buttonText) {
  overlayTitle.textContent = title;
  overlayText.textContent = text;
  startButton.textContent = buttonText;
  overlay.classList.remove("hidden");
}

function send(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(message));
}

function sendInput() {
  send({ type: "input", x: currentInput.x, y: currentInput.y });
}

function draw() {
  ctx.clearRect(0, 0, W, H);
  drawArena();
  drawCore(latestState.core);

  for (const p of latestState.particles) {
    ctx.globalAlpha = Math.max(0, p.life * 1.9);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  drawPlayer(latestState.players.p1);
  drawPlayer(latestState.players.p2);
}

function drawArena() {
  ctx.fillStyle = "#20232a";
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = "rgba(247, 243, 234, 0.08)";
  ctx.lineWidth = 1;
  for (let x = 40; x < W; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 40; y < H; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.32)";
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, W - 10, H - 10);
}

function drawCore(core) {
  const glow = 8 + Math.sin(core.pulse) * 3;
  ctx.shadowColor = "#ffd166";
  ctx.shadowBlur = 24;
  ctx.fillStyle = "#ffd166";
  ctx.beginPath();
  ctx.arc(core.x, core.y, core.r + glow, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#fff4c2";
  ctx.beginPath();
  ctx.arc(core.x, core.y, core.r, 0, Math.PI * 2);
  ctx.fill();
}

function drawPlayer(p) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.shadowColor = p.color;
  ctx.shadowBlur = p.boost > 0 ? 30 : 16;
  ctx.fillStyle = p.color;
  ctx.beginPath();
  ctx.arc(0, 0, p.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = playerId === p.id ? "rgba(255, 255, 255, 0.95)" : "rgba(255, 255, 255, 0.55)";
  ctx.lineWidth = playerId === p.id ? 5 : 3;
  ctx.beginPath();
  ctx.arc(0, 0, p.r - 5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#15171b";
  ctx.font = "800 17px Segoe UI, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(p.id === "p1" ? "1" : "2", 0, 1);
  ctx.restore();
}

function updatePad(pointerEvent) {
  if (playerId === "spectator") return;
  const rect = activePad.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const max = Math.min(rect.width, rect.height) * 0.33;
  const dx = pointerEvent.clientX - cx;
  const dy = pointerEvent.clientY - cy;
  const len = Math.hypot(dx, dy);
  const limited = Math.min(len, max);
  const nx = len ? dx / len : 0;
  const ny = len ? dy / len : 0;

  currentInput = {
    x: (nx * limited) / max,
    y: (ny * limited) / max,
  };
  moveStick(nx * limited, ny * limited);
  sendInput();
}

function moveStick(x, y) {
  stick.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`;
}

function resetTouchInput() {
  pointerId = null;
  currentInput = { x: 0, y: 0 };
  moveStick(0, 0);
  sendInput();
}

activePad.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  pointerId = event.pointerId;
  activePad.setPointerCapture(event.pointerId);
  updatePad(event);
});

activePad.addEventListener("pointermove", (event) => {
  if (pointerId !== event.pointerId) return;
  event.preventDefault();
  updatePad(event);
});

activePad.addEventListener("pointerup", (event) => {
  if (pointerId === event.pointerId) resetTouchInput();
});

activePad.addEventListener("pointercancel", (event) => {
  if (pointerId === event.pointerId) resetTouchInput();
});

window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  keys.add(key);
  updateKeyboardInput();

  if (key === " " || key === "spacebar") {
    event.preventDefault();
    send({ type: "start" });
  }

  if (key === "r") {
    send({ type: "reset" });
  }
});

window.addEventListener("keyup", (event) => {
  keys.delete(event.key.toLowerCase());
  updateKeyboardInput();
});

function updateKeyboardInput() {
  if (!playerId || playerId === "spectator" || pointerId !== null) return;
  const p1Keys = { up: "w", down: "s", left: "a", right: "d" };
  const p2Keys = { up: "arrowup", down: "arrowdown", left: "arrowleft", right: "arrowright" };
  const c = playerId === "p1" ? p1Keys : p2Keys;
  let x = 0;
  let y = 0;

  if (keys.has(c.left)) x -= 1;
  if (keys.has(c.right)) x += 1;
  if (keys.has(c.up)) y -= 1;
  if (keys.has(c.down)) y += 1;

  const len = Math.hypot(x, y);
  currentInput = len > 1 ? { x: x / len, y: y / len } : { x, y };
  sendInput();
}

startButton.addEventListener("click", () => send({ type: "start" }));
resetButton.addEventListener("click", () => send({ type: "reset" }));
copyButton.addEventListener("click", async () => {
  await navigator.clipboard.writeText(window.location.href);
  copyButton.textContent = "Copied";
  window.setTimeout(() => {
    copyButton.textContent = "Copy URL";
  }, 1200);
});
