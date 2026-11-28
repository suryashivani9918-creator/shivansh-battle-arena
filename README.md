# Shivansh Battle Arena — Multiplayer Starter

This is a starter project for a browser-based 3D multiplayer arena. It supports:
- Solo and team room selection
- Up to 100 connected players per room (prototype cap)
- Shared player movement using Socket.IO
- Desktop keyboard controls and mobile touch arrows
- Simple original 3D arena scene

## Run
1. Install Node.js 18 or newer.
2. In this project folder run `npm install`.
3. Run `npm start`.
4. Open `http://localhost:3000`.

## Important limits
This is a learning prototype, not a production-ready 100-player battle royale. The current demo synchronizes player positions and has a simple arena only. Before a public launch, add secure authentication, server-authoritative game simulation, matchmaking, reconnect handling, rate limits, moderation, monitoring, load testing, and a scalable dedicated game-server deployment. A single small server may not reliably handle 100 players.

The demo intentionally uses a friendly exploration/movement arena, not weapon or real-world combat simulation. It has no payments, betting, cash prizes, or paid entry.
