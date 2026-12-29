import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Eye,
  EyeOff,
  HeadphoneOff,
  Maximize2,
  MicOff,
  Minimize2,
  Minus,
  Monitor,
  MonitorUp,
  Plus,
  RotateCcw,
  RotateCw,
  Scan,
} from 'lucide-react';
import {
  getQualityPreset,
  type PeerInfo,
  type QualityPresetId,
  type StreamStats,
} from '../types/room';
import { formatBitrateMbps, getInitials } from '../utils/webrtc';

interface RoomStageProps {
  self: PeerInfo | null;
  peers: PeerInfo[];
  micMuted: boolean;
  deafened: boolean;
  isSharing: boolean;
  canShareScreen: boolean;
  qualityPreset: QualityPresetId;
  localScreenStream: MediaStream | null;
  remoteScreenStreams: Record<string, MediaStream>;
  peerConnectionStates: Record<string, RTCIceConnectionState>;
  speakingLevels: Record<string, number>;
  activeWatchedPeerId: string | null;
  showStats: boolean;
  onSelectWatchedPeer: (peerId: string | null) => void;
  onRetryConnection: (peerId: string) => void;
  onStartShare: () => void;
  onStopShare: () => void;
  onCopyInvite: () => Promise<boolean>;
  getActiveStats: (peerId: string | null) => Promise<StreamStats | null>;
  isFullscreen: boolean;
  isRotated: boolean;
  onToggleFullscreen: () => void;
  onToggleRotate: () => void;
  stageRef: React.RefObject<HTMLDivElement | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}

function getTouchDistance(touches: React.TouchList): number {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

export function RoomStage({
  self,
  peers,
  micMuted,
  deafened,
  isSharing,
  canShareScreen,
  qualityPreset,
  localScreenStream,
  remoteScreenStreams,
  peerConnectionStates,
  speakingLevels,
  activeWatchedPeerId,
  showStats,
  onSelectWatchedPeer,
  onRetryConnection,
  onStartShare,
  onStopShare,
  onCopyInvite,
  getActiveStats,
  isFullscreen,
  isRotated,
  onToggleFullscreen,
  onToggleRotate,
  stageRef,
  videoRef,
}: RoomStageProps) {
  const [viewMode, setViewMode] = useState<'fit' | 'native'>('fit');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [previewSelf, setPreviewSelf] = useState(false);
  const [copied, setCopied] = useState(false);
  const [stats, setStats] = useState<StreamStats | null>(null);
  const [waitingStats, setWaitingStats] = useState<StreamStats | null>(null);
  const [needsTapPlay, setNeedsTapPlay] = useState(false);
  const [waitingSlowly, setWaitingSlowly] = useState(false);
  const [nativeSize, setNativeSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [controlsVisible, setControlsVisible] = useState(true);
  const idleTimerRef = useRef<number | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const panStartRef = useRef<{ clientX: number; clientY: number; x: number; y: number } | null>(null);
  const didPanRef = useRef(false);
  const lastTapRef = useRef<number>(0);

  const sharers = peers.filter((p) => p.isSharing);
  const watchingSelf = Boolean(isSharing && activeWatchedPeerId === self?.id);
  const watchedRemotePeer =
    !watchingSelf && activeWatchedPeerId
      ? sharers.find((p) => p.id === activeWatchedPeerId) || null
      : null;

  const effectiveRemotePeer =
    watchedRemotePeer || (!watchingSelf && sharers.length > 0 ? sharers[0] : null);

  const activeStream: MediaStream | null = watchingSelf
    ? previewSelf
      ? localScreenStream
      : null
    : effectiveRemotePeer
    ? remoteScreenStreams[effectiveRemotePeer.id] || null
    : isSharing && previewSelf
    ? localScreenStream
    : null;

  const isDisplayingVideo = Boolean(activeStream && activeStream.getVideoTracks().length > 0);
  const isShowingSelfCard = Boolean(isSharing && !effectiveRemotePeer && !previewSelf);
  const hasAnySharer = sharers.length > 0 || isSharing;

  // Attach MediaStream to <video> with explicit iOS Safari / WKWebView inline/muted DOM flags
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    setNeedsTapPlay(false);
    if (activeStream) {
      el.defaultMuted = true;
      el.muted = true;
      el.autoplay = true;
      el.playsInline = true;
      el.setAttribute('muted', '');
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      if (el.srcObject !== activeStream) {
        el.srcObject = activeStream;
      }
      el.play()
        .then(() => setNeedsTapPlay(false))
        .catch(() => setNeedsTapPlay(true));
    } else {
      el.srcObject = null;
    }
  }, [activeStream, videoRef]);

  // Poll videoWidth & real inbound bytes while waiting for the very first frame (catches iOS WKWebView stalls)
  useEffect(() => {
    if (!isDisplayingVideo || nativeSize.w > 0 || !effectiveRemotePeer) {
      setWaitingStats(null);
      setWaitingSlowly(false);
      return;
    }

    let cancelled = false;
    const startedAt = Date.now();

    const check = async () => {
      const vid = videoRef.current;
      if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
        setNativeSize({ w: vid.videoWidth, h: vid.videoHeight });
        setNeedsTapPlay(false);
        return;
      }
      if (vid && vid.paused && activeStream) {
        vid.muted = true;
        vid.play()
          .then(() => {
            if (!cancelled) setNeedsTapPlay(false);
          })
          .catch(() => {
            if (!cancelled) setNeedsTapPlay(true);
          });
      }
      if (Date.now() - startedAt > 4000 && !cancelled) {
        setWaitingSlowly(true);
      }
      try {
        const result = await getActiveStats(effectiveRemotePeer.id);
        if (!cancelled) setWaitingStats(result);
      } catch {
        // ignore transient stats error
      }
    };

    void check();
    const timer = window.setInterval(() => {
      void check();
    }, 800);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeStream, effectiveRemotePeer, getActiveStats, isDisplayingVideo, nativeSize.w, videoRef]);

  // Reset zoom and pan when switching back to fit, toggling rotation, or changing sharer
  useEffect(() => {
    setViewMode('fit');
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setNativeSize({ w: 0, h: 0 });
  }, [effectiveRemotePeer?.id, watchingSelf]);

  useEffect(() => {
    if (zoom <= 1.01) {
      setPan({ x: 0, y: 0 });
    }
  }, [zoom, isRotated]);

  // Poll real WebRTC stats only when toggled on
  useEffect(() => {
    if (!showStats || !hasAnySharer) {
      setStats(null);
      return;
    }

    const targetId = watchingSelf || !effectiveRemotePeer ? self?.id || null : effectiveRemotePeer.id;
    let cancelled = false;

    const tick = async () => {
      try {
        const result = await getActiveStats(targetId);
        if (!cancelled) setStats(result);
      } catch {
        // ignore transient stats error
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 1000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [effectiveRemotePeer, getActiveStats, hasAnySharer, self?.id, showStats, watchingSelf]);

  const scheduleHideControls = () => {
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3200);
  };

  const handleMouseMove = () => {
    setControlsVisible(true);
    scheduleHideControls();
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      pinchStartRef.current = {
        dist: getTouchDistance(e.touches),
        zoom,
      };
      panStartRef.current = null;
      didPanRef.current = true;
    } else if (e.touches.length === 1 && isRotated && zoom > 1.05) {
      panStartRef.current = {
        clientX: e.touches[0].clientX,
        clientY: e.touches[0].clientY,
        x: pan.x,
        y: pan.y,
      };
      didPanRef.current = false;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartRef.current) {
      const dist = getTouchDistance(e.touches);
      if (pinchStartRef.current.dist > 10) {
        const scale = dist / pinchStartRef.current.dist;
        const nextZoom = Math.min(4, Math.max(1, pinchStartRef.current.zoom * scale));
        setZoom(Number(nextZoom.toFixed(2)));
        setControlsVisible(true);
        scheduleHideControls();
      }
      return;
    }
    if (e.touches.length === 1 && isRotated && zoom > 1.05 && panStartRef.current) {
      const dxScreen = e.touches[0].clientX - panStartRef.current.clientX;
      const dyScreen = e.touches[0].clientY - panStartRef.current.clientY;
      if (Math.hypot(dxScreen, dyScreen) > 5) {
        didPanRef.current = true;
      }
      // Map screen drag deltas into 90-degree clockwise rotated local axes
      const maxPanX = (window.innerHeight * (zoom - 1)) / 2;
      const maxPanY = (window.innerWidth * (zoom - 1)) / 2;
      const nextX = Math.max(-maxPanX, Math.min(maxPanX, panStartRef.current.x + dyScreen));
      const nextY = Math.max(-maxPanY, Math.min(maxPanY, panStartRef.current.y - dxScreen));
      setPan({ x: nextX, y: nextY });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchStartRef.current = null;
    }
    if (e.touches.length === 0) {
      panStartRef.current = null;
    }
    if (e.touches.length === 0 && e.changedTouches.length === 1 && !didPanRef.current) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        // Double tap toggles crisp 2x zoom on phone
        setZoom((curr) => (curr > 1.1 ? 1 : 2));
        setControlsVisible(true);
        scheduleHideControls();
        lastTapRef.current = 0;
      } else {
        lastTapRef.current = now;
        setControlsVisible((v) => {
          const next = !v;
          if (next) scheduleHideControls();
          return next;
        });
      }
    }
    if (e.touches.length === 0) {
      didPanRef.current = false;
    }
  };

  useEffect(() => {
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await onCopyInvite();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const presetMeta = getQualityPreset(
    effectiveRemotePeer ? effectiveRemotePeer.qualityPreset : qualityPreset
  );

  // Empty Stage: Voice room with clean speaking avatars + context-aware primary action
  if (!hasAnySharer) {
    const allParticipants = [
      ...(self
        ? [{ info: self, isSelf: true, muted: micMuted, deaf: deafened, level: speakingLevels.self || 0 }]
        : []),
      ...peers.map((p) => ({
        info: p,
        isSelf: false,
        muted: p.micMuted,
        deaf: p.deafened,
        level: speakingLevels[p.id] || 0,
      })),
    ];

    return (
      <div
        ref={stageRef}
        className="relative flex flex-1 flex-col items-center justify-center overflow-y-auto bg-[#0A0B0E] px-6 py-8"
      >
        <div className="mb-8 flex flex-wrap items-center justify-center gap-5 sm:mb-10 sm:gap-8">
          {allParticipants.map(({ info, isSelf, muted, deaf, level }) => {
            const active = !muted && !deaf && level > 0.08;
            return (
              <div key={info.id} className="flex w-20 flex-col items-center gap-2 sm:w-24 sm:gap-2.5">
                <div
                  className="relative flex h-16 w-16 items-center justify-center rounded-full text-lg font-semibold text-white transition-all duration-100 sm:h-20 sm:w-20 sm:text-xl"
                  style={{
                    backgroundColor: info.color,
                    boxShadow: active
                      ? `0 0 0 3px #0A0B0E, 0 0 0 6px #22C55E`
                      : `0 0 0 1px rgba(255,255,255,0.12)`,
                    transform: active ? `scale(${1 + level * 0.05})` : 'scale(1)',
                  }}
                >
                  {getInitials(info.name)}
                  {(muted || deaf) && (
                    <span className="absolute -right-0.5 -bottom-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#0A0B0E] bg-[#22252E] text-[#F87171]">
                      {deaf ? (
                        <HeadphoneOff className="h-3 w-3" />
                      ) : (
                        <MicOff className="h-3 w-3" />
                      )}
                    </span>
                  )}
                </div>
                <span className="max-w-full truncate text-xs font-medium text-[#E5E7EB] sm:text-sm">
                  {info.name}
                  {isSelf ? ' (bạn)' : ''}
                </span>
              </div>
            );
          })}
        </div>

        <div className="max-w-md text-center">
          <h2 className="font-display text-lg font-semibold text-[#F4F5F7] text-balance sm:text-xl">
            {!canShareScreen
              ? peers.length === 0
                ? 'Đã vào phòng — chờ bạn bè cùng tham gia'
                : 'Đang chờ bạn bè trên PC chia sẻ màn hình'
              : peers.length === 0
              ? 'Gửi đường link để bạn bè vào phòng'
              : 'Chưa có ai chia sẻ màn hình'}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#8D93A1]">
            {!canShareScreen
              ? 'Trên điện thoại bạn có thể nghe, nói, phóng to bằng 2 ngón tay và xoay ngang để xem toàn màn hình sắc nét.'
              : peers.length === 0
              ? 'Khi chia sẻ màn hình, hãy tích chọn "Chia sẻ âm thanh" nếu bạn muốn bạn bè nghe cả tiếng game hoặc video.'
              : 'Bấm chia sẻ màn hình PC của bạn với độ phân giải gốc để mọi người cùng xem sắc nét.'}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {canShareScreen && (
              <button
                type="button"
                onClick={onStartShare}
                className="flex h-11 items-center gap-2 rounded-lg bg-[#4F7CFF] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#648EFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7CFF] whitespace-nowrap"
              >
                <MonitorUp className="h-4 w-4" />
                <span>Chia sẻ màn hình</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleCopy()}
              className={`flex h-11 items-center gap-2 rounded-lg px-5 text-sm font-medium transition-colors whitespace-nowrap ${
                canShareScreen
                  ? 'border border-white/[0.12] bg-[#17191F] text-[#E5E7EB] hover:bg-[#20232B]'
                  : 'bg-[#4F7CFF] text-white hover:bg-[#648EFF]'
              }`}
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-[#22C55E]" />
                  <span>Đã sao chép link</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>Sao chép link mời</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={stageRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setControlsVisible(false)}
      className="relative flex min-h-0 flex-1 flex-col bg-[#060709]"
    >
      {/* Multi-sharer switcher strip when > 1 stream is available */}
      {(sharers.length > 1 || (isSharing && sharers.length >= 1)) && (
        <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-white/[0.08] bg-[#101217] px-3 py-2 sm:px-4">
          {sharers.map((sharer) => {
            const selected = !watchingSelf && effectiveRemotePeer?.id === sharer.id;
            return (
              <button
                key={sharer.id}
                type="button"
                onClick={() => {
                  setPreviewSelf(false);
                  onSelectWatchedPeer(sharer.id);
                }}
                className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  selected
                    ? 'bg-[#4F7CFF] text-white'
                    : 'bg-white/[0.06] text-[#C9CDD6] hover:bg-white/[0.12]'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>{sharer.name}</span>
              </button>
            );
          })}
          {isSharing && self && (
            <button
              type="button"
              onClick={() => onSelectWatchedPeer(self.id)}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                watchingSelf
                  ? 'bg-[#4F7CFF] text-white'
                  : 'bg-white/[0.06] text-[#C9CDD6] hover:bg-white/[0.12]'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              <span>Màn hình của bạn</span>
            </button>
          )}
        </div>
      )}

      {/* Main viewport with pinch-to-zoom & double-tap zoom support */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        {isShowingSelfCard ? (
          <div className="flex max-w-md flex-col items-center px-6 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.1] bg-[#17191F] text-[#4F7CFF]">
              <MonitorUp className="h-7 w-7" />
            </div>
            <h2 className="font-display text-xl font-semibold text-[#F4F5F7]">
              Bạn đang chia sẻ màn hình
            </h2>
            <p className="mt-2 text-sm text-[#8D93A1]">
              Đang truyền ở chế độ {presetMeta.label}. Ảnh xem trước được tạm ẩn để tránh bị lặp gương vô hạn.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setPreviewSelf(true)}
                className="flex h-10 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#17191F] px-4 text-sm font-medium text-[#E5E7EB] transition-colors hover:bg-[#22252E] whitespace-nowrap"
              >
                <Eye className="h-4 w-4" />
                <span>Xem trước</span>
              </button>
              <button
                type="button"
                onClick={onStopShare}
                className="flex h-10 items-center gap-2 rounded-lg bg-[#EF4444]/15 px-4 text-sm font-medium text-[#FCA5A5] transition-colors hover:bg-[#EF4444]/25 whitespace-nowrap"
              >
                <span>Dừng chia sẻ</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onDoubleClick={onToggleFullscreen}
            className={
              isRotated
                ? 'fixed inset-0 z-50 overflow-hidden bg-black touch-none'
                : `studio-scroll flex h-full w-full ${
                    viewMode === 'native' || zoom > 1
                      ? 'items-start justify-start overflow-auto touch-pan-x touch-pan-y'
                      : 'items-center justify-center overflow-hidden touch-pinch-zoom'
                  }`
            }
          >
            {isDisplayingVideo ? (
              <div
                style={
                  isRotated
                    ? {
                        position: 'absolute',
                        top: '50%',
                        left: '50%',
                        width: '100dvh',
                        height: '100dvw',
                        transform: 'translate(-50%, -50%) rotate(90deg)',
                      }
                    : undefined
                }
                className={
                  isRotated
                    ? 'flex items-center justify-center overflow-hidden bg-black'
                    : 'relative flex h-full w-full items-center justify-center'
                }
              >
                <video
                  key={activeStream?.id || 'empty'}
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  onLoadedMetadata={(e) => {
                    const vid = e.currentTarget;
                    if (vid.videoWidth && vid.videoHeight) {
                      setNativeSize({ w: vid.videoWidth, h: vid.videoHeight });
                    }
                    vid.play().then(() => setNeedsTapPlay(false)).catch(() => setNeedsTapPlay(true));
                  }}
                  onLoadedData={(e) => {
                    const vid = e.currentTarget;
                    if (vid.videoWidth && vid.videoHeight) {
                      setNativeSize({ w: vid.videoWidth, h: vid.videoHeight });
                    }
                  }}
                  onCanPlay={(e) => {
                    const vid = e.currentTarget;
                    if (vid.videoWidth && vid.videoHeight) {
                      setNativeSize({ w: vid.videoWidth, h: vid.videoHeight });
                    }
                    vid.play().then(() => setNeedsTapPlay(false)).catch(() => setNeedsTapPlay(true));
                  }}
                  onPlaying={(e) => {
                    const vid = e.currentTarget;
                    setNeedsTapPlay(false);
                    if (vid.videoWidth && vid.videoHeight) {
                      setNativeSize({ w: vid.videoWidth, h: vid.videoHeight });
                    }
                  }}
                  onResize={(e) => {
                    const vid = e.currentTarget;
                    if (vid.videoWidth && vid.videoHeight) {
                      setNativeSize({ w: vid.videoWidth, h: vid.videoHeight });
                    }
                  }}
                  style={
                    isRotated
                      ? {
                          width: '100%',
                          height: '100%',
                          objectFit: 'contain',
                          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                          transformOrigin: 'center center',
                        }
                      : viewMode === 'native' && nativeSize.w > 0
                      ? {
                          width: `${Math.round(nativeSize.w * zoom)}px`,
                          height: `${Math.round(nativeSize.h * zoom)}px`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                        }
                      : zoom > 1
                      ? {
                          width: `${Math.round(zoom * 100)}%`,
                          height: 'auto',
                          maxWidth: 'none',
                        }
                      : undefined
                  }
                  className={`block bg-black ${
                    isRotated
                      ? ''
                      : viewMode === 'fit' && zoom === 1
                      ? 'h-full w-full object-contain'
                      : 'shrink-0'
                  }`}
                />
                {isRotated && (
                  <div
                    onTouchStart={(e) => e.stopPropagation()}
                    onTouchMove={(e) => e.stopPropagation()}
                    onTouchEnd={(e) => e.stopPropagation()}
                    className={`absolute top-3 right-3 flex items-center gap-1 rounded-lg border border-white/[0.14] bg-[#101217]/88 p-1 backdrop-blur-md transition-opacity duration-200 ${
                      controlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))))}
                      aria-label="Thu nhỏ"
                      className="flex h-8 w-8 items-center justify-center rounded-md text-[#E5E7EB] hover:bg-white/[0.1]"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-10 text-center font-mono text-[11px] text-[#E5E7EB] tabular-nums">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))))}
                      aria-label="Phóng to"
                      className="flex h-8 w-8 items-center justify-center rounded-md text-[#E5E7EB] hover:bg-white/[0.1]"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    <div className="mx-0.5 h-4 w-px bg-white/[0.14]" />
                    <button
                      type="button"
                      onClick={onToggleRotate}
                      title="Thoát chế độ xoay ngang"
                      className="flex h-8 items-center gap-1.5 rounded-md bg-[#4F7CFF] px-2.5 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Thoát</span>
                    </button>
                  </div>
                )}
                {nativeSize.w === 0 && effectiveRemotePeer && (
                  <div className="pointer-events-auto absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#060709]/85 px-6 text-center">
                    <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-[#4F7CFF]" />
                    <p className="text-sm font-medium text-[#E5E7EB]">
                      Đang chờ khung hình đầu tiên từ {effectiveRemotePeer.name}...
                    </p>
                    <p className="max-w-xs text-xs text-[#8D93A1]">
                      Trạng thái:{' '}
                      <span className="font-mono text-[#C9CDD6]">
                        {peerConnectionStates[effectiveRemotePeer.id] || 'checking'}
                      </span>
                      {waitingStats && (
                        <>
                          {' · '}
                          <span className="font-mono text-[#C9CDD6]">
                            {Math.round((waitingStats.bytesTransferred || 0) / 1024)} KB
                          </span>
                          {waitingStats.codec && waitingStats.codec !== 'AUTO' ? (
                            <span className="font-mono text-[#C9CDD6]"> · {waitingStats.codec}</span>
                          ) : null}
                          {waitingStats.isRelay ? (
                            <span className="font-mono text-[#C9CDD6]"> · TURN</span>
                          ) : null}
                        </>
                      )}
                    </p>
                    {waitingSlowly && (
                      <p className="max-w-xs text-xs leading-relaxed text-[#9DA3AF]">
                        Nếu đang mở trong Zalo, hãy bấm dấu <strong className="text-[#F4F5F7]">•••</strong> ở góc trên → chọn <strong className="text-[#F4F5F7]">Mở bằng Safari</strong> để xem màn hình mượt hơn.
                      </p>
                    )}
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                      {needsTapPlay && (
                        <button
                          type="button"
                          onClick={() => {
                            const vid = videoRef.current;
                            if (!vid) return;
                            vid.muted = true;
                            vid.play()
                              .then(() => {
                                setNeedsTapPlay(false);
                                if (vid.videoWidth && vid.videoHeight) {
                                  setNativeSize({ w: vid.videoWidth, h: vid.videoHeight });
                                }
                              })
                              .catch(() => {});
                          }}
                          className="rounded-lg bg-[#4F7CFF] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#648EFF]"
                        >
                          Chạm để phát hình
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRetryConnection(effectiveRemotePeer.id)}
                        className="rounded-lg border border-white/[0.14] bg-[#17191F] px-4 py-2 text-xs font-medium text-[#F4F5F7] transition-colors hover:bg-[#232732]"
                      >
                        Thử kết nối lại
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              (() => {
                const remoteId = effectiveRemotePeer?.id || '';
                const iceState = remoteId ? peerConnectionStates[remoteId] : undefined;
                const isFailed = iceState === 'failed' || iceState === 'disconnected';
                return (
                  <div className="flex max-w-sm flex-col items-center gap-3 px-6 text-center">
                    {!isFailed && (
                      <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-[#4F7CFF]" />
                    )}
                    <p className="text-sm font-medium text-[#E5E7EB]">
                      {isFailed
                        ? `Chưa nối được hình ảnh trực tiếp từ ${effectiveRemotePeer?.name || 'bạn bè'}`
                        : `Đang nhận tín hiệu màn hình sắc nét từ ${effectiveRemotePeer?.name || 'bạn bè'}...`}
                    </p>
                    {isFailed && (
                      <p className="text-xs leading-relaxed text-[#8D93A1]">
                        Nếu điện thoại đang dùng 4G/5G khác mạng WiFi với máy tính, một số nhà mạng có thể chặn kết nối trực tiếp. Hãy thử kết nối lại hoặc bật cùng mạng WiFi.
                      </p>
                    )}
                    {remoteId && (
                      <button
                        type="button"
                        onClick={() => onRetryConnection(remoteId)}
                        className="mt-1 rounded-lg border border-white/[0.14] bg-[#17191F] px-4 py-2 text-xs font-medium text-[#F4F5F7] transition-colors hover:bg-[#232732]"
                      >
                        Thử kết nối lại
                      </button>
                    )}
                  </div>
                );
              })()
            )}
          </div>
        )}

        {/* Top floating stream bar (tap stage on mobile to toggle) */}
        {(effectiveRemotePeer || (isSharing && previewSelf)) && (
          <div
            className={`pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-start justify-between gap-2 bg-gradient-to-b from-black/80 via-black/35 to-transparent px-3 py-2.5 transition-opacity duration-200 sm:gap-3 sm:px-4 sm:py-3 ${
              controlsVisible || showStats ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="pointer-events-auto flex min-w-0 items-center gap-1.5 text-xs text-[#F4F5F7] sm:gap-2">
              <span className="max-w-[140px] truncate font-medium sm:max-w-none">
                {watchingSelf || (!effectiveRemotePeer && isSharing)
                  ? 'Màn hình của bạn'
                  : effectiveRemotePeer?.name}
              </span>
              <span aria-hidden="true" className="text-white/35">
                ·
              </span>
              <span className="hidden text-[#C9CDD6] sm:inline">{presetMeta.shortLabel}</span>
              {nativeSize.w > 0 && (
                <>
                  <span aria-hidden="true" className="hidden text-white/35 sm:inline">
                    ·
                  </span>
                  <span className="font-mono text-[#C9CDD6] tabular-nums">
                    {nativeSize.w}×{nativeSize.h}
                  </span>
                </>
              )}
            </div>

            {/* Viewer sharpness controls */}
            {isDisplayingVideo && (
              <div className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-white/[0.12] bg-[#101217]/90 p-1 backdrop-blur-sm sm:gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('fit');
                    setZoom(1);
                  }}
                  className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap sm:px-2.5 ${
                    viewMode === 'fit' && zoom === 1
                      ? 'bg-[#4F7CFF] text-white'
                      : 'text-[#C9CDD6] hover:bg-white/[0.08]'
                  }`}
                >
                  Vừa
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('native');
                    setZoom(1);
                  }}
                  title="Xem đúng từng pixel gốc, không co giãn"
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap sm:px-2.5 ${
                    viewMode === 'native'
                      ? 'bg-[#4F7CFF] text-white'
                      : 'text-[#C9CDD6] hover:bg-white/[0.08]'
                  }`}
                >
                  <Scan className="h-3.5 w-3.5" />
                  <span>1:1</span>
                  <span className="hidden sm:inline">Gốc</span>
                </button>
                <div className="mx-0.5 hidden h-4 w-px bg-white/[0.12] sm:block" />
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))))}
                  aria-label="Thu nhỏ"
                  className="hidden h-7 w-7 items-center justify-center rounded-md text-[#C9CDD6] transition-colors hover:bg-white/[0.08] sm:flex"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="hidden w-10 text-center font-mono text-[11px] text-[#E5E7EB] tabular-nums sm:inline">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))))}
                  aria-label="Phóng to"
                  className="hidden h-7 w-7 items-center justify-center rounded-md text-[#C9CDD6] transition-colors hover:bg-white/[0.08] sm:flex"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>

                {isSharing && (watchingSelf || !effectiveRemotePeer) && previewSelf && (
                  <>
                    <div className="mx-0.5 h-4 w-px bg-white/[0.12]" />
                    <button
                      type="button"
                      onClick={() => setPreviewSelf(false)}
                      title="Ẩn xem trước"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-[#C9CDD6] transition-colors hover:bg-white/[0.08]"
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}

                <div className="mx-0.5 h-4 w-px bg-white/[0.12]" />
                <button
                  type="button"
                  onClick={onToggleRotate}
                  title={isRotated ? 'Quay về dọc' : 'Xoay ngang toàn màn hình'}
                  aria-label={isRotated ? 'Quay về dọc' : 'Xoay ngang toàn màn hình'}
                  className={`flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    isRotated
                      ? 'bg-[#4F7CFF] text-white'
                      : 'text-[#C9CDD6] hover:bg-white/[0.08]'
                  }`}
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span className="sm:hidden">Xoay</span>
                </button>
                <div className="mx-0.5 h-4 w-px bg-white/[0.12]" />
                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  title={isFullscreen || isRotated ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                  aria-label={isFullscreen || isRotated ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-[#C9CDD6] transition-colors hover:bg-white/[0.08]"
                >
                  {isFullscreen || isRotated ? (
                    <Minimize2 className="h-3.5 w-3.5" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Real WebRTC Stream Stats Overlay */}
        {showStats && stats && (
          <div className="absolute bottom-3 left-3 rounded-xl border border-white/[0.12] bg-[#0E0F12]/92 px-3 py-2 font-mono text-[11px] text-[#E5E7EB] backdrop-blur-md sm:bottom-4 sm:left-4 sm:px-3.5 sm:py-2.5 sm:text-xs">
            <div className="mb-1.5 flex items-center gap-1.5 font-sans text-[11px] font-medium text-[#9DA3AF]">
              <Activity className="h-3.5 w-3.5 text-[#4F7CFF]" />
              <span>
                {stats.direction === 'outbound' ? 'Thông số phát trực tiếp' : 'Thông số nhận trực tiếp'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums sm:gap-x-5">
              <div className="text-[#858B97]">Độ phân giải</div>
              <div className="text-right">
                {stats.width > 0 ? `${stats.width}×${stats.height}` : '—'}
              </div>
              <div className="text-[#858B97]">Khung hình</div>
              <div className="text-right">{stats.fps > 0 ? `${stats.fps} fps` : '—'}</div>
              <div className="text-[#858B97]">Băng thông</div>
              <div className="text-right">{formatBitrateMbps(stats.bitrateMbps)}</div>
              <div className="text-[#858B97]">Bộ mã hóa</div>
              <div className="text-right">{stats.codec}</div>
              {stats.rttMs !== null && (
                <>
                  <div className="text-[#858B97]">Độ trễ</div>
                  <div className="text-right">{stats.rttMs} ms</div>
                </>
              )}
              {stats.packetLossPct !== null && (
                <>
                  <div className="text-[#858B97]">Mất gói</div>
                  <div className="text-right">{stats.packetLossPct.toFixed(1)}%</div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
