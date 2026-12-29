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

  // Skip aggressive reordering on WebKit/iOS Safari so hardware H.264 + RTX negotiate cleanly
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isSafariLike = /Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua);
  if (isSafariLike) return;

  try {
    const capabilities = RTCRtpSender.getCapabilities('video');
    if (!capabilities || !capabilities.codecs?.length) return;

    // Prioritize H.264 & VP9 for universal hardware decoding across PC + mobile phones
    const isAuxCodec = (mime: string) =>
      mime === 'video/rtx' || mime === 'video/red' || mime === 'video/ulpfec' || mime === 'video/flexfec-03';

    const preferredOrder = ['video/h264', 'video/vp8', 'video/vp9', 'video/av1'];
    const mediaCodecs = capabilities.codecs
      .filter((c) => !isAuxCodec(c.mimeType.toLowerCase()))
      .sort((a, b) => {
        const aMime = a.mimeType.toLowerCase();
        const bMime = b.mimeType.toLowerCase();
        const aIdx = preferredOrder.indexOf(aMime);
        const bIdx = preferredOrder.indexOf(bMime);
        const scoreA = aIdx === -1 ? 99 : aIdx;
        const scoreB = bIdx === -1 ? 99 : bIdx;
        if (scoreA !== scoreB) return scoreA - scoreB;

        const fmtRank = (mime: string, fmt: string) => {
          if (mime === 'video/h264') {
            const lower = fmt.toLowerCase();
            const pm1 = lower.includes('packetization-mode=1');
            if (pm1 && lower.includes('profile-level-id=42e01f')) return 0;
            if (pm1 && lower.includes('profile-level-id=42001f')) return 1;
            if (pm1 && lower.includes('profile-level-id=4d')) return 2;
            if (pm1 && lower.includes('profile-level-id=64')) return 3;
            if (pm1) return 4;
            return 5;
          }
          return fmt.includes('profile-id=0') ? 0 : 1;
        };
        return fmtRank(aMime, a.sdpFmtpLine || '') - fmtRank(bMime, b.sdpFmtpLine || '');
      });

    const auxCodecs = capabilities.codecs.filter((c) => isAuxCodec(c.mimeType.toLowerCase()));
    transceiver.setCodecPreferences([...mediaCodecs, ...auxCodecs]);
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
  preset: QualityPreset,
  isRelay = false
): Promise<void> {
  if (!sender.track || sender.track.kind !== 'video') return;

  try {
    if ('contentHint' in sender.track) {
      sender.track.contentHint = preset.contentHint;
    }
  } catch {
    // Ignore unsupported contentHint
  }

  // Over TURN relay (4G/5G), keep bitrate & resolution smooth so the first keyframe lands immediately
  // and conserve monthly relay quota; direct WiFi/LAN keeps full preset sharpness untouched.
  const effectiveMaxBitrate = isRelay
    ? Math.min(preset.maxBitrateBps, 2_500_000)
    : preset.maxBitrateBps;
  const effectiveMaxFramerate = isRelay
    ? Math.min(preset.maxFramerate, 30)
    : preset.maxFramerate;
  const effectiveScaleDown = isRelay ? 1.5 : 1;
  const effectiveDegradation: RTCDegradationPreference = isRelay
    ? 'balanced'
    : preset.degradationPreference;

  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }

    for (const encoding of params.encodings) {
      encoding.maxBitrate = effectiveMaxBitrate;
      encoding.maxFramerate = effectiveMaxFramerate;
      encoding.scaleResolutionDownBy = effectiveScaleDown;
      (encoding as RTCRtpEncodingParameters & { priority?: string; networkPriority?: string }).priority = 'high';
      (encoding as RTCRtpEncodingParameters & { priority?: string; networkPriority?: string }).networkPriority = 'high';
    }

    (params as RTCRtpSendParameters & { degradationPreference?: RTCDegradationPreference }).degradationPreference =
      effectiveDegradation;

    await sender.setParameters(params);
  } catch {
    try {
      const fallbackParams = sender.getParameters();
      if (!fallbackParams.encodings || fallbackParams.encodings.length === 0) {
        fallbackParams.encodings = [{}];
      }
      fallbackParams.encodings[0].maxBitrate = effectiveMaxBitrate;
      fallbackParams.encodings[0].maxFramerate = effectiveMaxFramerate;
      await sender.setParameters(fallbackParams);
    } catch {
      // Browser manages bitrate internally
    }
  }
}

/**
 * Safely tunes SDP video bandwidth limits for crisp screen sharing across both PC and mobile.
 * Uses a fast-start bitrate (no forced minimum) so keyframes land immediately on 4G/TURN,
 * and ramps up to full max bitrate on fast WiFi/LAN connections.
 */
export function tuneSdpForHighQuality(sdp: string, preset: QualityPreset): string {
  const maxKbps = Math.round(preset.maxBitrateBps / 1000);
  const startKbps = Math.min(maxKbps, preset.id === 'eco' ? 800 : 1200);

  const lines = sdp.split('\r\n');
  const mediaPayloadTypes = new Set<string>();
  let scanningVideo = false;

  // First pass: collect only primary video codec payload types (skip rtx/red/ulpfec)
  for (const line of lines) {
    if (line.startsWith('m=video')) {
      scanningVideo = true;
      continue;
    }
    if (line.startsWith('m=')) {
      scanningVideo = false;
      continue;
    }
    if (scanningVideo && line.startsWith('a=rtpmap:')) {
      const match = line.match(/^a=rtpmap:(\d+)\s+([a-zA-Z0-9_-]+)\//);
      if (match) {
        const pt = match[1];
        const codecName = match[2].toLowerCase();
        if (codecName === 'vp9' || codecName === 'vp8' || codecName === 'h264' || codecName === 'av1') {
          mediaPayloadTypes.add(pt);
        }
      }
    }
  }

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
      if (!wroteBandwidth) {
        out.push(`b=AS:${maxKbps}`);
        wroteBandwidth = true;
      }
      continue;
    }

    if (inVideoSection && line.startsWith('b=AS:')) {
      continue;
    }

    if (inVideoSection && line.startsWith('a=fmtp:')) {
      const ptMatch = line.match(/^a=fmtp:(\d+)\s+/);
      const pt = ptMatch ? ptMatch[1] : '';
      const isRtxLine = line.includes('apt=');
      if (pt && mediaPayloadTypes.has(pt) && !isRtxLine) {
        const cleaned = line
          .replace(/;?x-google-(min|max|start)-bitrate=\d+/g, '')
          .replace(/\s+/g, ' ');
        line = `${cleaned};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`;
      }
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
