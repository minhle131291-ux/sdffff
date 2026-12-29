import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Users, Volume2 } from 'lucide-react';
import { AudioSettingsModal } from './components/AudioSettingsModal';
import { ControlDock } from './components/ControlDock';
import { LobbyView } from './components/LobbyView';
import { ParticipantsRail } from './components/ParticipantsRail';
import { RemoteAudioPlayer } from './components/RemoteAudioPlayer';
import { RoomStage } from './components/RoomStage';
import { useRoomConnection } from './hooks/useRoomConnection';
import {
  buildInviteLink,
  copyTextToClipboard,
  getRoomCodeFromLocation,
  updateBrowserRoomUrl,
} from './utils/webrtc';

const NAME_STORAGE_KEY = 'ronet_display_name_v1';

function loadSavedName(): string {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function detectCanShareScreen(): boolean {
  if (typeof navigator === 'undefined') return false;
  return typeof navigator.mediaDevices?.getDisplayMedia === 'function';
}

export default function App() {
  const [initialRoomCode, setInitialRoomCode] = useState<string | null>(() =>
    getRoomCodeFromLocation()
  );
  const [savedName, setSavedName] = useState<string>(() => loadSavedName());
  const [canShareScreen] = useState<boolean>(() => detectCanShareScreen());
  const [railOpen, setRailOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [audioModalOpen, setAudioModalOpen] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [copiedHeader, setCopiedHeader] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isRotated, setIsRotated] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [audioUnlockCount, setAudioUnlockCount] = useState(0);
  const [localToast, setLocalToast] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const room = useRoomConnection();

  const flashToast = useCallback((text: string) => {
    setLocalToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setLocalToast(null);
    }, 2600);
  }, []);

  const handleAutoplayBlocked = useCallback(() => {
    setAudioBlocked(true);
  }, []);

  const handleUnlockAudio = useCallback(() => {
    setAudioBlocked(false);
    setAudioUnlockCount((c) => c + 1);
    videoRef.current?.play().catch(() => {});
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (!active) {
        const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void };
        try {
          orientation?.unlock?.();
        } catch {
          // ignore
        }
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  // Automatically clear CSS rotation if browser natively rotates to landscape
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth > window.innerHeight) {
        setIsRotated(false);
      }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  // Sync iOS Safari native video fullscreen end event
  useEffect(() => {
    const videoEl = videoRef.current as (HTMLVideoElement & {
      addEventListener: (name: string, fn: () => void) => void;
      removeEventListener: (name: string, fn: () => void) => void;
    }) | null;
    if (!videoEl) return;

    const onEnter = () => setIsFullscreen(true);
    const onExit = () => setIsFullscreen(false);
    videoEl.addEventListener('webkitbeginfullscreen', onEnter);
    videoEl.addEventListener('webkitendfullscreen', onExit);
    return () => {
      videoEl.removeEventListener('webkitbeginfullscreen', onEnter);
      videoEl.removeEventListener('webkitendfullscreen', onExit);
    };
  });

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const handleJoinRoom = async (targetRoomId: string, name: string, startMuted: boolean) => {
    setSavedName(name);
    setAudioBlocked(false);
    setAudioUnlockCount((c) => c + 1);
    try {
      localStorage.setItem(NAME_STORAGE_KEY, name);
    } catch {
      // ignore storage errors
    }
    updateBrowserRoomUrl(targetRoomId);
    setInitialRoomCode(targetRoomId);
    await room.joinRoom(targetRoomId, name, startMuted);
  };

  const handleLeaveRoom = () => {
    room.leaveRoom();
    updateBrowserRoomUrl(null);
    setInitialRoomCode(null);
    setShowStats(false);
    setAudioBlocked(false);
    setIsRotated(false);
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleCopyInvite = useCallback(async (): Promise<boolean> => {
    if (!room.roomId) return false;
    const link = buildInviteLink(room.roomId);
    const ok = await copyTextToClipboard(link);
    if (ok) {
      setCopiedHeader(true);
      flashToast('Đã sao chép đường link mời bạn bè.');
      window.setTimeout(() => setCopiedHeader(false), 2000);
    } else {
      flashToast('Không thể tự sao chép. Hãy chọn link ở thanh thành viên.');
    }
    return ok;
  }, [flashToast, room.roomId]);

  const handleToggleRotate = useCallback(() => {
    setIsRotated((v) => !v);
  }, []);

  const handleToggleFullscreen = () => {
    if (isRotated) {
      setIsRotated(false);
      return;
    }

    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }

    const stageEl = stageRef.current;
    const isIOS =
      typeof navigator !== 'undefined' &&
      (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

    // On iOS (Safari & Zalo/WKWebView), native fullscreen ignores landscape auto-rotation.
    // Use our crisp 90-degree rotated full-viewport overlay when in portrait.
    if (isIOS) {
      if (window.innerHeight >= window.innerWidth) {
        setIsRotated(true);
      } else {
        const videoEl = videoRef.current as (HTMLVideoElement & {
          webkitEnterFullscreen?: () => void;
        }) | null;
        if (videoEl && typeof videoEl.webkitEnterFullscreen === 'function') {
          try {
            videoEl.webkitEnterFullscreen();
            return;
          } catch {
            // fall through
          }
        }
        setIsRotated(true);
      }
      return;
    }

    // Prefer native container fullscreen (desktop + Android Chrome) with auto-landscape lock
    if (stageEl && typeof stageEl.requestFullscreen === 'function') {
      stageEl
        .requestFullscreen()
        .then(() => {
          const orientation = screen.orientation as ScreenOrientation & {
            lock?: (mode: string) => Promise<void>;
          };
          if (orientation && typeof orientation.lock === 'function') {
            orientation.lock('landscape').catch(() => {
              // Desktop or browsers rejecting orientation lock ignore silently
            });
          }
        })
        .catch(() => {
          setIsRotated(window.innerHeight > window.innerWidth);
        });
      return;
    }

    setIsRotated(true);
  };

  const inRoom = room.phase === 'connected' || room.phase === 'reconnecting' || room.phase === 'connecting';

  if (!inRoom || !room.roomId) {
    return (
      <LobbyView
        initialRoomCode={initialRoomCode}
        defaultName={savedName}
        onJoin={handleJoinRoom}
        errorMessage={room.errorMessage}
      />
    );
  }

  const totalCount = (room.self ? 1 : 0) + room.peers.length;
  const hasAnySharer = room.isSharing || room.peers.some((p) => p.isSharing);
  const activeToast = localToast || room.noticeMessage;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#0E0F12] text-[#F4F5F7]">
      {/* Hidden audio sinks for remote voice & shared PC system audio */}
      {Object.entries(room.remoteMicStreams).map(([peerId, stream]) => (
        <RemoteAudioPlayer
          key={`mic-${peerId}`}
          stream={stream}
          volume={room.peerVolumes[peerId] ?? 1}
          muted={room.deafened}
          outputDeviceId={room.audioSettings.outputDeviceId}
          unlockTrigger={audioUnlockCount}
          onAutoplayBlocked={handleAutoplayBlocked}
        />
      ))}
      {Object.entries(room.remoteScreenAudioStreams).map(([peerId, stream]) => (
        <RemoteAudioPlayer
          key={`screen-audio-${peerId}`}
          stream={stream}
          volume={room.screenVolumes[peerId] ?? 0.85}
          muted={room.deafened}
          outputDeviceId={room.audioSettings.outputDeviceId}
          unlockTrigger={audioUnlockCount}
          onAutoplayBlocked={handleAutoplayBlocked}
        />
      ))}

      {/* Clean single-row room top bar */}
      <header className="flex min-h-[56px] shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#14161B] px-4 pt-[env(safe-area-inset-top)] sm:px-5">
        <div className="flex min-w-0 items-center gap-4">
          <span className="font-display max-w-[165px] truncate text-sm font-bold tracking-tight text-[#F4F5F7] whitespace-nowrap sm:max-w-none sm:text-base sm:shrink-0">
            Hoancong_HongHa
          </span>
          <span aria-hidden="true" className="hidden h-4 w-px bg-white/[0.12] sm:block" />
          <div className="hidden min-w-0 items-center gap-2 text-xs text-[#9DA3AF] sm:flex">
            <span>Phòng</span>
            <span className="font-mono text-[#E5E7EB]">{room.roomId}</span>
            {room.phase === 'reconnecting' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#FBBF24]">Đang kết nối lại...</span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyInvite()}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-[#4F7CFF] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#648EFF] whitespace-nowrap"
          >
            {copiedHeader ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>Đã chép link</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Sao chép link</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setRailOpen((v) => !v)}
            aria-label="Ẩn hiện danh sách thành viên"
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
              railOpen
                ? 'border-white/[0.16] bg-white/[0.08] text-white'
                : 'border-white/[0.1] bg-[#1C1F26] text-[#C9CDD6] hover:bg-white/[0.06]'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span className="font-mono tabular-nums">{totalCount}</span>
          </button>
        </div>
      </header>

      {/* Main workspace: dominant stage + collapsible participant rail */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <RoomStage
          self={room.self}
          peers={room.peers}
          micMuted={room.micMuted}
          deafened={room.deafened}
          isSharing={room.isSharing}
          canShareScreen={canShareScreen}
          qualityPreset={room.qualityPreset}
          localScreenStream={room.localScreenStream}
          remoteScreenStreams={room.remoteScreenStreams}
          peerConnectionStates={room.peerConnectionStates}
          speakingLevels={room.speakingLevels}
          activeWatchedPeerId={room.activeWatchedPeerId}
          showStats={showStats}
          onSelectWatchedPeer={room.setActiveWatchedPeerId}
          onRetryConnection={room.retryPeerConnection}
          onStartShare={() => void room.startScreenShare()}
          onStopShare={room.stopScreenShare}
          onCopyInvite={handleCopyInvite}
          getActiveStats={room.getActiveStats}
          isFullscreen={isFullscreen}
          isRotated={isRotated}
          onToggleFullscreen={handleToggleFullscreen}
          onToggleRotate={handleToggleRotate}
          stageRef={stageRef}
          videoRef={videoRef}
        />

        <ParticipantsRail
          open={railOpen}
          onClose={() => setRailOpen(false)}
          roomId={room.roomId}
          maxPeers={room.maxPeers}
          self={room.self}
          peers={room.peers}
          micMuted={room.micMuted}
          deafened={room.deafened}
          isSharing={room.isSharing}
          speakingLevels={room.speakingLevels}
          peerVolumes={room.peerVolumes}
          screenVolumes={room.screenVolumes}
          activeWatchedPeerId={room.activeWatchedPeerId}
          onWatchPeer={(peerId) => {
            room.setActiveWatchedPeerId(peerId);
            if (window.innerWidth < 1024) setRailOpen(false);
          }}
          onPeerVolumeChange={room.setPeerVolume}
          onScreenVolumeChange={room.setScreenVolume}
          onCopySuccess={() => flashToast('Đã sao chép đường link mời bạn bè.')}
        />

        {/* Mobile backdrop when rail slides over */}
        {railOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/50 lg:hidden"
            onClick={() => setRailOpen(false)}
          />
        )}

        {/* Mobile autoplay unlock button when iOS/Android blocks audio */}
        {audioBlocked && !room.deafened && (
          <button
            type="button"
            onClick={handleUnlockAudio}
            className="absolute bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-[#4F7CFF] px-4 py-2.5 text-sm font-semibold text-white shadow-2xl transition-colors hover:bg-[#648EFF] whitespace-nowrap"
          >
            <Volume2 className="h-4 w-4" />
            <span>Chạm để bật âm thanh</span>
          </button>
        )}

        {/* Quiet ephemeral toast */}
        {activeToast && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute top-4 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-white/[0.12] bg-[#1A1D24]/95 px-4 py-2 text-xs font-medium text-[#F4F5F7] shadow-xl backdrop-blur-sm whitespace-nowrap"
          >
            {activeToast}
          </div>
        )}
      </div>

      {/* Bottom studio control dock */}
      <ControlDock
        micMuted={room.micMuted}
        deafened={room.deafened}
        isSharing={room.isSharing}
        canShareScreen={canShareScreen}
        hasAnySharer={hasAnySharer}
        qualityPreset={room.qualityPreset}
        showStats={showStats}
        isFullscreen={isFullscreen}
        onToggleMic={room.toggleMic}
        onToggleDeafen={room.toggleDeafen}
        onStartShare={room.startScreenShare}
        onStopShare={room.stopScreenShare}
        onChangeQualityPreset={room.changeQualityPreset}
        onOpenAudioSettings={() => setAudioModalOpen(true)}
        onToggleStats={() => setShowStats((v) => !v)}
        onToggleFullscreen={handleToggleFullscreen}
        onLeave={handleLeaveRoom}
      />

      {/* Audio device settings modal */}
      <AudioSettingsModal
        open={audioModalOpen}
        settings={room.audioSettings}
        micLevel={room.micMuted ? 0 : room.speakingLevels.self || 0}
        onClose={() => setAudioModalOpen(false)}
        onChange={room.updateAudioSettings}
      />
    </div>
  );
}
