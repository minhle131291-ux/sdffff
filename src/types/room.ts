export type QualityPresetId = 'native' | 'text' | 'fhd60' | 'game' | 'eco';

export interface QualityPreset {
  id: QualityPresetId;
  label: string;
  shortLabel: string;
  description: string;
  maxWidth: number;
  maxHeight: number;
  maxFramerate: number;
  maxBitrateBps: number;
  startBitrateKbps: number;
  contentHint: 'detail' | 'motion';
  degradationPreference: RTCDegradationPreference;
}

export const QUALITY_PRESETS: QualityPreset[] = [
  {
    id: 'native',
    label: 'Siêu nét · Gốc',
    shortLabel: 'Siêu nét',
    description: 'Ưu tiên độ phân giải gốc (tới 1440p · 60fps · 16 Mbps)',
    maxWidth: 2560,
    maxHeight: 1440,
    maxFramerate: 60,
    maxBitrateBps: 16_000_000,
    startBitrateKbps: 6000,
    contentHint: 'detail',
    degradationPreference: 'maintain-resolution',
  },
  {
    id: 'text',
    label: 'Chữ cực nét · Tài liệu',
    shortLabel: 'Chữ nét',
    description: 'Giữ font chữ, code, thiết kế sắc lẹm (1440p · 30fps · 12 Mbps)',
    maxWidth: 2560,
    maxHeight: 1440,
    maxFramerate: 30,
    maxBitrateBps: 12_000_000,
    startBitrateKbps: 5000,
    contentHint: 'detail',
    degradationPreference: 'maintain-resolution',
  },
  {
    id: 'fhd60',
    label: 'Full HD · 60fps',
    shortLabel: '1080p 60',
    description: 'Cân bằng độ nét và mượt (1080p · 60fps · 10 Mbps)',
    maxWidth: 1920,
    maxHeight: 1080,
    maxFramerate: 60,
    maxBitrateBps: 10_000_000,
    startBitrateKbps: 4500,
    contentHint: 'motion',
    degradationPreference: 'balanced',
  },
  {
    id: 'game',
    label: 'Video / Game mượt',
    shortLabel: 'Mượt 60fps',
    description: 'Ưu tiên chuyển động 60fps liên tục (1080p · 60fps · 14 Mbps)',
    maxWidth: 1920,
    maxHeight: 1080,
    maxFramerate: 60,
    maxBitrateBps: 14_000_000,
    startBitrateKbps: 5500,
    contentHint: 'motion',
    degradationPreference: 'maintain-framerate',
  },
  {
    id: 'eco',
    label: 'Tiết kiệm băng thông',
    shortLabel: 'Tiết kiệm',
    description: 'Ổn định khi mạng yếu (720p · 30fps · 3.5 Mbps)',
    maxWidth: 1280,
    maxHeight: 720,
    maxFramerate: 30,
    maxBitrateBps: 3_500_000,
    startBitrateKbps: 1800,
    contentHint: 'detail',
    degradationPreference: 'maintain-resolution',
  },
];

export function getQualityPreset(id: string): QualityPreset {
  return QUALITY_PRESETS.find((p) => p.id === id) || QUALITY_PRESETS[0];
}

export interface PeerInfo {
  id: string;
  name: string;
  color: string;
  micMuted: boolean;
  deafened: boolean;
  isSharing: boolean;
  screenTitle: string;
  qualityPreset: QualityPresetId;
  micStreamId: string | null;
  screenStreamId: string | null;
  hasScreenAudio: boolean;
  joinedAt: number;
}

export interface AudioSettings {
  inputDeviceId: string;
  outputDeviceId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
}

export interface StreamStats {
  width: number;
  height: number;
  fps: number;
  bitrateMbps: number;
  codec: string;
  rttMs: number | null;
  packetLossPct: number | null;
  direction: 'inbound' | 'outbound';
  bytesTransferred?: number;
  framesCount?: number;
  isRelay?: boolean;
}

export interface RoomSummary {
  roomId: string;
  exists: boolean;
  count: number;
  sharingCount: number;
  maxPeers: number;
}

export type ConnectionPhase = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export type SignalServerMessage =
  | {
      type: 'room:joined';
      roomId: string;
      self: PeerInfo;
      peers: PeerInfo[];
      maxPeers: number;
    }
  | { type: 'peer:joined'; peer: PeerInfo }
  | { type: 'peer:updated'; peer: PeerInfo }
  | { type: 'peer:left'; peerId: string }
  | { type: 'rtc:offer'; fromId: string; payload: RTCSessionDescriptionInit }
  | { type: 'rtc:answer'; fromId: string; payload: RTCSessionDescriptionInit }
  | { type: 'rtc:ice'; fromId: string; payload: RTCIceCandidateInit }
  | { type: 'pong'; ts: number }
  | { type: 'error'; code?: string; message: string };
