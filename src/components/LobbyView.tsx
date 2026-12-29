import { FormEvent, useEffect, useState } from 'react';
import { ArrowRight, Mic, MicOff, Monitor, Plus } from 'lucide-react';
import { type RoomSummary } from '../types/room';
import { extractRoomId, generateRoomCode } from '../utils/webrtc';

interface LobbyViewProps {
  initialRoomCode: string | null;
  defaultName: string;
  onJoin: (roomId: string, name: string, startMuted: boolean) => Promise<void>;
  errorMessage: string | null;
}

const HERO_IMAGE = '/src/assets/images/studio_screen_hero_1798457313751.jpg';

export function LobbyView({
  initialRoomCode,
  defaultName,
  onJoin,
  errorMessage,
}: LobbyViewProps) {
  const [name, setName] = useState(defaultName);
  const [joinInput, setJoinInput] = useState(initialRoomCode || '');
  const [startMuted, setStartMuted] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [roomSummary, setRoomSummary] = useState<RoomSummary | null>(null);
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    if (!initialRoomCode) {
      setRoomSummary(null);
      return;
    }

    let cancelled = false;
    fetch(`/api/room/${encodeURIComponent(initialRoomCode)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: RoomSummary | null) => {
        if (!cancelled && data) setRoomSummary(data);
      })
      .catch(() => {
        // Ignore silent status lookup failure
      });

    return () => {
      cancelled = true;
    };
  }, [initialRoomCode]);

  const handleCreateRoom = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      setLocalError('Nhập tên hiển thị của bạn trước khi tạo phòng.');
      return;
    }
    setLocalError(null);
    setSubmitting(true);
    const code = generateRoomCode();
    try {
      await onJoin(code, cleanName, startMuted);
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setLocalError('Nhập tên hiển thị của bạn trước khi vào phòng.');
      return;
    }
    const target = extractRoomId(joinInput);
    if (!target) {
      setLocalError('Mã phòng hoặc đường link chưa hợp lệ.');
      return;
    }
    setLocalError(null);
    setSubmitting(true);
    try {
      await onJoin(target, cleanName, startMuted);
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = localError || errorMessage;
  const isInviteFlow = Boolean(initialRoomCode);

  return (
    <div className="flex min-h-dvh flex-col bg-[#0E0F12] text-[#F4F5F7]">
      {/* Top Bar: clean single-line header */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-white/[0.06] px-5 pt-[env(safe-area-inset-top)] sm:gap-8 md:px-10">
        <a
          href="/"
          className="font-display text-lg font-bold tracking-tight text-[#F4F5F7] whitespace-nowrap shrink-0"
        >
          Hoancong_HongHa
        </a>

        <div className="hidden items-center gap-6 text-sm text-[#9DA3AF] sm:flex">
          <span className="whitespace-nowrap">Gửi link vào ngay</span>
          <span aria-hidden="true" className="text-white/20">
            ·
          </span>
          <span className="whitespace-nowrap">Tới 1440p 60fps</span>
          <span aria-hidden="true" className="text-white/20">
            ·
          </span>
          <span className="whitespace-nowrap">Nghe nói trực tiếp</span>
        </div>

        <button
          type="button"
          onClick={() => void handleCreateRoom()}
          disabled={submitting}
          className="rounded-lg bg-[#4F7CFF] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#648EFF] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7CFF] whitespace-nowrap shrink-0"
        >
          Tạo phòng mới
        </button>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-6 py-12 md:px-10">
        <div className="grid w-full grid-cols-1 items-stretch gap-10 lg:grid-cols-12 lg:gap-14">
          {/* Left Column: Direct Action Form */}
          <section className="flex flex-col justify-center lg:col-span-5">
            {isInviteFlow && (
              <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-[#9DA3AF]">
                <span>Phòng mời</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[#F4F5F7]">{initialRoomCode}</span>
                {roomSummary && roomSummary.count > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#22C55E]">
                      {roomSummary.count} người đang chờ
                    </span>
                  </>
                )}
              </div>
            )}

            <h1 className="font-display text-3xl font-bold leading-[1.15] tracking-tight text-[#F4F5F7] text-balance sm:text-4xl">
              {isInviteFlow
                ? 'Vào phòng xem màn hình cùng bạn bè'
                : 'Chia sẻ màn hình PC sắc nét qua một đường link'}
            </h1>

            <p className="mt-4 max-w-[46ch] text-[15px] leading-relaxed text-[#9DA3AF]">
              Không cần đăng nhập hay cài đặt. Tạo phòng, gửi đường link cho nhóm bạn, bật micro trò chuyện và chiếu màn hình giữ nguyên độ nét gốc.
            </p>

            <div className="mt-8 space-y-5">
              {/* Name input */}
              <div>
                <label
                  htmlFor="display-name-input"
                  className="mb-1.5 block text-xs font-medium text-[#C9CDD6]"
                >
                  Tên hiển thị của bạn
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="display-name-input"
                    type="text"
                    maxLength={32}
                    placeholder="Ví dụ: Minh, Hoàng, An..."
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    className="h-11 flex-1 rounded-lg border border-white/[0.1] bg-[#17191F] px-3.5 text-base text-[#F4F5F7] placeholder-[#6B7280] outline-none transition-colors focus:border-[#4F7CFF] sm:text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setStartMuted((m) => !m)}
                    title={startMuted ? 'Vào phòng với mic đang tắt' : 'Vào phòng với mic đang mở'}
                    aria-label={startMuted ? 'Bật micro khi vào' : 'Tắt micro khi vào'}
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7CFF] ${
                      startMuted
                        ? 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#F87171]'
                        : 'border-white/[0.1] bg-[#17191F] text-[#E5E7EB] hover:bg-white/[0.06]'
                    }`}
                  >
                    {startMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-[#7E8594]">
                  {startMuted
                    ? 'Sẽ vào phòng ở chế độ tắt micro'
                    : 'Sẽ bật micro ngay khi vào phòng'}
                </p>
              </div>

              {/* Primary CTA */}
              {isInviteFlow ? (
                <form onSubmit={(e) => void handleJoinSubmit(e)} className="space-y-3">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#4F7CFF] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#648EFF] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7CFF]"
                  >
                    <span>Vào phòng ngay</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCreateRoom()}
                    disabled={submitting}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-transparent px-5 text-sm font-medium text-[#D1D5DB] transition-colors hover:bg-white/[0.05] disabled:opacity-60"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Hoặc tạo phòng mới riêng</span>
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <button
                    type="button"
                    onClick={() => void handleCreateRoom()}
                    disabled={submitting}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#4F7CFF] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#648EFF] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7CFF]"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Tạo phòng mới</span>
                  </button>

                  <div className="flex items-center gap-3 text-xs text-[#6B7280]">
                    <div className="h-px flex-1 bg-white/[0.08]" />
                    <span>hoặc vào phòng có sẵn</span>
                    <div className="h-px flex-1 bg-white/[0.08]" />
                  </div>

                  <form onSubmit={(e) => void handleJoinSubmit(e)} className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Nhập mã phòng hoặc dán link..."
                      value={joinInput}
                      onChange={(e) => {
                        setJoinInput(e.target.value);
                        if (localError) setLocalError(null);
                      }}
                      className="h-11 min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#17191F] px-3.5 text-base text-[#F4F5F7] placeholder-[#6B7280] outline-none transition-colors focus:border-[#4F7CFF] sm:text-sm"
                    />
                    <button
                      type="submit"
                      disabled={submitting || !joinInput.trim()}
                      className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1E2129] px-4 text-sm font-medium text-[#F4F5F7] transition-colors hover:bg-[#272B35] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                    >
                      <span>Vào</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </form>
                </div>
              )}

              {displayError && (
                <p
                  role="alert"
                  className="rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]"
                >
                  {displayError}
                </p>
              )}
            </div>
          </section>

          {/* Right Column: Studio Visual Anchor */}
          <section className="flex flex-col justify-center lg:col-span-7">
            <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#14161B] aspect-[16/10] lg:h-full lg:min-h-[380px]">
              {!imageError ? (
                <img
                  src={HERO_IMAGE}
                  alt="Góc làm việc máy tính với màn hình sắc nét, tai nghe và micro phòng thu"
                  referrerPolicy="no-referrer"
                  onError={() => setImageError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#17191F] to-[#0E0F12] p-8 text-center">
                  <Monitor className="mb-3 h-10 w-10 text-[#4F7CFF]" />
                  <p className="text-sm font-medium text-[#E5E7EB]">
                    Chia sẻ màn hình gốc sắc nét
                  </p>
                </div>
              )}

              {/* Subtle measured scrim with crisp factual captions */}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-6">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <div className="font-mono text-sm font-medium text-white tabular-nums">
                      1440p · 60fps
                    </div>
                    <div className="mt-0.5 text-xs text-[#C9CDD6]">
                      Ưu tiên giữ nét chữ gốc
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-sm font-medium text-white tabular-nums">
                      P2P · 16 Mbps
                    </div>
                    <div className="mt-0.5 text-xs text-[#C9CDD6]">
                      Truyền trực tiếp độ trễ thấp
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-sm font-medium text-white tabular-nums">
                      2–10 người
                    </div>
                    <div className="mt-0.5 text-xs text-[#C9CDD6]">
                      Âm thanh máy tính & giọng nói
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
