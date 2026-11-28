const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const PORT = process.env.PORT || 3000;
const ROOM_LIMIT = 100;
const ARENA_LIMIT = 48;
const rooms = new Map();

app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ ok: true, game: "Shivansh Battle Arena" }));

function getRoom(roomId) {
  if (!rooms.has(roomId)) rooms.set(roomId, new Map());
  return rooms.get(roomId);
}

function publicPlayers(room) {
  return [...room.values()].map(p => ({
    id: p.id, name: p.name, x: p.x, z: p.z, team: p.team
  }));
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
      team, lastMoveAt: Date.now()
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
    if (!p) return;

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

    p.x = Math.max(-ARENA_LIMIT, Math.min(ARENA_LIMIT, x));
    p.z = Math.max(-ARENA_LIMIT, Math.min(ARENA_LIMIT, z));
    p.lastMoveAt = now;
    socket.to(roomId).emit("playerMoved", { id: p.id, x: p.x, z: p.z });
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
