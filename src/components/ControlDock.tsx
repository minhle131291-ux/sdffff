import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  ChevronUp,
  HeadphoneOff,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  Settings,
} from 'lucide-react';
import {
  getQualityPreset,
  QUALITY_PRESETS,
  type QualityPresetId,
} from '../types/room';

interface ControlDockProps {
  micMuted: boolean;
  deafened: boolean;
  isSharing: boolean;
  canShareScreen: boolean;
  hasAnySharer: boolean;
  qualityPreset: QualityPresetId;
  showStats: boolean;
  isFullscreen: boolean;
  onToggleMic: () => Promise<void>;
  onToggleDeafen: () => void;
  onStartShare: (presetOverride?: QualityPresetId) => Promise<void>;
  onStopShare: () => void;
  onChangeQualityPreset: (presetId: QualityPresetId) => Promise<void>;
  onOpenAudioSettings: () => void;
  onToggleStats: () => void;
  onToggleFullscreen: () => void;
  onLeave: () => void;
}

export function ControlDock({
  micMuted,
  deafened,
  isSharing,
  canShareScreen,
  hasAnySharer,
  qualityPreset,
  showStats,
  isFullscreen,
  onToggleMic,
  onToggleDeafen,
  onStartShare,
  onStopShare,
  onChangeQualityPreset,
  onOpenAudioSettings,
  onToggleStats,
  onToggleFullscreen,
  onLeave,
}: ControlDockProps) {
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!qualityMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setQualityMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [qualityMenuOpen]);

  const currentPreset = getQualityPreset(qualityPreset);

  return (
    <footer className="relative z-30 flex min-h-[72px] shrink-0 items-center justify-center border-t border-white/[0.08] bg-[#14161B] px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-6">
      <div className="flex max-w-full items-center gap-2 sm:gap-2.5">
        {/* Mic + Audio settings group */}
        <div className="flex items-center overflow-hidden rounded-xl border border-white/[0.1] bg-[#1C1F26]">
          <button
            type="button"
            onClick={() => void onToggleMic()}
            title={micMuted ? 'Bật micro' : 'Tắt micro'}
            aria-label={micMuted ? 'Bật micro' : 'Tắt micro'}
            className={`flex h-11 min-w-[44px] items-center justify-center gap-2 px-3 text-sm font-medium transition-colors whitespace-nowrap sm:px-3.5 ${
              micMuted
                ? 'bg-[#EF4444]/18 text-[#FCA5A5] hover:bg-[#EF4444]/28'
                : 'text-[#F4F5F7] hover:bg-white/[0.06]'
            }`}
          >
            {micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            <span className="hidden sm:inline">{micMuted ? 'Đã tắt mic' : 'Micro'}</span>
          </button>
          <div className="h-6 w-px bg-white/[0.1]" />
          <button
            type="button"
            onClick={onOpenAudioSettings}
            title="Chọn micro và loa"
            aria-label="Cài đặt âm thanh"
            className="flex h-11 w-10 items-center justify-center text-[#9DA3AF] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>

        {/* Speaker / Deafen button */}
        <button
          type="button"
          onClick={onToggleDeafen}
          title={deafened ? 'Bật âm thanh nghe' : 'Tắt toàn bộ âm thanh nghe'}
          aria-label={deafened ? 'Bật âm thanh nghe' : 'Tắt toàn bộ âm thanh nghe'}
          className={`flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium transition-colors whitespace-nowrap sm:px-3.5 ${
            deafened
              ? 'border-[#EF4444]/35 bg-[#EF4444]/18 text-[#FCA5A5] hover:bg-[#EF4444]/28'
              : 'border-white/[0.1] bg-[#1C1F26] text-[#F4F5F7] hover:bg-white/[0.06]'
          }`}
        >
          {deafened ? <HeadphoneOff className="h-4 w-4" /> : <Headphones className="h-4 w-4" />}
          <span className="hidden md:inline">{deafened ? 'Tắt nghe' : 'Nghe'}</span>
        </button>

        {/* Share screen split button (only shown on browsers supporting getDisplayMedia) */}
        {canShareScreen && (
          <div className="relative" ref={menuRef}>
            <div className="flex items-center overflow-hidden rounded-xl border border-transparent">
              <button
                type="button"
                onClick={() => (isSharing ? onStopShare() : void onStartShare())}
                className={`flex h-11 items-center gap-2 px-3.5 text-sm font-semibold transition-colors whitespace-nowrap sm:px-4 ${
                  isSharing
                    ? 'bg-[#EF4444] text-white hover:bg-[#DC2626]'
                    : 'bg-[#4F7CFF] text-white hover:bg-[#648EFF]'
                }`}
              >
                {isSharing ? (
                  <>
                    <MonitorOff className="h-4 w-4" />
                    <span className="hidden sm:inline">Dừng chia sẻ</span>
                    <span className="sm:hidden">Dừng</span>
                  </>
                ) : (
                  <>
                    <MonitorUp className="h-4 w-4" />
                    <span className="hidden sm:inline">Chia sẻ màn hình</span>
                    <span className="sm:hidden">Chia sẻ</span>
                  </>
                )}
              </button>
              <div className="h-11 w-px bg-black/20" />
              <button
                type="button"
                onClick={() => setQualityMenuOpen((v) => !v)}
                title={`Chất lượng màn hình: ${currentPreset.label}`}
                aria-label="Chọn chất lượng chia sẻ màn hình"
                className={`flex h-11 items-center gap-1 px-2.5 text-xs font-medium text-white transition-colors whitespace-nowrap ${
                  isSharing
                    ? 'bg-[#EF4444] hover:bg-[#DC2626]'
                    : 'bg-[#4F7CFF] hover:bg-[#648EFF]'
                }`}
              >
                <span className="hidden lg:inline">{currentPreset.shortLabel}</span>
                <ChevronUp
                  className={`h-4 w-4 transition-transform duration-150 ${
                    qualityMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>

            {qualityMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 bottom-14 w-72 rounded-xl border border-white/[0.12] bg-[#1A1D24] p-2 shadow-2xl"
              >
                <div className="px-2.5 pt-1 pb-2 text-xs font-medium text-[#9DA3AF]">
                  Chất lượng chia sẻ màn hình
                </div>
                <div className="space-y-0.5">
                  {QUALITY_PRESETS.map((preset) => {
                    const active = preset.id === qualityPreset;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => {
                          setQualityMenuOpen(false);
                          void onChangeQualityPreset(preset.id);
                        }}
                        className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                          active
                            ? 'bg-[#4F7CFF]/18 text-[#F4F5F7]'
                            : 'text-[#D1D5DB] hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                          {active && <Check className="h-4 w-4 text-[#4F7CFF]" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium leading-tight">{preset.label}</div>
                          <div className="mt-0.5 text-xs leading-snug text-[#8D93A1]">
                            {preset.description}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Live WebRTC Stats Toggle */}
        {hasAnySharer && (
          <button
            type="button"
            onClick={onToggleStats}
            title="Xem độ phân giải, fps, băng thông thực"
            aria-label="Bật tắt thông số đường truyền"
            className={`flex h-11 w-11 items-center justify-center rounded-xl border transition-colors ${
              showStats
                ? 'border-[#4F7CFF]/50 bg-[#4F7CFF]/15 text-[#93B4FF]'
                : 'border-white/[0.1] bg-[#1C1F26] text-[#9DA3AF] hover:bg-white/[0.06] hover:text-white'
            }`}
          >
            <Activity className="h-4 w-4" />
          </button>
        )}

        {/* Fullscreen toggle (now visible on mobile too!) */}
        {hasAnySharer && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
            aria-label={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.1] bg-[#1C1F26] text-[#9DA3AF] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>
        )}

        {/* Leave Room */}
        <button
          type="button"
          onClick={onLeave}
          title="Rời phòng"
          aria-label="Rời phòng"
          className="flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 text-sm font-medium text-[#FCA5A5] transition-colors hover:bg-[#EF4444]/22 whitespace-nowrap sm:px-3.5"
        >
          <PhoneOff className="h-4 w-4" />
          <span className="hidden sm:inline">Rời phòng</span>
        </button>
      </div>
    </footer>
  );
}
