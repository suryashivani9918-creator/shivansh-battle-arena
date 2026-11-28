const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const PORT = process.env.PORT || 3000;
const ROOM_LIMIT = 100;
const ARENA_LIMIT = 48;
const MAX_HEALTH = 100;
const SHOT_DAMAGE = 25;
const SHOT_RANGE = 18;
const SHOT_ARC_COS = Math.cos((26 * Math.PI) / 180); // ~26 degree half-angle aim cone
const SHOT_COOLDOWN_MS = 420;
const RESPAWN_MS = 3000;
const rooms = new Map();

app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ ok: true, game: "Shivansh Battle Arena" }));

function getRoom(roomId) {
  if (!rooms.has(roomId)) rooms.set(roomId, new Map());
  return rooms.get(roomId);
}

function publicPlayers(room) {
  return [...room.values()].map(p => ({
    id: p.id, name: p.name, x: p.x, z: p.z, angle: p.angle,
    team: p.team, health: p.health, alive: p.alive
  }));
}

function respawnPlayer(room, roomId, p) {
  if (!rooms.get(roomId) || !room.has(p.id)) return;
  p.health = MAX_HEALTH;
  p.alive = true;
  p.x = (Math.random() - 0.5) * 20;
  p.z = (Math.random() - 0.5) * 20;
  io.to(roomId).emit("playersUpdate", publicPlayers(room));
  io.to(roomId).emit("notice", `${p.name} respawned`);
}

io.on("connection", socket => {
  socket.on("joinGame", ({ name, mode, roomId } = {}, reply = () => {}) => {
    const safeRoomId = String(roomId || "main").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 20) || "main";
    const room = getRoom(safeRoomId);

    if (socket.data.roomId) return reply({ ok: false, error: "You have already joined a room." });
    if (room.size >= ROOM_LIMIT) return reply({ ok: false, error: "This room is full. Try another room." });

    const cleanName = String(name || "Player").replace(/[<>]/g, "").trim().slice(0, 16) || "Player";
    const safeMode = mode === "team" ? "team" : "solo";
    const team = safeMode === "team" ? (room.size % 2 === 0 ? "Blue" : "Orange") : "Solo";

    const player = {
      id: socket.id, name: cleanName,
      x: (Math.random() - 0.5) * 20,
      z: (Math.random() - 0.5) * 20,
      angle: 0, team, health: MAX_HEALTH, alive: true,
      lastMoveAt: Date.now(), lastShotAt: 0
    };

    room.set(socket.id, player);
    socket.data.roomId = safeRoomId;
    socket.join(safeRoomId);

    reply({ ok: true, id: socket.id, roomId: safeRoomId, count: room.size, team });
    io.to(safeRoomId).emit("playersUpdate", publicPlayers(room));
    io.to(safeRoomId).emit("notice", `${cleanName} joined the arena`);
  });

  // Server validates movement bounds and rate to prevent clients teleporting around.
  socket.on("move", ({ x, z } = {}) => {
    const roomId = socket.data.roomId;
    if (!roomId || !Number.isFinite(x) || !Number.isFinite(z)) return;
    const room = rooms.get(roomId);
    const p = room && room.get(socket.id);
    if (!p || !p.alive) return;

    const now = Date.now();
    const dt = Math.min((now - p.lastMoveAt) / 1000, 0.15);
    const maxStep = 8 * dt + 0.35;
    const dx = x - p.x, dz = z - p.z;
    const distance = Math.hypot(dx, dz);
    if (distance > maxStep) {
      const scale = maxStep / distance;
      x = p.x + dx * scale;
      z = p.z + dz * scale;
    }
    if (distance > 0.02) p.angle = Math.atan2(dx, dz);

    p.x = Math.max(-ARENA_LIMIT, Math.min(ARENA_LIMIT, x));
    p.z = Math.max(-ARENA_LIMIT, Math.min(ARENA_LIMIT, z));
    p.lastMoveAt = now;
    socket.to(roomId).emit("playerMoved", { id: p.id, x: p.x, z: p.z, angle: p.angle });
  });

  // Simple hitscan "tag" shot: a narrow forward cone, server-authoritative range and cooldown.
  socket.on("shoot", () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    const p = room && room.get(socket.id);
    if (!p || !p.alive) return;

    const now = Date.now();
    if (now - p.lastShotAt < SHOT_COOLDOWN_MS) return;
    p.lastShotAt = now;

    io.to(roomId).emit("shotFired", { id: p.id, x: p.x, z: p.z, angle: p.angle });

    let best = null, bestDist = Infinity;
    for (const target of room.values()) {
      if (target.id === p.id || !target.alive) continue;
      const tx = target.x - p.x, tz = target.z - p.z;
      const dist = Math.hypot(tx, tz);
      if (dist < 0.05 || dist > SHOT_RANGE) continue;
      const ndx = tx / dist, ndz = tz / dist;
      const dot = ndx * Math.sin(p.angle) + ndz * Math.cos(p.angle);
      if (dot >= SHOT_ARC_COS && dist < bestDist) { best = target; bestDist = dist; }
    }

    if (!best) return;
    best.health = Math.max(0, best.health - SHOT_DAMAGE);
    io.to(roomId).emit("playerHit", { id: best.id, health: best.health, alive: best.health > 0, by: p.id });

    if (best.health <= 0) {
      best.alive = false;
      io.to(roomId).emit("notice", `${p.name} eliminated ${best.name}`);
      io.to(roomId).emit("playersUpdate", publicPlayers(room));
      setTimeout(() => respawnPlayer(room, roomId, best), RESPAWN_MS);
    }
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;
    const old = room.get(socket.id);
    room.delete(socket.id);
    if (room.size === 0) rooms.delete(roomId);
    else {
      io.to(roomId).emit("playersUpdate", publicPlayers(room));
      if (old) io.to(roomId).emit("notice", `${old.name} left the arena`);
    }
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Shivansh Battle Arena running on port ${PORT}`);
});
