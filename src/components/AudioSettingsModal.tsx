import { useEffect, useState } from 'react';
import { Mic, Volume2, X } from 'lucide-react';
import { type AudioSettings } from '../types/room';

interface AudioSettingsModalProps {
  open: boolean;
  settings: AudioSettings;
  micLevel: number;
  onClose: () => void;
  onChange: (next: Partial<AudioSettings>) => Promise<void>;
}

export function AudioSettingsModal({
  open,
  settings,
  micLevel,
  onClose,
  onChange,
}: AudioSettingsModalProps) {
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [supportsSinkId, setSupportsSinkId] = useState(false);

  useEffect(() => {
    if (!open) return;

    setSupportsSinkId(
      typeof HTMLMediaElement !== 'undefined' &&
        'setSinkId' in HTMLMediaElement.prototype
    );

    let cancelled = false;
    const loadDevices = async () => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        setInputs(list.filter((d) => d.kind === 'audioinput'));
        setOutputs(list.filter((d) => d.kind === 'audiooutput'));
      } catch {
        // Device enumeration unavailable
      }
    };

    void loadDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', loadDevices);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.('devicechange', loadDevices);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audio-settings-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#17191F] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 id="audio-settings-title" className="text-lg font-semibold text-[#F4F5F7]">
            Cài đặt âm thanh
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9DA3AF] transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7CFF]"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5">
          {/* Microphone selector */}
          <div>
            <label
              htmlFor="mic-device-select"
              className="mb-2 flex items-center gap-2 text-sm font-medium text-[#E5E7EB]"
            >
              <Mic className="h-4 w-4 text-[#9DA3AF]" />
              Micro đầu vào
            </label>
            <select
              id="mic-device-select"
              value={settings.inputDeviceId}
              onChange={(e) => void onChange({ inputDeviceId: e.target.value })}
              className="w-full rounded-lg border border-white/[0.1] bg-[#101217] px-3 py-2.5 text-sm text-[#F4F5F7] outline-none transition-colors focus:border-[#4F7CFF]"
            >
              <option value="default">Mặc định hệ thống</option>
              {inputs
                .filter((d) => d.deviceId && d.deviceId !== 'default')
                .map((device, index) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || `Micro ${index + 1}`}
                  </option>
                ))}
            </select>

            {/* Real mic input level meter */}
            <div className="mt-2.5 flex items-center gap-2.5">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-[#22C55E] transition-[width] duration-75"
                  style={{ width: `${Math.round(micLevel * 100)}%` }}
                />
              </div>
              <span className="w-12 text-right font-mono text-xs text-[#9DA3AF] tabular-nums">
                {Math.round(micLevel * 100)}%
              </span>
            </div>
          </div>

          {/* Output speaker selector */}
          <div>
            <label
              htmlFor="speaker-device-select"
              className="mb-2 flex items-center gap-2 text-sm font-medium text-[#E5E7EB]"
            >
              <Volume2 className="h-4 w-4 text-[#9DA3AF]" />
              Loa / Tai nghe đầu ra
            </label>
            <select
              id="speaker-device-select"
              value={settings.outputDeviceId}
              disabled={!supportsSinkId}
              onChange={(e) => void onChange({ outputDeviceId: e.target.value })}
              className="w-full rounded-lg border border-white/[0.1] bg-[#101217] px-3 py-2.5 text-sm text-[#F4F5F7] outline-none transition-colors focus:border-[#4F7CFF] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <option value="default">Mặc định hệ thống</option>
              {outputs
                .filter((d) => d.deviceId && d.deviceId !== 'default')
                .map((device, index) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || `Loa / Tai nghe ${index + 1}`}
                  </option>
                ))}
            </select>
            {!supportsSinkId && (
              <p className="mt-1.5 text-xs text-[#858B97]">
                Trình duyệt này dùng thiết bị loa mặc định của hệ thống.
              </p>
            )}
          </div>

          {/* Audio processing toggles */}
          <div className="space-y-3 border-t border-white/[0.08] pt-4">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[#E5E7EB]">Khử tiếng ồn nền</div>
                <div className="text-xs text-[#858B97]">Giảm tiếng quạt PC, bàn phím</div>
              </div>
              <input
                type="checkbox"
                checked={settings.noiseSuppression}
                onChange={(e) => void onChange({ noiseSuppression: e.target.checked })}
                className="h-4 w-4 accent-[#4F7CFF]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[#E5E7EB]">Chống vọng âm</div>
                <div className="text-xs text-[#858B97]">Tránh dội tiếng khi dùng loa ngoài</div>
              </div>
              <input
                type="checkbox"
                checked={settings.echoCancellation}
                onChange={(e) => void onChange({ echoCancellation: e.target.checked })}
                className="h-4 w-4 accent-[#4F7CFF]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[#E5E7EB]">Tự động cân bằng âm lượng</div>
                <div className="text-xs text-[#858B97]">Giữ giọng nói đều khi ngồi xa/gần mic</div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoGainControl}
                onChange={(e) => void onChange({ autoGainControl: e.target.checked })}
                className="h-4 w-4 accent-[#4F7CFF]"
              />
            </label>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#4F7CFF] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#648EFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7CFF] whitespace-nowrap"
          >
            Xong
          </button>
        </div>
      </div>
    </div>
  );
}
