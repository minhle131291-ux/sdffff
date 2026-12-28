import { type QualityPreset } from '../types/room';

const ROOM_ID_PATTERN = /^[a-zA-Z0-9_-]{3,40}$/;

export function generateRoomCode(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const arr = new Uint8Array(8);
  crypto.getRandomValues(arr);
  const pick = (i: number) => chars[arr[i] % chars.length];
  return `${pick(0)}${pick(1)}${pick(2)}${pick(3)}-${pick(4)}${pick(5)}${pick(6)}${pick(7)}`;
}

export function extractRoomId(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;

  // Support pasting full invite URLs (?room=xxxx or /r/xxxx)
  try {
    if (raw.includes('http://') || raw.includes('https://')) {
      const parsed = new URL(raw);
      const qRoom = parsed.searchParams.get('room');
      if (qRoom && ROOM_ID_PATTERN.test(qRoom.trim().toLowerCase())) {
        return qRoom.trim().toLowerCase();
      }
      const match = parsed.pathname.match(/\/r\/([a-zA-Z0-9_-]{3,40})/);
      if (match) return match[1].toLowerCase();
    }
  } catch {
    // Fallback to raw room code matching below
  }

  const normalized = raw.replace(/^\/?r\//i, '').replace(/^\?room=/i, '').toLowerCase();
  return ROOM_ID_PATTERN.test(normalized) ? normalized : null;
}

export function getRoomCodeFromLocation(): string | null {
  const params = new URLSearchParams(window.location.search);
  const queryRoom = params.get('room');
  if (queryRoom) {
    return extractRoomId(queryRoom);
  }
  const pathMatch = window.location.pathname.match(/^\/r\/([a-zA-Z0-9_-]{3,40})\/?$/);
  if (pathMatch) {
    return pathMatch[1].toLowerCase();
  }
  return null;
}

export function buildInviteLink(roomId: string): string {
  const url = new URL(window.location.origin);
  url.searchParams.set('room', roomId);
  return url.toString();
}

export function updateBrowserRoomUrl(roomId: string | null): void {
  const url = new URL(window.location.href);
  url.pathname = '/';
  if (roomId) {
    url.searchParams.set('room', roomId);
  } else {
    url.searchParams.delete('room');
  }
  window.history.replaceState({}, '', url.toString());
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }

  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'B';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Prioritize crisp, modern desktop video codecs for screen sharing (VP9 -> AV1 -> H264 -> VP8).
 */
export function preferScreenCodecs(transceiver: RTCRtpTransceiver): void {
  if (typeof RTCRtpSender === 'undefined' || !RTCRtpSender.getCapabilities) return;
  if (typeof transceiver.setCodecPreferences !== 'function') return;

  try {
    const capabilities = RTCRtpSender.getCapabilities('video');
    if (!capabilities || !capabilities.codecs?.length) return;

    const preferredOrder = ['video/vp9', 'video/av1', 'video/h264', 'video/vp8'];
    const sorted = [...capabilities.codecs].sort((a, b) => {
      const aMime = a.mimeType.toLowerCase();
      const bMime = b.mimeType.toLowerCase();
      const aIdx = preferredOrder.indexOf(aMime);
      const bIdx = preferredOrder.indexOf(bMime);
      const scoreA = aIdx === -1 ? 99 : aIdx;
      const scoreB = bIdx === -1 ? 99 : bIdx;
      if (scoreA !== scoreB) return scoreA - scoreB;

      // Prefer VP9 profile-id=0 (widely hardware accelerated) and H264 packetization-mode=1
      const aFmt = a.sdpFmtpLine || '';
      const bFmt = b.sdpFmtpLine || '';
      const aBonus = aFmt.includes('profile-id=0') || aFmt.includes('packetization-mode=1') ? -1 : 0;
      const bBonus = bFmt.includes('profile-id=0') || bFmt.includes('packetization-mode=1') ? -1 : 0;
      return aBonus - bBonus;
    });

    transceiver.setCodecPreferences(sorted);
  } catch {
    // Some browsers disallow altering codec preferences on certain transceivers
  }
}

/**
 * Applies high-clarity encoding parameters directly on an RTCRtpSender.
 * Prevents WebRTC from downscaling text into blur when bandwidth dips briefly.
 */
export async function applyScreenSenderQuality(
  sender: RTCRtpSender,
  preset: QualityPreset
): Promise<void> {
  if (!sender.track || sender.track.kind !== 'video') return;

  try {
    if ('contentHint' in sender.track) {
      sender.track.contentHint = preset.contentHint;
    }
  } catch {
    // Ignore unsupported contentHint
  }

  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }

    for (const encoding of params.encodings) {
      encoding.maxBitrate = preset.maxBitrateBps;
      encoding.maxFramerate = preset.maxFramerate;
      encoding.scaleResolutionDownBy = 1;
      // Mark screen share as high priority over background traffic
      (encoding as RTCRtpEncodingParameters & { priority?: string; networkPriority?: string }).priority = 'high';
      (encoding as RTCRtpEncodingParameters & { priority?: string; networkPriority?: string }).networkPriority = 'high';
    }

    (params as RTCRtpSendParameters & { degradationPreference?: RTCDegradationPreference }).degradationPreference =
      preset.degradationPreference;

    await sender.setParameters(params);
  } catch {
    // Retry with minimal parameter set for stricter browsers (e.g. Safari/Firefox)
    try {
      const fallbackParams = sender.getParameters();
      if (!fallbackParams.encodings || fallbackParams.encodings.length === 0) {
        fallbackParams.encodings = [{}];
      }
      fallbackParams.encodings[0].maxBitrate = preset.maxBitrateBps;
      fallbackParams.encodings[0].maxFramerate = preset.maxFramerate;
      await sender.setParameters(fallbackParams);
    } catch {
      // Browser manages bitrate internally
    }
  }
}

/**
 * Tunes SDP video bandwidth limits so Chromium starts sharing at crisp bitrate immediately
 * instead of ramping slowly from ~300 kbps.
 */
export function tuneSdpForHighQuality(sdp: string, preset: QualityPreset): string {
  const maxKbps = Math.round(preset.maxBitrateBps / 1000);
  const startKbps = Math.min(maxKbps, preset.startBitrateKbps);
  const minKbps = Math.min(startKbps, preset.id === 'eco' ? 600 : 1500);

  const lines = sdp.split('\r\n');
  const out: string[] = [];
  let inVideoSection = false;
  let wroteBandwidth = false;

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];

    if (line.startsWith('m=video')) {
      inVideoSection = true;
      wroteBandwidth = false;
      out.push(line);
      continue;
    }

    if (line.startsWith('m=')) {
      inVideoSection = false;
    }

    if (inVideoSection && line.startsWith('c=IN')) {
      out.push(line);
      // Skip existing b=AS/b=TIAS lines directly following c=IN when we write fresh ones
      if (!wroteBandwidth) {
        out.push(`b=AS:${maxKbps}`);
        out.push(`b=TIAS:${preset.maxBitrateBps}`);
        wroteBandwidth = true;
      }
      continue;
    }

    if (inVideoSection && (line.startsWith('b=AS:') || line.startsWith('b=TIAS:'))) {
      continue;
    }

    if (inVideoSection && line.startsWith('a=fmtp:')) {
      // Avoid duplicating google bitrate hints
      const cleaned = line
        .replace(/;?x-google-(min|max|start)-bitrate=\d+/g, '')
        .replace(/\s+/g, ' ');
      line = `${cleaned};x-google-min-bitrate=${minKbps};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`;
    }

    out.push(line);
  }

  return out.join('\r\n');
}

export function translateMediaError(error: unknown, kind: 'mic' | 'screen'): string {
  const err = error as { name?: string; message?: string };
  const name = err?.name || '';

  if (kind === 'screen') {
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Bạn đã hủy chọn màn hình chia sẻ.';
    }
    if (name === 'NotFoundError') {
      return 'Không tìm thấy màn hình khả dụng để chia sẻ.';
    }
    if (name === 'NotReadableError') {
      return 'Trình duyệt không thể đọc màn hình này. Hãy thử chọn cửa sổ hoặc tab khác.';
    }
    if (name === 'AbortError') {
      return 'Quá trình chia sẻ màn hình đã bị dừng.';
    }
    return 'Không thể bắt đầu chia sẻ màn hình. Hãy dùng Chrome/Edge bản mới trên PC.';
  }

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Trình duyệt đang chặn micro. Hãy cấp quyền micro ở thanh địa chỉ rồi thử lại.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Không tìm thấy micro trên thiết bị. Bạn vẫn có thể nghe và xem màn hình.';
  }
  if (name === 'NotReadableError') {
    return 'Micro đang được ứng dụng khác sử dụng.';
  }
  return 'Không thể mở micro. Bạn vẫn có thể vào phòng ở chế độ chỉ nghe.';
}

export function formatBitrateMbps(mbps: number): string {
  if (!Number.isFinite(mbps) || mbps <= 0) return '0.0 Mbps';
  if (mbps < 1) return `${Math.round(mbps * 1000)} kbps`;
  return `${mbps.toFixed(1)} Mbps`;
}
