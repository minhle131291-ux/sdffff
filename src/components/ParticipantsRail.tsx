import { useState } from 'react';
import {
  Check,
  Copy,
  HeadphoneOff,
  MicOff,
  Monitor,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getQualityPreset, type PeerInfo } from '../types/room';
import { buildInviteLink, copyTextToClipboard, getInitials } from '../utils/webrtc';

interface ParticipantsRailProps {
  open: boolean;
  onClose: () => void;
  roomId: string;
  maxPeers: number;
  self: PeerInfo | null;
  peers: PeerInfo[];
  micMuted: boolean;
  deafened: boolean;
  isSharing: boolean;
  speakingLevels: Record<string, number>;
  peerVolumes: Record<string, number>;
  screenVolumes: Record<string, number>;
  activeWatchedPeerId: string | null;
  onWatchPeer: (peerId: string) => void;
  onPeerVolumeChange: (peerId: string, volume: number) => void;
  onScreenVolumeChange: (peerId: string, volume: number) => void;
  onCopySuccess: () => void;
}

export function ParticipantsRail({
  open,
  onClose,
  roomId,
  maxPeers,
  self,
  peers,
  micMuted,
  deafened,
  isSharing,
  speakingLevels,
  peerVolumes,
  screenVolumes,
  activeWatchedPeerId,
  onWatchPeer,
  onPeerVolumeChange,
  onScreenVolumeChange,
  onCopySuccess,
}: ParticipantsRailProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const totalCount = (self ? 1 : 0) + peers.length;
  const inviteLink = buildInviteLink(roomId);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(inviteLink);
    if (ok) {
      setCopied(true);
      onCopySuccess();
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <aside
      aria-label="Thành viên trong phòng"
      className="fixed inset-y-0 right-0 z-40 flex w-[288px] shrink-0 flex-col border-l border-white/[0.08] bg-[#14161B] lg:static lg:z-auto lg:w-[280px]"
    >
      {/* Rail Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
        <div className="flex items-center gap-2 text-sm font-medium text-[#F4F5F7]">
          <span>Thành viên</span>
          <span className="font-mono text-xs text-[#858B97] tabular-nums">
            {totalCount}/{maxPeers}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng danh sách thành viên"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9DA3AF] transition-colors hover:bg-white/[0.06] hover:text-white lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Invite Link Block */}
      <div className="border-b border-white/[0.08] p-4">
        <div className="mb-1.5 text-xs font-medium text-[#9DA3AF]">
          Link mời bạn bè
        </div>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 truncate rounded-lg bg-[#0E0F12] px-2.5 py-2 font-mono text-xs text-[#C9CDD6]">
            {inviteLink}
          </div>
          <button
            type="button"
            onClick={() => void handleCopy()}
            title="Sao chép link mời"
            aria-label="Sao chép link mời"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#4F7CFF] text-white transition-colors hover:bg-[#648EFF]"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Member List */}
      <div className="studio-scroll flex-1 divide-y divide-white/[0.05] overflow-y-auto px-3 py-2">
        {/* Self row */}
        {self && (
          <div className="py-3">
            <div className="flex items-center gap-3">
              <div
                className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white transition-shadow duration-100"
                style={{
                  backgroundColor: self.color,
                  boxShadow:
                    !micMuted && (speakingLevels.self || 0) > 0.08
                      ? `0 0 0 2px #14161B, 0 0 0 4px #22C55E`
                      : 'none',
                }}
              >
                {getInitials(self.name)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-[#F4F5F7]">
                  {self.name} <span className="text-xs font-normal text-[#858B97]">(bạn)</span>
                </div>
                <div className="text-xs text-[#858B97]">
                  {isSharing
                    ? `Đang chia sẻ · ${getQualityPreset(self.qualityPreset).shortLabel}`
                    : micMuted
                    ? 'Đang tắt mic'
                    : (speakingLevels.self || 0) > 0.08
                    ? 'Đang nói'
                    : 'Đang kết nối'}
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-[#9DA3AF]">
                {deafened && <HeadphoneOff className="h-3.5 w-3.5 text-[#F87171]" />}
                {micMuted && <MicOff className="h-3.5 w-3.5 text-[#F87171]" />}
              </div>
            </div>

            {isSharing && (
              <button
                type="button"
                onClick={() => onWatchPeer(self.id)}
                className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
                  activeWatchedPeerId === self.id
                    ? 'bg-[#4F7CFF]/20 text-[#93B4FF]'
                    : 'bg-white/[0.05] text-[#D1D5DB] hover:bg-white/[0.1]'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>{activeWatchedPeerId === self.id ? 'Đang xem trước' : 'Xem trước màn hình'}</span>
              </button>
            )}
          </div>
        )}

        {/* Remote friends */}
        {peers.map((peer) => {
          const isSpeaking = !peer.micMuted && !deafened && (speakingLevels[peer.id] || 0) > 0.08;
          const voiceVol = peerVolumes[peer.id] ?? 1;
          const screenVol = screenVolumes[peer.id] ?? 0.85;
          const isWatching = activeWatchedPeerId === peer.id;

          return (
            <div key={peer.id} className="py-3">
              <div className="flex items-center gap-3">
                <div
                  className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white transition-shadow duration-100"
                  style={{
                    backgroundColor: peer.color,
                    boxShadow: isSpeaking
                      ? `0 0 0 2px #14161B, 0 0 0 4px #22C55E`
                      : 'none',
                  }}
                >
                  {getInitials(peer.name)}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-[#F4F5F7]">
                    {peer.name}
                  </div>
                  <div className="truncate text-xs text-[#858B97]">
                    {peer.isSharing
                      ? `Đang chia sẻ · ${getQualityPreset(peer.qualityPreset).shortLabel}`
                      : peer.micMuted
                      ? 'Đang tắt mic'
                      : isSpeaking
                      ? 'Đang nói'
                      : 'Sẵn sàng'}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 text-[#9DA3AF]">
                  {peer.deafened && <HeadphoneOff className="h-3.5 w-3.5 text-[#F87171]" />}
                  {peer.micMuted && <MicOff className="h-3.5 w-3.5 text-[#F87171]" />}
                </div>
              </div>

              {peer.isSharing && (
                <button
                  type="button"
                  onClick={() => onWatchPeer(peer.id)}
                  className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
                    isWatching
                      ? 'bg-[#4F7CFF] text-white'
                      : 'bg-white/[0.06] text-[#E5E7EB] hover:bg-white/[0.12]'
                  }`}
                >
                  <Monitor className="h-3.5 w-3.5" />
                  <span>{isWatching ? 'Đang xem màn hình' : 'Xem màn hình'}</span>
                </button>
              )}

              {/* Individual voice volume slider */}
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onPeerVolumeChange(peer.id, voiceVol === 0 ? 1 : 0)}
                  className="text-[#858B97] transition-colors hover:text-[#F4F5F7]"
                  title={voiceVol === 0 ? 'Bật tiếng bạn này' : 'Tắt tiếng bạn này'}
                  aria-label={voiceVol === 0 ? `Bật tiếng ${peer.name}` : `Tắt tiếng ${peer.name}`}
                >
                  {voiceVol === 0 ? (
                    <VolumeX className="h-3.5 w-3.5 text-[#F87171]" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={voiceVol}
                  onChange={(e) => onPeerVolumeChange(peer.id, Number(e.target.value))}
                  aria-label={`Âm lượng giọng nói của ${peer.name}`}
                  className="studio-slider flex-1"
                />
                <span className="w-9 text-right font-mono text-[11px] text-[#858B97] tabular-nums">
                  {Math.round(voiceVol * 100)}%
                </span>
              </div>

              {/* Screen audio volume slider if friend shares system audio */}
              {peer.isSharing && peer.hasScreenAudio && (
                <div className="mt-2 flex items-center gap-2">
                  <Monitor className="h-3.5 w-3.5 shrink-0 text-[#858B97]" />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={screenVol}
                    onChange={(e) => onScreenVolumeChange(peer.id, Number(e.target.value))}
                    aria-label={`Âm lượng màn hình của ${peer.name}`}
                    className="studio-slider flex-1"
                  />
                  <span className="w-9 text-right font-mono text-[11px] text-[#858B97] tabular-nums">
                    {Math.round(screenVol * 100)}%
                  </span>
                </div>
              )}
            </div>
          );
        })}

        {peers.length === 0 && (
          <div className="py-8 text-center">
            <p className="text-xs leading-relaxed text-[#7E8594]">
              Chưa có ai khác trong phòng. Hãy sao chép link phía trên và gửi cho bạn bè.
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
