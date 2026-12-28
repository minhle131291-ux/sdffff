import { useEffect, useRef } from 'react';

interface RemoteAudioPlayerProps {
  stream: MediaStream;
  volume: number; // 0 to 2 (0% - 200%)
  muted: boolean;
  outputDeviceId: string;
  unlockTrigger?: number;
  onAutoplayBlocked?: () => void;
}

/**
 * Plays a remote WebRTC audio stream reliably across desktop & mobile browsers.
 * Uses native <audio> element for 0–100% (supports setSinkId), and engages
 * a Web Audio GainNode smoothly when boosting above 100%.
 */
export function RemoteAudioPlayer({
  stream,
  volume,
  muted,
  outputDeviceId,
  unlockTrigger = 0,
  onAutoplayBlocked,
}: RemoteAudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const boostCtxRef = useRef<AudioContext | null>(null);
  const boostGainRef = useRef<GainNode | null>(null);
  const boostSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    el.play().catch((err: unknown) => {
      const name = (err as { name?: string })?.name;
      if (name === 'NotAllowedError') {
        onAutoplayBlocked?.();
      }
    });
  }, [onAutoplayBlocked, stream, unlockTrigger]);

  // Apply output speaker device when supported (Chrome/Edge)
  useEffect(() => {
    const el = audioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el || typeof el.setSinkId !== 'function') return;
    if (!outputDeviceId) return;
    el.setSinkId(outputDeviceId).catch(() => {
      // Ignore if device was disconnected
    });
  }, [outputDeviceId]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    const effective = muted ? 0 : Math.max(0, Math.min(2, volume));

    if (effective <= 1) {
      el.muted = muted || effective === 0;
      el.volume = effective;
      if (boostGainRef.current) {
        boostGainRef.current.gain.value = 0;
      }
      return;
    }

    // Volume > 100%: route boost gain carefully
    el.volume = 1;
    el.muted = muted;

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      if (!boostCtxRef.current || boostCtxRef.current.state === 'closed') {
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const gain = ctx.createGain();
        source.connect(gain);
        gain.connect(ctx.destination);
        boostCtxRef.current = ctx;
        boostSourceRef.current = source;
        boostGainRef.current = gain;
      }
      if (boostCtxRef.current.state === 'suspended') {
        boostCtxRef.current.resume().catch(() => {});
      }
      // Native <audio> already contributes 1.0, so add (effective - 1.0) extra gain
      if (boostGainRef.current) {
        boostGainRef.current.gain.value = muted ? 0 : effective - 1;
      }
    } catch {
      // Stay at max native volume (1.0) if AudioContext boost fails
    }
  }, [muted, stream, volume]);

  useEffect(() => {
    return () => {
      try {
        boostSourceRef.current?.disconnect();
        boostGainRef.current?.disconnect();
        if (boostCtxRef.current && boostCtxRef.current.state !== 'closed') {
          boostCtxRef.current.close().catch(() => {});
        }
      } catch {
        // ignore
      }
    };
  }, []);

  return <audio ref={audioRef} autoPlay playsInline className="hidden" />;
}
