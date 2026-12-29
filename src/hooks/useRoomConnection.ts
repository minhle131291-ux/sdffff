import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type AudioSettings,
  type ConnectionPhase,
  getQualityPreset,
  type PeerInfo,
  type QualityPresetId,
  type SignalServerMessage,
  type StreamStats,
} from '../types/room';
import {
  applyScreenSenderQuality,
  preferScreenCodecs,
  translateMediaError,
  tuneSdpForHighQuality,
} from '../utils/webrtc';

interface PeerConnectionBundle {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  needsNegotiation: boolean;
  micSender: RTCRtpSender | null;
  screenVideoSender: RTCRtpSender | null;
  screenAudioSender: RTCRtpSender | null;
  pendingIce: RTCIceCandidateInit[];
  isRelay: boolean;
  prevBytes: number;
  prevTimestamp: number;
}

interface SpeakingTracker {
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  data: Uint8Array<ArrayBuffer>;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  {
    urls: [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
    ],
  },
];

const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  inputDeviceId: 'default',
  outputDeviceId: 'default',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

const AUDIO_STORAGE_KEY = 'ronet_audio_settings_v1';

function loadAudioSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(AUDIO_STORAGE_KEY);
    if (!raw) return DEFAULT_AUDIO_SETTINGS;
    return { ...DEFAULT_AUDIO_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_AUDIO_SETTINGS;
  }
}

export interface RemoteMediaMaps {
  micStreams: Record<string, MediaStream>;
  screenStreams: Record<string, MediaStream>;
  screenAudioStreams: Record<string, MediaStream>;
}

export interface UseRoomConnectionReturn {
  phase: ConnectionPhase;
  errorMessage: string | null;
  noticeMessage: string | null;
  clearNotice: () => void;
  roomId: string | null;
  maxPeers: number;
  self: PeerInfo | null;
  peers: PeerInfo[];
  micMuted: boolean;
  deafened: boolean;
  hasMicDevice: boolean;
  isSharing: boolean;
  qualityPreset: QualityPresetId;
  localScreenStream: MediaStream | null;
  remoteMicStreams: Record<string, MediaStream>;
  remoteScreenStreams: Record<string, MediaStream>;
  remoteScreenAudioStreams: Record<string, MediaStream>;
  peerConnectionStates: Record<string, RTCIceConnectionState>;
  speakingLevels: Record<string, number>;
  audioSettings: AudioSettings;
  peerVolumes: Record<string, number>;
  screenVolumes: Record<string, number>;
  activeWatchedPeerId: string | null;
  setActiveWatchedPeerId: (peerId: string | null) => void;
  retryPeerConnection: (peerId: string) => void;
  setPeerVolume: (peerId: string, volume: number) => void;
  setScreenVolume: (peerId: string, volume: number) => void;
  joinRoom: (targetRoomId: string, displayName: string, startMuted?: boolean) => Promise<void>;
  leaveRoom: () => void;
  toggleMic: () => Promise<void>;
  toggleDeafen: () => void;
  startScreenShare: (presetOverride?: QualityPresetId) => Promise<void>;
  stopScreenShare: () => void;
  changeQualityPreset: (presetId: QualityPresetId) => Promise<void>;
  updateAudioSettings: (next: Partial<AudioSettings>) => Promise<void>;
  getActiveStats: (peerId: string | null) => Promise<StreamStats | null>;
}

export function useRoomConnection(): UseRoomConnectionReturn {
  const [phase, setPhase] = useState<ConnectionPhase>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [maxPeers, setMaxPeers] = useState<number>(10);
  const [self, setSelf] = useState<PeerInfo | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);

  const [micMuted, setMicMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [hasMicDevice, setHasMicDevice] = useState(true);
  const [isSharing, setIsSharing] = useState(false);
  const [qualityPreset, setQualityPreset] = useState<QualityPresetId>('native');
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);

  const [remoteMicStreams, setRemoteMicStreams] = useState<Record<string, MediaStream>>({});
  const [remoteScreenStreams, setRemoteScreenStreams] = useState<Record<string, MediaStream>>({});
  const [remoteScreenAudioStreams, setRemoteScreenAudioStreams] = useState<Record<string, MediaStream>>({});
  const [peerConnectionStates, setPeerConnectionStates] = useState<Record<string, RTCIceConnectionState>>({});
  const [speakingLevels, setSpeakingLevels] = useState<Record<string, number>>({});
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(loadAudioSettings);
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>({});
  const [screenVolumes, setScreenVolumes] = useState<Record<string, number>>({});
  const [activeWatchedPeerId, setActiveWatchedPeerId] = useState<string | null>(null);

  // Refs for stable event-loop access
  const wsRef = useRef<WebSocket | null>(null);
  const selfRef = useRef<PeerInfo | null>(null);
  const peersRef = useRef<Map<string, PeerInfo>>(new Map());
  const connectionsRef = useRef<Map<string, PeerConnectionBundle>>(new Map());
  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_ICE_SERVERS);
  const micStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const rawRemoteTracksRef = useRef<Map<string, Map<string, { track: MediaStreamTrack; streamId: string }>>>(new Map());
  const micMutedRef = useRef(false);
  const deafenedRef = useRef(false);
  const isSharingRef = useRef(false);
  const qualityRef = useRef<QualityPresetId>('native');
  const audioSettingsRef = useRef<AudioSettings>(audioSettings);
  const intentionalCloseRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const joinArgsRef = useRef<{ roomId: string; name: string } | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const trackersRef = useRef<Map<string, SpeakingTracker>>(new Map());
  const activeStatsCacheRef = useRef<{ prevBytes: number; prevTs: number; key: string }>({
    prevBytes: 0,
    prevTs: 0,
    key: '',
  });
  const noticeTimerRef = useRef<number | null>(null);
  const createOrGetPeerConnectionRef = useRef<((peerId: string) => PeerConnectionBundle) | null>(null);

  const showNotice = useCallback((message: string) => {
    setNoticeMessage(message);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNoticeMessage(null);
    }, 4500);
  }, []);

  const clearNotice = useCallback(() => {
    setNoticeMessage(null);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
  }, []);

  const ensureAudioContext = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
        audioContextRef.current = new AudioCtx();
      }
      if (audioContextRef.current.state === 'suspended') {
        audioContextRef.current.resume().catch(() => {});
      }
      return audioContextRef.current;
    } catch {
      return null;
    }
  }, []);

  const sendSignal = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const attachSpeakingTracker = useCallback(
    (key: string, stream: MediaStream | null) => {
      const existing = trackersRef.current.get(key);
      if (existing) {
        try {
          existing.source.disconnect();
          existing.analyser.disconnect();
        } catch {
          // ignore
        }
        trackersRef.current.delete(key);
      }

      if (!stream || stream.getAudioTracks().length === 0) return;
      const ctx = ensureAudioContext();
      if (!ctx) return;

      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);
        trackersRef.current.set(key, {
          source,
          analyser,
          data: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
        });
      } catch {
        // Ignore if stream cannot be routed to AudioContext
      }
    },
    [ensureAudioContext]
  );

  // Classify incoming tracks for a peer accurately using authoritative micStreamId / screenStreamId metadata
  const rebuildPeerMediaStreams = useCallback(
    (peerId: string) => {
      const trackMap = rawRemoteTracksRef.current.get(peerId);
      const info = peersRef.current.get(peerId);

      const micTracks: MediaStreamTrack[] = [];
      const screenVideoTracks: MediaStreamTrack[] = [];
      const screenAudioTracks: MediaStreamTrack[] = [];

      if (trackMap) {
        for (const { track, streamId } of trackMap.values()) {
          if (track.readyState === 'ended') continue;
          if (track.kind === 'video') {
            screenVideoTracks.push(track);
            continue;
          }
          // Audio track: match against screenStreamId / micStreamId
          if (info?.screenStreamId && streamId === info.screenStreamId) {
            screenAudioTracks.push(track);
          } else if (info?.micStreamId && streamId === info.micStreamId) {
            micTracks.push(track);
          } else if (micTracks.length === 0) {
            // Default first unclassified audio track to microphone voice
            micTracks.push(track);
          } else if (info?.isSharing) {
            screenAudioTracks.push(track);
          }
        }
      }

      setRemoteMicStreams((prev) => {
        if (micTracks.length === 0) {
          if (!(peerId in prev)) return prev;
          const next = { ...prev };
          delete next[peerId];
          attachSpeakingTracker(peerId, null);
          return next;
        }
        const existingStream = prev[peerId];
        if (
          existingStream &&
          existingStream.getTracks().length === micTracks.length &&
          existingStream.getTracks().every((t) => micTracks.includes(t))
        ) {
          return prev;
        }
        const stream = new MediaStream(micTracks);
        attachSpeakingTracker(peerId, stream);
        return { ...prev, [peerId]: stream };
      });

      setRemoteScreenStreams((prev) => {
        if (screenVideoTracks.length === 0 || (info && !info.isSharing)) {
          if (!(peerId in prev)) return prev;
          const next = { ...prev };
          delete next[peerId];
          return next;
        }
        const existingStream = prev[peerId];
        if (
          existingStream &&
          existingStream.getVideoTracks().length === screenVideoTracks.length &&
          existingStream.getVideoTracks().every((t) => screenVideoTracks.includes(t))
        ) {
          return prev;
        }
        return { ...prev, [peerId]: new MediaStream(screenVideoTracks) };
      });

      setRemoteScreenAudioStreams((prev) => {
        if (screenAudioTracks.length === 0 || (info && !info.isSharing)) {
          if (!(peerId in prev)) return prev;
          const next = { ...prev };
          delete next[peerId];
          return next;
        }
        const existingStream = prev[peerId];
        if (
          existingStream &&
          existingStream.getAudioTracks().length === screenAudioTracks.length &&
          existingStream.getAudioTracks().every((t) => screenAudioTracks.includes(t))
        ) {
          return prev;
        }
        return { ...prev, [peerId]: new MediaStream(screenAudioTracks) };
      });
    },
    [attachSpeakingTracker]
  );

  const syncPeersState = useCallback(() => {
    setPeers(Array.from(peersRef.current.values()).sort((a, b) => a.joinedAt - b.joinedAt));
  }, []);

  const closePeerConnection = useCallback(
    (peerId: string) => {
      const bundle = connectionsRef.current.get(peerId);
      if (bundle) {
        try {
          bundle.pc.onnegotiationneeded = null;
          bundle.pc.onicecandidate = null;
          bundle.pc.ontrack = null;
          bundle.pc.oniceconnectionstatechange = null;
          bundle.pc.close();
        } catch {
          // ignore
        }
        connectionsRef.current.delete(peerId);
      }
      rawRemoteTracksRef.current.delete(peerId);
      attachSpeakingTracker(peerId, null);

      setRemoteMicStreams((prev) => {
        if (!(peerId in prev)) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
      setRemoteScreenStreams((prev) => {
        if (!(peerId in prev)) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
      setRemoteScreenAudioStreams((prev) => {
        if (!(peerId in prev)) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
      setSpeakingLevels((prev) => {
        if (!(peerId in prev)) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
      setPeerConnectionStates((prev) => {
        if (!(peerId in prev)) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
    },
    [attachSpeakingTracker]
  );

  const attachLocalTracksToBundle = useCallback(async (bundle: PeerConnectionBundle) => {
    const micStream = micStreamRef.current;
    const micTrack = micStream?.getAudioTracks()[0] || null;
    if (micTrack && micStream) {
      if (bundle.micSender) {
        if (bundle.micSender.track !== micTrack) {
          await bundle.micSender.replaceTrack(micTrack).catch(() => {});
        }
      } else {
        bundle.micSender = bundle.pc.addTrack(micTrack, micStream);
      }
    }

    const screenStream = screenStreamRef.current;
    const screenVideoTrack = screenStream?.getVideoTracks()[0] || null;
    const screenAudioTrack = screenStream?.getAudioTracks()[0] || null;
    const preset = getQualityPreset(qualityRef.current);

    if (screenVideoTrack && screenStream) {
      if (bundle.screenVideoSender) {
        if (bundle.screenVideoSender.track !== screenVideoTrack) {
          await bundle.screenVideoSender.replaceTrack(screenVideoTrack).catch(() => {});
        }
      } else {
        const sender = bundle.pc.addTrack(screenVideoTrack, screenStream);
        bundle.screenVideoSender = sender;
        const transceiver = bundle.pc.getTransceivers().find((t) => t.sender === sender);
        if (transceiver) {
          preferScreenCodecs(transceiver);
        }
      }
      if (bundle.screenVideoSender) {
        await applyScreenSenderQuality(bundle.screenVideoSender, preset, bundle.isRelay);
      }
    }

    if (screenAudioTrack && screenStream) {
      if (bundle.screenAudioSender) {
        if (bundle.screenAudioSender.track !== screenAudioTrack) {
          await bundle.screenAudioSender.replaceTrack(screenAudioTrack).catch(() => {});
        }
      } else {
        bundle.screenAudioSender = bundle.pc.addTrack(screenAudioTrack, screenStream);
      }
    }
  }, []);

  const createOrGetPeerConnection = useCallback(
    (peerId: string): PeerConnectionBundle => {
      const existing = connectionsRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({
        iceServers: iceServersRef.current,
        iceCandidatePoolSize: 4,
        bundlePolicy: 'max-bundle',
      });

      const bundle: PeerConnectionBundle = {
        pc,
        makingOffer: false,
        ignoreOffer: false,
        isSettingRemoteAnswerPending: false,
        needsNegotiation: false,
        micSender: null,
        screenVideoSender: null,
        screenAudioSender: null,
        pendingIce: [],
        isRelay: false,
        prevBytes: 0,
        prevTimestamp: 0,
      };
      connectionsRef.current.set(peerId, bundle);

      const sendOfferNow = async () => {
        if (bundle.makingOffer || pc.signalingState !== 'stable') {
          bundle.needsNegotiation = true;
          return;
        }
        try {
          bundle.makingOffer = true;
          bundle.needsNegotiation = false;
          const offer = await pc.createOffer();
          const preset = getQualityPreset(qualityRef.current);
          const tunedSdp = isSharingRef.current && offer.sdp
            ? tuneSdpForHighQuality(offer.sdp, preset)
            : offer.sdp;

          try {
            await pc.setLocalDescription({
              type: 'offer',
              sdp: tunedSdp,
            });
          } catch {
            // Fall back to unmodified browser SDP if any browser rejects tuned parameters
            await pc.setLocalDescription(offer);
          }

          sendSignal({
            type: 'rtc:offer',
            targetId: peerId,
            payload: pc.localDescription?.toJSON(),
          });
        } catch {
          // Retry gracefully on next signaling cycle
        } finally {
          bundle.makingOffer = false;
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendSignal({
            type: 'rtc:ice',
            targetId: peerId,
            payload: event.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (event) => {
        const track = event.track;
        const streamId = event.streams[0]?.id || '';
        let trackMap = rawRemoteTracksRef.current.get(peerId);
        if (!trackMap) {
          trackMap = new Map();
          rawRemoteTracksRef.current.set(peerId, trackMap);
        }
        trackMap.set(track.id, { track, streamId });

        track.onended = () => {
          const map = rawRemoteTracksRef.current.get(peerId);
          map?.delete(track.id);
          rebuildPeerMediaStreams(peerId);
        };
        track.onunmute = () => {
          rebuildPeerMediaStreams(peerId);
        };
        track.onmute = () => {
          rebuildPeerMediaStreams(peerId);
        };

        rebuildPeerMediaStreams(peerId);
      };

      pc.onnegotiationneeded = () => {
        void sendOfferNow();
      };

      const detectRelayAndAdapt = async () => {
        try {
          const report = await pc.getStats();
          let activeLocalId = '';
          let activeRemoteId = '';
          const candidateTypes = new Map<string, string>();
          report.forEach((stat) => {
            if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
              if (stat.candidateType) candidateTypes.set(stat.id, stat.candidateType);
            }
            if (
              stat.type === 'candidate-pair' &&
              (stat.state === 'succeeded' || stat.selected) &&
              stat.localCandidateId &&
              stat.remoteCandidateId
            ) {
              if (!activeLocalId || stat.selected || stat.nominated) {
                activeLocalId = stat.localCandidateId;
                activeRemoteId = stat.remoteCandidateId;
              }
            }
          });
          const isRelay =
            candidateTypes.get(activeLocalId) === 'relay' ||
            candidateTypes.get(activeRemoteId) === 'relay';
          if (bundle.isRelay !== isRelay || (isRelay && bundle.screenVideoSender)) {
            bundle.isRelay = isRelay;
            if (bundle.screenVideoSender) {
              const preset = getQualityPreset(qualityRef.current);
              await applyScreenSenderQuality(bundle.screenVideoSender, preset, isRelay);
            }
          }
        } catch {
          // ignore stats failures
        }
      };

      pc.oniceconnectionstatechange = () => {
        const iceState = pc.iceConnectionState;
        setPeerConnectionStates((prev) => ({ ...prev, [peerId]: iceState }));
        if (iceState === 'connected' || iceState === 'completed') {
          void detectRelayAndAdapt();
          window.setTimeout(() => void detectRelayAndAdapt(), 1500);
        } else if (iceState === 'failed') {
          try {
            pc.restartIce();
          } catch {
            // ignore
          }
        }
      };

      setPeerConnectionStates((prev) => ({ ...prev, [peerId]: pc.iceConnectionState }));

      // Attach any already-active local mic/screen tracks
      void attachLocalTracksToBundle(bundle);

      return bundle;
    },
    [attachLocalTracksToBundle, rebuildPeerMediaStreams, sendSignal]
  );

  useEffect(() => {
    createOrGetPeerConnectionRef.current = createOrGetPeerConnection;
  }, [createOrGetPeerConnection]);

  const handleIncomingSignal = useCallback(
    async (msg: SignalServerMessage) => {
      if (msg.type === 'room:joined') {
        selfRef.current = msg.self;
        setSelf(msg.self);
        setRoomId(msg.roomId);
        setMaxPeers(msg.maxPeers);
        setPhase('connected');
        setErrorMessage(null);

        peersRef.current.clear();
        for (const peer of msg.peers) {
          peersRef.current.set(peer.id, peer);
        }
        syncPeersState();

        // Initiate polite-negotiation connections to every existing peer in the room
        for (const peer of msg.peers) {
          createOrGetPeerConnection(peer.id);
        }

        // Auto-focus first active sharer when entering a room
        const activeSharer = msg.peers.find((p) => p.isSharing);
        if (activeSharer) {
          setActiveWatchedPeerId(activeSharer.id);
        }

        // Push current stream IDs if we reconnected while holding mic/screen
        sendSignal({
          type: 'peer:update',
          patch: {
            micMuted: micMutedRef.current,
            deafened: deafenedRef.current,
            isSharing: isSharingRef.current,
            qualityPreset: qualityRef.current,
            micStreamId: micStreamRef.current?.id || null,
            screenStreamId: screenStreamRef.current?.id || null,
            hasScreenAudio: Boolean(screenStreamRef.current?.getAudioTracks().length),
          },
        });
        return;
      }

      if (msg.type === 'peer:joined') {
        peersRef.current.set(msg.peer.id, msg.peer);
        syncPeersState();
        createOrGetPeerConnection(msg.peer.id);
        showNotice(`${msg.peer.name} đã vào phòng.`);
        return;
      }

      if (msg.type === 'peer:updated') {
        const previous = peersRef.current.get(msg.peer.id);
        peersRef.current.set(msg.peer.id, msg.peer);
        syncPeersState();
        rebuildPeerMediaStreams(msg.peer.id);

        if (!previous?.isSharing && msg.peer.isSharing) {
          setActiveWatchedPeerId((curr) => curr || msg.peer.id);
          showNotice(`${msg.peer.name} bắt đầu chia sẻ màn hình.`);
        } else if (previous?.isSharing && !msg.peer.isSharing) {
          setActiveWatchedPeerId((curr) => {
            if (curr !== msg.peer.id) return curr;
            const nextSharer = Array.from(peersRef.current.values()).find(
              (p) => p.id !== msg.peer.id && p.isSharing
            );
            return nextSharer ? nextSharer.id : null;
          });
        }
        return;
      }

      if (msg.type === 'peer:left') {
        const leftPeer = peersRef.current.get(msg.peerId);
        peersRef.current.delete(msg.peerId);
        closePeerConnection(msg.peerId);
        syncPeersState();
        setActiveWatchedPeerId((curr) => {
          if (curr !== msg.peerId) return curr;
          const nextSharer = Array.from(peersRef.current.values()).find((p) => p.isSharing);
          return nextSharer ? nextSharer.id : null;
        });
        if (leftPeer) {
          showNotice(`${leftPeer.name} đã rời phòng.`);
        }
        return;
      }

      if (msg.type === 'rtc:offer') {
        const fromId = msg.fromId;
        const myId = selfRef.current?.id || '';
        const polite = myId > fromId;
        const bundle = createOrGetPeerConnection(fromId);
        const pc = bundle.pc;

        try {
          const offerCollision =
            bundle.makingOffer || pc.signalingState !== 'stable';
          bundle.ignoreOffer = !polite && offerCollision;
          if (bundle.ignoreOffer) return;

          if (offerCollision) {
            if (pc.signalingState === 'have-local-offer') {
              await pc.setLocalDescription({ type: 'rollback' });
            }
            await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
          } else {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
          }

          // Flush queued ICE candidates
          for (const candidate of bundle.pendingIce.splice(0)) {
            await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
          }

          const answer = await pc.createAnswer();
          const preset = getQualityPreset(qualityRef.current);
          const tunedSdp = isSharingRef.current && answer.sdp
            ? tuneSdpForHighQuality(answer.sdp, preset)
            : answer.sdp;

          try {
            await pc.setLocalDescription({ type: 'answer', sdp: tunedSdp });
          } catch {
            await pc.setLocalDescription(answer);
          }

          sendSignal({
            type: 'rtc:answer',
            targetId: fromId,
            payload: pc.localDescription?.toJSON(),
          });

          if (bundle.needsNegotiation && pc.signalingState === 'stable') {
            bundle.needsNegotiation = false;
            const followUp = await pc.createOffer();
            await pc.setLocalDescription(followUp);
            sendSignal({
              type: 'rtc:offer',
              targetId: fromId,
              payload: pc.localDescription?.toJSON(),
            });
          }
        } catch {
          // Ignore transient race errors during simultaneous renegotiation
        }
        return;
      }

      if (msg.type === 'rtc:answer') {
        const bundle = connectionsRef.current.get(msg.fromId);
        if (!bundle) return;
        const pc = bundle.pc;
        try {
          if (pc.signalingState === 'have-local-offer') {
            bundle.isSettingRemoteAnswerPending = true;
            await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
            for (const candidate of bundle.pendingIce.splice(0)) {
              await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
            }
          }
        } catch {
          // ignore
        } finally {
          bundle.isSettingRemoteAnswerPending = false;
        }

        if (bundle.needsNegotiation && pc.signalingState === 'stable') {
          try {
            bundle.makingOffer = true;
            bundle.needsNegotiation = false;
            const offer = await pc.createOffer();
            const preset = getQualityPreset(qualityRef.current);
            const tunedSdp = isSharingRef.current && offer.sdp
              ? tuneSdpForHighQuality(offer.sdp, preset)
              : offer.sdp;
            try {
              await pc.setLocalDescription({ type: 'offer', sdp: tunedSdp });
            } catch {
              await pc.setLocalDescription(offer);
            }
            sendSignal({
              type: 'rtc:offer',
              targetId: msg.fromId,
              payload: pc.localDescription?.toJSON(),
            });
          } catch {
            // ignore
          } finally {
            bundle.makingOffer = false;
          }
        }
        return;
      }

      if (msg.type === 'rtc:ice') {
        const bundle = createOrGetPeerConnection(msg.fromId);
        try {
          if (bundle.pc.remoteDescription && bundle.pc.remoteDescription.type) {
            await bundle.pc.addIceCandidate(new RTCIceCandidate(msg.payload));
          } else {
            bundle.pendingIce.push(msg.payload);
          }
        } catch {
          if (!bundle.ignoreOffer) {
            // ignore late ICE candidate
          }
        }
        return;
      }

      if (msg.type === 'error') {
        setErrorMessage(msg.message);
        if (msg.code === 'ROOM_FULL' || msg.code === 'INVALID_ROOM') {
          intentionalCloseRef.current = true;
          setPhase('error');
        }
      }
    },
    [closePeerConnection, createOrGetPeerConnection, rebuildPeerMediaStreams, sendSignal, showNotice, syncPeersState]
  );

  const openMicrophone = useCallback(
    async (settings: AudioSettings): Promise<MediaStream | null> => {
      try {
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: settings.echoCancellation,
          noiseSuppression: settings.noiseSuppression,
          autoGainControl: settings.autoGainControl,
          channelCount: 1,
          sampleRate: 48000,
        };
        if (settings.inputDeviceId && settings.inputDeviceId !== 'default') {
          audioConstraints.deviceId = { ideal: settings.inputDeviceId };
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        const track = stream.getAudioTracks()[0];
        if (track) {
          track.enabled = !micMutedRef.current;
        }
        setHasMicDevice(true);
        return stream;
      } catch (error) {
        setHasMicDevice(false);
        showNotice(translateMediaError(error, 'mic'));
        return null;
      }
    },
    [showNotice]
  );

  const connectWebSocket = useCallback(
    (targetRoomId: string, displayName: string, isReconnect = false) => {
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      setPhase(isReconnect ? 'reconnecting' : 'connecting');

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'room:join',
            roomId: targetRoomId,
            name: displayName,
            micMuted: micMutedRef.current,
            deafened: deafenedRef.current,
            micStreamId: micStreamRef.current?.id || null,
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data as string) as SignalServerMessage;
          void handleIncomingSignal(parsed);
        } catch {
          // ignore malformed payload
        }
      };

      ws.onclose = () => {
        if (intentionalCloseRef.current) return;
        setPhase('reconnecting');
        if (reconnectTimerRef.current) {
          window.clearTimeout(reconnectTimerRef.current);
        }
        reconnectTimerRef.current = window.setTimeout(() => {
          if (!intentionalCloseRef.current && joinArgsRef.current) {
            // Reset stale peer connections before full resync
            for (const peerId of Array.from(connectionsRef.current.keys())) {
              closePeerConnection(peerId);
            }
            peersRef.current.clear();
            syncPeersState();
            connectWebSocket(joinArgsRef.current.roomId, joinArgsRef.current.name, true);
          }
        }, 2000);
      };

      ws.onerror = () => {
        // onclose handles reconnect cleanly
      };
    },
    [closePeerConnection, handleIncomingSignal, syncPeersState]
  );

  const joinRoom = useCallback(
    async (targetRoomId: string, displayName: string, startMuted = false) => {
      ensureAudioContext();
      intentionalCloseRef.current = false;
      setErrorMessage(null);
      setMicMuted(startMuted);
      micMutedRef.current = startMuted;
      joinArgsRef.current = { roomId: targetRoomId, name: displayName };

      // Load ICE server list (STUN + optional TURN) from backend
      try {
        const res = await fetch('/api/ice-servers');
        if (res.ok) {
          const data = (await res.json()) as { iceServers?: RTCIceServer[] };
          if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
            iceServersRef.current = data.iceServers;
          }
        }
      } catch {
        // Keep public STUN fallback
      }

      // Open microphone if available (users can still join listen-only if no mic)
      if (!micStreamRef.current) {
        const micStream = await openMicrophone(audioSettingsRef.current);
        if (micStream) {
          micStreamRef.current = micStream;
          attachSpeakingTracker('self', micStream);
          if (!startMuted) {
            micStream.getAudioTracks().forEach((t) => {
              t.enabled = true;
            });
          } else {
            micStream.getAudioTracks().forEach((t) => {
              t.enabled = false;
            });
          }
        } else {
          setMicMuted(true);
          micMutedRef.current = true;
        }
      }

      connectWebSocket(targetRoomId, displayName, false);
    },
    [attachSpeakingTracker, connectWebSocket, ensureAudioContext, openMicrophone]
  );

  const stopScreenShare = useCallback(() => {
    const stream = screenStreamRef.current;
    screenStreamRef.current = null;
    setLocalScreenStream(null);
    setIsSharing(false);
    isSharingRef.current = false;

    for (const bundle of connectionsRef.current.values()) {
      if (bundle.screenVideoSender) {
        try {
          bundle.pc.removeTrack(bundle.screenVideoSender);
        } catch {
          // ignore
        }
        bundle.screenVideoSender = null;
      }
      if (bundle.screenAudioSender) {
        try {
          bundle.pc.removeTrack(bundle.screenAudioSender);
        } catch {
          // ignore
        }
        bundle.screenAudioSender = null;
      }
    }

    if (stream) {
      stream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
    }

    if (selfRef.current) {
      const updated: PeerInfo = {
        ...selfRef.current,
        isSharing: false,
        screenTitle: '',
        screenStreamId: null,
        hasScreenAudio: false,
      };
      selfRef.current = updated;
      setSelf(updated);
    }

    sendSignal({
      type: 'peer:update',
      patch: {
        isSharing: false,
        screenTitle: '',
        screenStreamId: null,
        hasScreenAudio: false,
      },
    });
  }, [sendSignal]);

  const startScreenShare = useCallback(
    async (presetOverride?: QualityPresetId) => {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        showNotice('Trình duyệt hiện tại không hỗ trợ chia sẻ màn hình.');
        return;
      }

      const activePresetId = presetOverride || qualityRef.current;
      const preset = getQualityPreset(activePresetId);
      setQualityPreset(activePresetId);
      qualityRef.current = activePresetId;

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            width: { ideal: preset.maxWidth, max: 3840 },
            height: { ideal: preset.maxHeight, max: 2160 },
            frameRate: { ideal: preset.maxFramerate, max: 60 },
          } as MediaTrackConstraints,
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 2,
            sampleRate: 48000,
          },
        });
      } catch (error) {
        showNotice(translateMediaError(error, 'screen'));
        return;
      }

      // Cleanly replace any existing share
      if (screenStreamRef.current) {
        stopScreenShare();
      }

      const videoTrack = stream.getVideoTracks()[0];
      const audioTrack = stream.getAudioTracks()[0] || null;
      if (!videoTrack) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      if ('contentHint' in videoTrack) {
        videoTrack.contentHint = preset.contentHint;
      }

      // Automatically stop sharing when user clicks browser's native "Stop sharing" bar
      videoTrack.onended = () => {
        stopScreenShare();
      };

      screenStreamRef.current = stream;
      setLocalScreenStream(stream);
      setIsSharing(true);
      isSharingRef.current = true;

      const screenTitle = videoTrack.label?.replace(/\s+/g, ' ').trim().slice(0, 64) || 'Màn hình PC';
      if (selfRef.current) {
        const updated: PeerInfo = {
          ...selfRef.current,
          isSharing: true,
          screenTitle,
          qualityPreset: activePresetId,
          screenStreamId: stream.id,
          hasScreenAudio: Boolean(audioTrack),
        };
        selfRef.current = updated;
        setSelf(updated);
      }

      // Broadcast metadata FIRST so peers classify incoming screen audio/video correctly
      sendSignal({
        type: 'peer:update',
        patch: {
          isSharing: true,
          screenTitle,
          qualityPreset: activePresetId,
          screenStreamId: stream.id,
          hasScreenAudio: Boolean(audioTrack),
        },
      });

      // Attach screen tracks to every connected peer with sharp quality tuning
      for (const bundle of connectionsRef.current.values()) {
        await attachLocalTracksToBundle(bundle);
      }
    },
    [attachLocalTracksToBundle, sendSignal, showNotice, stopScreenShare]
  );

  const changeQualityPreset = useCallback(
    async (presetId: QualityPresetId) => {
      const preset = getQualityPreset(presetId);
      setQualityPreset(presetId);
      qualityRef.current = presetId;

      if (selfRef.current) {
        const updated: PeerInfo = { ...selfRef.current, qualityPreset: presetId };
        selfRef.current = updated;
        setSelf(updated);
      }

      sendSignal({
        type: 'peer:update',
        patch: { qualityPreset: presetId },
      });

      if (!screenStreamRef.current) return;

      const videoTrack = screenStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        if ('contentHint' in videoTrack) {
          videoTrack.contentHint = preset.contentHint;
        }
        try {
          await videoTrack.applyConstraints({
            width: { ideal: preset.maxWidth },
            height: { ideal: preset.maxHeight },
            frameRate: { ideal: preset.maxFramerate, max: 60 },
          });
        } catch {
          // Some display tracks ignore runtime resolution constraints; bitrate tuning still applies
        }
      }

      for (const bundle of connectionsRef.current.values()) {
        if (bundle.screenVideoSender) {
          await applyScreenSenderQuality(bundle.screenVideoSender, preset, bundle.isRelay);
        }
      }

      showNotice(`Đã chuyển chất lượng: ${preset.label}`);
    },
    [sendSignal, showNotice]
  );

  const toggleMic = useCallback(async () => {
    ensureAudioContext();
    if (!micStreamRef.current) {
      const stream = await openMicrophone(audioSettingsRef.current);
      if (!stream) return;
      micStreamRef.current = stream;
      attachSpeakingTracker('self', stream);
      setMicMuted(false);
      micMutedRef.current = false;

      if (selfRef.current) {
        const updated: PeerInfo = { ...selfRef.current, micMuted: false, micStreamId: stream.id };
        selfRef.current = updated;
        setSelf(updated);
      }
      sendSignal({
        type: 'peer:update',
        patch: { micMuted: false, micStreamId: stream.id },
      });
      for (const bundle of connectionsRef.current.values()) {
        await attachLocalTracksToBundle(bundle);
      }
      return;
    }

    const nextMuted = !micMutedRef.current;
    micMutedRef.current = nextMuted;
    setMicMuted(nextMuted);

    micStreamRef.current.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });

    if (selfRef.current) {
      const updated: PeerInfo = { ...selfRef.current, micMuted: nextMuted };
      selfRef.current = updated;
      setSelf(updated);
    }

    sendSignal({
      type: 'peer:update',
      patch: { micMuted: nextMuted },
    });
  }, [attachLocalTracksToBundle, attachSpeakingTracker, ensureAudioContext, openMicrophone, sendSignal]);

  const toggleDeafen = useCallback(() => {
    ensureAudioContext();
    const nextDeafened = !deafenedRef.current;
    deafenedRef.current = nextDeafened;
    setDeafened(nextDeafened);

    if (selfRef.current) {
      const updated: PeerInfo = { ...selfRef.current, deafened: nextDeafened };
      selfRef.current = updated;
      setSelf(updated);
    }

    sendSignal({
      type: 'peer:update',
      patch: { deafened: nextDeafened },
    });
  }, [ensureAudioContext, sendSignal]);

  const updateAudioSettings = useCallback(
    async (partial: Partial<AudioSettings>) => {
      const next: AudioSettings = { ...audioSettingsRef.current, ...partial };
      audioSettingsRef.current = next;
      setAudioSettings(next);
      try {
        localStorage.setItem(AUDIO_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage failures
      }

      const inputChanged =
        partial.inputDeviceId !== undefined ||
        partial.echoCancellation !== undefined ||
        partial.noiseSuppression !== undefined ||
        partial.autoGainControl !== undefined;

      if (inputChanged && micStreamRef.current) {
        const newStream = await openMicrophone(next);
        if (newStream) {
          const oldStream = micStreamRef.current;
          micStreamRef.current = newStream;
          attachSpeakingTracker('self', newStream);

          const newTrack = newStream.getAudioTracks()[0];
          if (newTrack) {
            newTrack.enabled = !micMutedRef.current;
            for (const bundle of connectionsRef.current.values()) {
              if (bundle.micSender) {
                await bundle.micSender.replaceTrack(newTrack).catch(() => {});
              } else {
                bundle.micSender = bundle.pc.addTrack(newTrack, newStream);
              }
            }
          }

          if (selfRef.current) {
            const updated: PeerInfo = { ...selfRef.current, micStreamId: newStream.id };
            selfRef.current = updated;
            setSelf(updated);
          }
          sendSignal({
            type: 'peer:update',
            patch: { micStreamId: newStream.id },
          });

          oldStream.getTracks().forEach((t) => t.stop());
        }
      }
    },
    [attachSpeakingTracker, openMicrophone, sendSignal]
  );

  const setPeerVolume = useCallback((peerId: string, volume: number) => {
    const clamped = Math.max(0, Math.min(2, volume));
    setPeerVolumes((prev) => ({ ...prev, [peerId]: clamped }));
  }, []);

  const setScreenVolume = useCallback((peerId: string, volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    setScreenVolumes((prev) => ({ ...prev, [peerId]: clamped }));
  }, []);

  const getActiveStats = useCallback(async (peerId: string | null): Promise<StreamStats | null> => {
    // If watching our own shared screen (or no remote peer specified while sharing)
    if ((!peerId || peerId === selfRef.current?.id) && isSharingRef.current) {
      const firstBundle = Array.from(connectionsRef.current.values()).find((b) => b.screenVideoSender);
      const localTrack = screenStreamRef.current?.getVideoTracks()[0];
      const trackSettings = localTrack?.getSettings();
      if (!firstBundle) {
        return {
          width: trackSettings?.width || 0,
          height: trackSettings?.height || 0,
          fps: Math.round(trackSettings?.frameRate || 0),
          bitrateMbps: 0,
          codec: 'Chờ người xem',
          rttMs: null,
          packetLossPct: null,
          direction: 'outbound',
        };
      }
      const report = await firstBundle.pc.getStats();
      let width = trackSettings?.width || 0;
      let height = trackSettings?.height || 0;
      let fps = Math.round(trackSettings?.frameRate || 0);
      let bytesSent = 0;
      let ts = 0;
      let codecId = '';
      let rttMs: number | null = null;
      const codecs = new Map<string, string>();

      report.forEach((stat) => {
        if (stat.type === 'codec' && stat.mimeType) {
          codecs.set(stat.id, stat.mimeType.replace('video/', '').toUpperCase());
        }
        if (stat.type === 'outbound-rtp' && stat.kind === 'video') {
          if (stat.frameWidth) width = stat.frameWidth;
          if (stat.frameHeight) height = stat.frameHeight;
          if (stat.framesPerSecond) fps = Math.round(stat.framesPerSecond);
          if (stat.bytesSent) bytesSent = stat.bytesSent;
          if (stat.timestamp) ts = stat.timestamp;
          if (stat.codecId) codecId = stat.codecId;
        }
        if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && stat.currentRoundTripTime !== undefined) {
          rttMs = Math.round(stat.currentRoundTripTime * 1000);
        }
      });

      const cache = activeStatsCacheRef.current;
      let bitrateMbps = 0;
      const key = `out:${selfRef.current?.id || ''}`;
      if (cache.key === key && ts > cache.prevTs && bytesSent >= cache.prevBytes) {
        const dtSec = (ts - cache.prevTs) / 1000;
        bitrateMbps = ((bytesSent - cache.prevBytes) * 8) / dtSec / 1_000_000;
      }
      activeStatsCacheRef.current = { key, prevBytes: bytesSent, prevTs: ts };

      return {
        width,
        height,
        fps,
        bitrateMbps,
        codec: codecs.get(codecId) || 'AUTO',
        rttMs,
        packetLossPct: null,
        direction: 'outbound',
      };
    }

    if (!peerId) return null;
    const bundle = connectionsRef.current.get(peerId);
    if (!bundle) return null;

    const report = await bundle.pc.getStats();
    let width = 0;
    let height = 0;
    let fps = 0;
    let bytesReceived = 0;
    let ts = 0;
    let packetsLost = 0;
    let packetsReceived = 0;
    let framesDecoded = 0;
    let codecId = '';
    let rttMs: number | null = null;
    let activeLocalId = '';
    let activeRemoteId = '';
    const candidateTypes = new Map<string, string>();
    const codecs = new Map<string, string>();

    report.forEach((stat) => {
      if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
        if (stat.candidateType) candidateTypes.set(stat.id, stat.candidateType);
      }
      if (stat.type === 'codec' && stat.mimeType) {
        codecs.set(stat.id, stat.mimeType.replace('video/', '').toUpperCase());
      }
      if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
        if (stat.frameWidth) width = stat.frameWidth;
        if (stat.frameHeight) height = stat.frameHeight;
        if (stat.framesPerSecond) fps = Math.round(stat.framesPerSecond);
        if (stat.bytesReceived) bytesReceived = stat.bytesReceived;
        if (stat.framesDecoded) framesDecoded = stat.framesDecoded;
        if (stat.timestamp) ts = stat.timestamp;
        if (stat.packetsLost !== undefined) packetsLost = stat.packetsLost;
        if (stat.packetsReceived !== undefined) packetsReceived = stat.packetsReceived;
        if (stat.codecId) codecId = stat.codecId;
      }
      if (stat.type === 'candidate-pair' && (stat.state === 'succeeded' || stat.selected)) {
        if (stat.currentRoundTripTime !== undefined) {
          rttMs = Math.round(stat.currentRoundTripTime * 1000);
        }
        if (stat.localCandidateId && stat.remoteCandidateId && (!activeLocalId || stat.selected || stat.nominated)) {
          activeLocalId = stat.localCandidateId;
          activeRemoteId = stat.remoteCandidateId;
        }
      }
    });

    const isRelay =
      candidateTypes.get(activeLocalId) === 'relay' ||
      candidateTypes.get(activeRemoteId) === 'relay';

    const cache = activeStatsCacheRef.current;
    let bitrateMbps = 0;
    const key = `in:${peerId}`;
    if (cache.key === key && ts > cache.prevTs && bytesReceived >= cache.prevBytes) {
      const dtSec = (ts - cache.prevTs) / 1000;
      bitrateMbps = ((bytesReceived - cache.prevBytes) * 8) / dtSec / 1_000_000;
    }
    activeStatsCacheRef.current = { key, prevBytes: bytesReceived, prevTs: ts };

    const totalPackets = packetsReceived + packetsLost;
    const packetLossPct = totalPackets > 0 ? Math.max(0, (packetsLost / totalPackets) * 100) : 0;

    return {
      width,
      height,
      fps,
      bitrateMbps,
      codec: codecs.get(codecId) || 'AUTO',
      rttMs,
      packetLossPct,
      direction: 'inbound',
      bytesTransferred: bytesReceived,
      framesCount: framesDecoded,
      isRelay,
    };
  }, []);

  const leaveRoom = useCallback(() => {
    intentionalCloseRef.current = true;
    joinArgsRef.current = null;
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    sendSignal({ type: 'room:leave' });
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    for (const peerId of Array.from(connectionsRef.current.keys())) {
      closePeerConnection(peerId);
    }
    peersRef.current.clear();

    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }

    attachSpeakingTracker('self', null);
    setLocalScreenStream(null);
    setIsSharing(false);
    isSharingRef.current = false;
    setSelf(null);
    selfRef.current = null;
    setPeers([]);
    setRoomId(null);
    setActiveWatchedPeerId(null);
    setPhase('idle');
    setErrorMessage(null);
  }, [attachSpeakingTracker, closePeerConnection, sendSignal]);

  // Real-time audio level polling (~12Hz) for authentic speaking rings
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (trackersRef.current.size === 0) return;

      const nextLevels: Record<string, number> = {};
      let hasActive = false;

      for (const [key, tracker] of trackersRef.current.entries()) {
        if (key === 'self' && micMutedRef.current) {
          nextLevels[key] = 0;
          continue;
        }
        const peerInfo = peersRef.current.get(key);
        if (key !== 'self' && (peerInfo?.micMuted || deafenedRef.current)) {
          nextLevels[key] = 0;
          continue;
        }

        tracker.analyser.getByteFrequencyData(tracker.data);
        let sum = 0;
        const binCount = Math.min(24, tracker.data.length);
        for (let i = 0; i < binCount; i += 1) {
          sum += tracker.data[i];
        }
        const avg = sum / (binCount * 255);
        const normalized = avg > 0.06 ? Math.min(1, (avg - 0.06) / 0.35) : 0;
        nextLevels[key] = normalized;
        if (normalized > 0) hasActive = true;
      }

      setSpeakingLevels((prev) => {
        const prevHasActive = Object.values(prev).some((v) => v > 0);
        if (!hasActive && !prevHasActive) return prev;
        return nextLevels;
      });
    }, 85);

    return () => window.clearInterval(interval);
  }, []);

  // Keep WebSocket alive with periodic ping
  useEffect(() => {
    if (phase !== 'connected') return;
    const timer = window.setInterval(() => {
      sendSignal({ type: 'ping' });
    }, 20000);
    return () => window.clearInterval(timer);
  }, [phase, sendSignal]);

  // Clean up everything on unmount
  useEffect(() => {
    return () => {
      intentionalCloseRef.current = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      if (wsRef.current) wsRef.current.close();
      for (const peerId of Array.from(connectionsRef.current.keys())) {
        const bundle = connectionsRef.current.get(peerId);
        bundle?.pc.close();
      }
      connectionsRef.current.clear();
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
    };
  }, []);

  const retryPeerConnection = useCallback(
    (peerId: string) => {
      const bundle = connectionsRef.current.get(peerId);
      if (!bundle) {
        createOrGetPeerConnection(peerId);
        return;
      }
      const pc = bundle.pc;
      void (async () => {
        try {
          if (pc.signalingState !== 'stable') return;
          bundle.makingOffer = true;
          const offer = await pc.createOffer({ iceRestart: true });
          await pc.setLocalDescription(offer);
          sendSignal({
            type: 'rtc:offer',
            targetId: peerId,
            payload: pc.localDescription?.toJSON(),
          });
          showNotice('Đang thử kết nối lại hình ảnh...');
        } catch {
          // ignore
        } finally {
          bundle.makingOffer = false;
        }
      })();
    },
    [createOrGetPeerConnection, sendSignal, showNotice]
  );

  return {
    phase,
    errorMessage,
    noticeMessage,
    clearNotice,
    roomId,
    maxPeers,
    self,
    peers,
    micMuted,
    deafened,
    hasMicDevice,
    isSharing,
    qualityPreset,
    localScreenStream,
    remoteMicStreams,
    remoteScreenStreams,
    remoteScreenAudioStreams,
    peerConnectionStates,
    speakingLevels,
    audioSettings,
    peerVolumes,
    screenVolumes,
    activeWatchedPeerId,
    setActiveWatchedPeerId,
    retryPeerConnection,
    setPeerVolume,
    setScreenVolume,
    joinRoom,
    leaveRoom,
    toggleMic,
    toggleDeafen,
    startScreenShare,
    stopScreenShare,
    changeQualityPreset,
    updateAudioSettings,
    getActiveStats,
  };
}
