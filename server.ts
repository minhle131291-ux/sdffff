import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_PEERS_PER_ROOM = 10;
const ROOM_ID_PATTERN = /^[a-zA-Z0-9_-]{3,40}$/;

const AVATAR_COLORS = [
  '#4F7CFF',
  '#14B8A6',
  '#F59E0B',
  '#EC4899',
  '#8B5CF6',
  '#10B981',
  '#F97316',
  '#38BDF8',
];

type PeerRecord = {
  id: string;
  name: string;
  color: string;
  micMuted: boolean;
  deafened: boolean;
  isSharing: boolean;
  screenTitle: string;
  qualityPreset: string;
  micStreamId: string | null;
  screenStreamId: string | null;
  hasScreenAudio: boolean;
  joinedAt: number;
  ws: WebSocket;
};

type PublicPeer = Omit<PeerRecord, 'ws'>;

type SocketState = {
  peerId: string | null;
  roomId: string | null;
  isAlive: boolean;
};

const rooms = new Map<string, Map<string, PeerRecord>>();
const socketStates = new WeakMap<WebSocket, SocketState>();

function sanitizeRoomId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (!ROOM_ID_PATTERN.test(cleaned)) return null;
  return cleaned;
}

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Bạn';
  const trimmed = raw.replace(/\s+/g, ' ').trim().slice(0, 32);
  return trimmed || 'Bạn';
}

function sanitizeShortText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function toPublicPeer(peer: PeerRecord): PublicPeer {
  return {
    id: peer.id,
    name: peer.name,
    color: peer.color,
    micMuted: peer.micMuted,
    deafened: peer.deafened,
    isSharing: peer.isSharing,
    screenTitle: peer.screenTitle,
    qualityPreset: peer.qualityPreset,
    micStreamId: peer.micStreamId,
    screenStreamId: peer.screenStreamId,
    hasScreenAudio: peer.hasScreenAudio,
    joinedAt: peer.joinedAt,
  };
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToRoom(roomId: string, payload: Record<string, unknown>, excludePeerId?: string): void {
  const room = rooms.get(roomId);
  if (!room) return;
  const encoded = JSON.stringify(payload);
  for (const peer of room.values()) {
    if (excludePeerId && peer.id === excludePeerId) continue;
    if (peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(encoded);
    }
  }
}

function removeSocketFromRoom(ws: WebSocket): void {
  const state = socketStates.get(ws);
  if (!state || !state.roomId || !state.peerId) return;

  const { roomId, peerId } = state;
  state.roomId = null;
  state.peerId = null;

  const room = rooms.get(roomId);
  if (!room) return;

  const removed = room.delete(peerId);
  if (room.size === 0) {
    rooms.delete(roomId);
  } else if (removed) {
    broadcastToRoom(roomId, {
      type: 'peer:left',
      peerId,
    });
  }
}

let cachedMeteredServers: { expiresAt: number; servers: RTCIceServerConfig[] } | null = null;

async function resolveIceServers(): Promise<{ iceServers: RTCIceServerConfig[]; hasTurn: boolean }> {
  const servers: RTCIceServerConfig[] = [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
        'stun:stun.cloudflare.com:3478',
      ],
    },
  ];
  let hasTurn = false;

  // Priority 1: Dynamic Metered.ca API URL (e.g. https://<app>.metered.live/api/v1/turn/credentials?apiKey=...)
  const meteredUrl = (process.env.METERED_TURN_URL || '').trim();
  if (meteredUrl) {
    const now = Date.now();
    if (cachedMeteredServers && cachedMeteredServers.expiresAt > now) {
      return { iceServers: [...servers, ...cachedMeteredServers.servers], hasTurn: true };
    }
    try {
      const response = await fetch(meteredUrl, { signal: AbortSignal.timeout(4000) });
      if (response.ok) {
        const json = (await response.json()) as unknown;
        if (Array.isArray(json) && json.length > 0) {
          const valid = json.filter(
            (item): item is RTCIceServerConfig =>
              Boolean(item && typeof item === 'object' && 'urls' in item)
          );
          if (valid.length > 0) {
            cachedMeteredServers = {
              expiresAt: now + 5 * 60 * 1000,
              servers: valid,
            };
            return { iceServers: [...servers, ...valid], hasTurn: true };
          }
        }
      }
    } catch {
      // Fall back to static TURN env vars or STUN if Metered API temporarily unreachable
    }
  }

  // Priority 2: Static TURN_URLS / TURN_USERNAME / TURN_CREDENTIAL env vars
  const turnUrls = (process.env.TURN_URLS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (turnUrls.length > 0) {
    servers.push({
      urls: turnUrls,
      ...(process.env.TURN_USERNAME ? { username: process.env.TURN_USERNAME } : {}),
      ...(process.env.TURN_CREDENTIAL ? { credential: process.env.TURN_CREDENTIAL } : {}),
    });
    hasTurn = true;
  }

  return { iceServers: servers, hasTurn };
}

type RTCIceServerConfig = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/ice-servers', async (_req, res) => {
    const data = await resolveIceServers();
    res.json(data);
  });

  app.get('/api/room/:roomId', (req, res) => {
    const roomId = sanitizeRoomId(req.params.roomId);
    if (!roomId) {
      res.status(400).json({ error: 'Mã phòng không hợp lệ.' });
      return;
    }
    const room = rooms.get(roomId);
    const count = room ? room.size : 0;
    const sharingCount = room
      ? Array.from(room.values()).filter((p) => p.isSharing).length
      : 0;
    res.json({
      roomId,
      exists: count > 0,
      count,
      sharingCount,
      maxPeers: MAX_PEERS_PER_ROOM,
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 256 * 1024,
  });

  wss.on('connection', (ws) => {
    const state: SocketState = {
      peerId: null,
      roomId: null,
      isAlive: true,
    };
    socketStates.set(ws, state);

    ws.on('pong', () => {
      state.isAlive = true;
    });

    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
        msg = JSON.parse(text) as Record<string, unknown>;
      } catch {
        sendJson(ws, { type: 'error', message: 'Dữ liệu kết nối không hợp lệ.' });
        return;
      }

      const type = msg.type;
      if (type === 'ping') {
        state.isAlive = true;
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'room:join') {
        const roomId = sanitizeRoomId(msg.roomId);
        if (!roomId) {
          sendJson(ws, {
            type: 'error',
            code: 'INVALID_ROOM',
            message: 'Mã phòng không hợp lệ (3–40 ký tự chữ, số, dấu gạch).',
          });
          return;
        }

        // Leave previous room cleanly if rejoining on the same socket
        removeSocketFromRoom(ws);

        let room = rooms.get(roomId);
        if (!room) {
          room = new Map<string, PeerRecord>();
          rooms.set(roomId, room);
        }

        if (room.size >= MAX_PEERS_PER_ROOM) {
          sendJson(ws, {
            type: 'error',
            code: 'ROOM_FULL',
            message: `Phòng đã đạt tối đa ${MAX_PEERS_PER_ROOM} người để giữ chất lượng màn hình sắc nét.`,
          });
          return;
        }

        const peerId = randomBytes(8).toString('hex');
        const usedColors = new Set(Array.from(room.values()).map((p) => p.color));
        const color =
          AVATAR_COLORS.find((c) => !usedColors.has(c)) ||
          AVATAR_COLORS[room.size % AVATAR_COLORS.length];

        const peer: PeerRecord = {
          id: peerId,
          name: sanitizeName(msg.name),
          color,
          micMuted: Boolean(msg.micMuted),
          deafened: Boolean(msg.deafened),
          isSharing: false,
          screenTitle: '',
          qualityPreset: 'ultra',
          micStreamId: typeof msg.micStreamId === 'string' ? msg.micStreamId.slice(0, 128) : null,
          screenStreamId: null,
          hasScreenAudio: false,
          joinedAt: Date.now(),
          ws,
        };

        const existingPeers = Array.from(room.values()).map(toPublicPeer);
        room.set(peerId, peer);
        state.roomId = roomId;
        state.peerId = peerId;

        sendJson(ws, {
          type: 'room:joined',
          roomId,
          self: toPublicPeer(peer),
          peers: existingPeers,
          maxPeers: MAX_PEERS_PER_ROOM,
        });

        broadcastToRoom(
          roomId,
          {
            type: 'peer:joined',
            peer: toPublicPeer(peer),
          },
          peerId
        );
        return;
      }

      if (type === 'room:leave') {
        removeSocketFromRoom(ws);
        return;
      }

      if (!state.roomId || !state.peerId) {
        return;
      }

      const room = rooms.get(state.roomId);
      if (!room) return;
      const self = room.get(state.peerId);
      if (!self) return;

      if (type === 'peer:update') {
        const patch = msg.patch;
        if (!patch || typeof patch !== 'object') return;
        const p = patch as Record<string, unknown>;

        if (typeof p.name === 'string') self.name = sanitizeName(p.name);
        if (typeof p.micMuted === 'boolean') self.micMuted = p.micMuted;
        if (typeof p.deafened === 'boolean') self.deafened = p.deafened;
        if (typeof p.isSharing === 'boolean') self.isSharing = p.isSharing;
        if (typeof p.screenTitle === 'string') self.screenTitle = sanitizeShortText(p.screenTitle, 64);
        if (typeof p.qualityPreset === 'string') self.qualityPreset = sanitizeShortText(p.qualityPreset, 24);
        if (p.micStreamId === null || typeof p.micStreamId === 'string') {
          self.micStreamId = typeof p.micStreamId === 'string' ? p.micStreamId.slice(0, 128) : null;
        }
        if (p.screenStreamId === null || typeof p.screenStreamId === 'string') {
          self.screenStreamId = typeof p.screenStreamId === 'string' ? p.screenStreamId.slice(0, 128) : null;
        }
        if (typeof p.hasScreenAudio === 'boolean') self.hasScreenAudio = p.hasScreenAudio;

        broadcastToRoom(
          state.roomId,
          {
            type: 'peer:updated',
            peer: toPublicPeer(self),
          },
          self.id
        );
        return;
      }

      if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') {
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        const target = room.get(targetId);
        if (!target) return;

        sendJson(target.ws, {
          type,
          fromId: self.id,
          payload: msg.payload,
        });
      }
    });

    ws.on('close', () => {
      removeSocketFromRoom(ws);
    });

    ws.on('error', () => {
      removeSocketFromRoom(ws);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const state = socketStates.get(ws);
      if (!state) continue;
      if (!state.isAlive) {
        removeSocketFromRoom(ws);
        ws.terminate();
        continue;
      }
      state.isAlive = false;
      ws.ping();
    }
  }, 25000);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Hoancong_HongHa server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
