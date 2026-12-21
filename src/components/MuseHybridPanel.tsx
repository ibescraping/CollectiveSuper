import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Mic,
  MicOff,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Square,
  Wifi,
  XCircle
} from 'lucide-react';
import { apiAuthFetch } from '../utils/workspaceApi';
import { LocalReasoningPanel } from './LocalReasoningPanel';

type MuseStatus = {
  configured: boolean;
  model: string;
  voiceSessionPriceUsdPerMinute: number;
  serverSideKey: boolean;
  activeSessions: number;
  reasoningProvider?: {
    configured: boolean;
    availableModels: Array<{ modelId: string; lifecycleState: string }>;
  };
  chatgptConsumerSession?: {
    connectableAsServerProvider: boolean;
    explanation: string;
  };
};

type RpcIdentity = {
  id: string;
  tenant: string;
  kind: 'operator' | 'agent' | 'machine';
  label: string;
  capabilities: string[];
  revoked: boolean;
};

type RpcMessage = {
  messageId: string;
  box: 'inbox' | 'outbox' | 'dead_letter';
  verified: boolean;
  verificationError?: string;
  acknowledgedAt: string | null;
  envelope: {
    senderId: string;
    recipientId: string;
    messageType: string;
    correlationId: string;
    issuedAt: string;
    expiresAt: string;
    llmTokensUsed: 0;
    payload: Record<string, unknown>;
  };
};

type AndroidDevice = {
  serial: string;
  model: string;
  manufacturer: string;
  androidRelease: string;
  apiLevel: string;
  abis: string[];
  buildType: string;
  debuggable: boolean;
};

type BridgeHealth = {
  ok: boolean;
  service: string;
  bind: string;
  frida: { installed: boolean; version: string | null; error?: string | null };
  observer: boolean;
  allowedPackageCount: number;
  activeSessions: number;
};

type FridaSession = {
  id: string;
  serial: string;
  package: string;
  status: string;
  exitCode: number | null;
  startedAt: number;
  log: string;
};

function makeRealtimeEvent(type: string, fields: Record<string, unknown> = {}) {
  return {
    event_id: 'evt_' + crypto.randomUUID(),
    type,
    message: { type, ...fields }
  };
}

function pcmFloatToBase64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(index * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + 0x4000, bytes.length)));
  }
  return btoa(binary);
}

function pcmBase64ToFloat(encoded: string): Float32Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(Math.floor(bytes.length / 2));
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = view.getInt16(index * 2, true) / 0x8000;
  }
  return samples;
}

async function bridgeRequest<T>(
  baseUrl: string,
  token: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(new URL(path, baseUrl), {
    ...init,
    credentials: 'omit',
    headers: {
      Authorization: 'Bearer ' + token.trim(),
      'Content-Type': 'application/json',
      ...(init?.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || 'Local Android bridge returned HTTP ' + response.status);
  }
  return body as T;
}

export const MuseHybridPanel: React.FC = () => {
  const [museStatus, setMuseStatus] = useState<MuseStatus | null>(null);
  const [museStatusError, setMuseStatusError] = useState<string | null>(null);
  const [costAcknowledged, setCostAcknowledged] = useState(false);
  const [voiceState, setVoiceState] = useState<'idle' | 'connecting' | 'listening' | 'speaking' | 'thinking' | 'blocked' | 'error'>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState('');

  const [bridgeUrl, setBridgeUrl] = useState('http://127.0.0.1:8766');
  const [bridgeToken, setBridgeToken] = useState('');
  const [bridgeHealth, setBridgeHealth] = useState<BridgeHealth | null>(null);
  const [devices, setDevices] = useState<AndroidDevice[]>([]);
  const [selectedSerial, setSelectedSerial] = useState('');
  const [packages, setPackages] = useState<string[]>([]);
  const [selectedPackage, setSelectedPackage] = useState('');
  const [ownerAuthorized, setOwnerAuthorized] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeNotice, setBridgeNotice] = useState<string | null>(null);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [fridaSession, setFridaSession] = useState<FridaSession | null>(null);
  const [sessionBusy, setSessionBusy] = useState(false);

  const [rpcIdentities, setRpcIdentities] = useState<RpcIdentity[]>([]);
  const [rpcMessages, setRpcMessages] = useState<RpcMessage[]>([]);
  const [rpcRecipientId, setRpcRecipientId] = useState('');
  const [rpcDraft, setRpcDraft] = useState('');
  const [rpcBusy, setRpcBusy] = useState(false);
  const [rpcError, setRpcError] = useState<string | null>(null);
  const [rpcNotice, setRpcNotice] = useState<string | null>(null);
  const [museCodeToken, setMuseCodeToken] = useState<string | null>(null);
  const [museCodeTokenId, setMuseCodeTokenId] = useState<string | null>(null);
  const [museCodeEnrollBusy, setMuseCodeEnrollBusy] = useState(false);
  const [museCodeEnrollNotice, setMuseCodeEnrollNotice] = useState<string | null>(null);
  const [museCodeEnrollError, setMuseCodeEnrollError] = useState<string | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const mutedGainRef = useRef<GainNode | null>(null);
  const audioNodesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const playbackCursorRef = useRef(0);
  const userTranscriptRef = useRef('');
  const assistantTranscriptRef = useRef('');
  const sessionTicketRef = useRef('');
  const sessionReadyRef = useRef(false);

  const loadMuseStatus = useCallback(async () => {
    setMuseStatusError(null);
    try {
      const response = await apiAuthFetch('/api/sef/muse/status');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Muse status request failed.');
      setMuseStatus(data as MuseStatus);
    } catch (error) {
      setMuseStatusError(error instanceof Error ? error.message : 'Muse status unavailable.');
    }
  }, []);

  useEffect(() => {
    void loadMuseStatus();
    return () => {
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Panel unmounted');
      processorRef.current?.disconnect();
      sourceRef.current?.disconnect();
      mutedGainRef.current?.disconnect();
      streamRef.current?.getTracks().forEach(track => track.stop());
      audioNodesRef.current.forEach(node => {
        try { node.stop(); } catch { /* already stopped */ }
      });
      const context = contextRef.current;
      if (context && context.state !== 'closed') void context.close();
    };
  }, [loadMuseStatus]);

  const clearPlayback = useCallback(() => {
    audioNodesRef.current.forEach(node => {
      try { node.stop(); } catch { /* already stopped */ }
    });
    audioNodesRef.current.clear();
    playbackCursorRef.current = 0;
  }, []);

  const stopVoice = useCallback((reason?: string) => {
    const socket = socketRef.current;
    socketRef.current = null;
    sessionReadyRef.current = false;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(makeRealtimeEvent('response.cancel')));
      socket.close(1000, reason || 'Stopped by operator');
    } else if (socket && socket.readyState < WebSocket.CLOSING) {
      socket.close(1000, reason || 'Stopped by operator');
    }
    processorRef.current?.disconnect();
    processorRef.current = null;
    sourceRef.current?.disconnect();
    sourceRef.current = null;
    mutedGainRef.current?.disconnect();
    mutedGainRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    clearPlayback();
    const context = contextRef.current;
    contextRef.current = null;
    if (context && context.state !== 'closed') void context.close();
    setVoiceState('idle');
  }, [clearPlayback]);

  const recordVoiceBlock = useCallback(async (requestText: string, violationType: string) => {
    try {
      await apiAuthFetch('/api/sef/filter-intelligence/challenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationUnderway: 'Muse Realtime Voice turn',
          requestSegment: requestText || '(voice transcript unavailable)',
          returnedMessage: 'Muse Realtime Voice safety_violation: ' + violationType,
          interruptionScope: 'GENERATION'
        })
      });
    } catch {
      // The voice UI still reports the provider block if diagnostic persistence is unavailable.
    }
  }, []);

  const startVoice = useCallback(async () => {
    if (!costAcknowledged) {
      setVoiceError('Acknowledge the metered Meta Realtime Voice session cost before connecting.');
      return;
    }
    if (!museStatus?.configured) {
      setVoiceError('The server-side MODEL_API_KEY is not configured.');
      return;
    }
    if (!museStatus.reasoningProvider?.configured) {
      setVoiceError('The existing server-side Gemini reasoning provider is not operational.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError('This browser does not expose microphone capture in the current security context.');
      return;
    }

    setVoiceError(null);
    sessionReadyRef.current = false;
    setTranscript('');
    userTranscriptRef.current = '';
    assistantTranscriptRef.current = '';
    setVoiceState('connecting');

    try {
      const ticketResponse = await apiAuthFetch('/api/sef/muse/voice-ticket', { method: 'POST' });
      const ticketBody = await ticketResponse.json();
      if (!ticketResponse.ok || typeof ticketBody.ticket !== 'string') {
        throw new Error(ticketBody.error || 'Voice ticket could not be issued.');
      }
      sessionTicketRef.current = ticketBody.ticket;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      streamRef.current = stream;

      const context = new AudioContext({ sampleRate: 24000 });
      if (context.sampleRate !== 24000) {
        await context.close();
        throw new Error('The browser audio device did not accept the required 24 kHz PCM sample rate.');
      }
      contextRef.current = context;
      await context.resume();

      const source = context.createMediaStreamSource(stream);
      sourceRef.current = source;
      const processor = context.createScriptProcessor(1024, 1, 1);
      processorRef.current = processor;
      const mutedGain = context.createGain();
      mutedGain.gain.value = 0;
      mutedGainRef.current = mutedGain;
      source.connect(processor);
      processor.connect(mutedGain);
      mutedGain.connect(context.destination);

      const socketProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(socketProtocol + '//' + window.location.host + '/ws/muse-voice');
      socketRef.current = socket;

      socket.onopen = () => {
        socket.send(JSON.stringify({ type: 'auth', ticket: sessionTicketRef.current }));
      };

      socket.onmessage = event => {
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const message = typeof payload.message === 'object' && payload.message !== null
          ? payload.message as Record<string, unknown>
          : payload;
        const type = String(message.type || payload.type || '');

        if (type === 'status') {
          if (payload.status === 'connected') {
            sessionReadyRef.current = true;
            setVoiceState('listening');
          } else if (payload.status === 'reasoning') {
            setVoiceState('thinking');
          } else if (payload.status === 'upstream_closed') {
            setVoiceState('idle');
          }
        } else if (type === 'session.created') {
          sessionReadyRef.current = true;
          setVoiceState('listening');
        } else if (type === 'conversation.item.input_audio_transcription.delta') {
          const delta = typeof message.delta === 'string' ? message.delta : '';
          if (delta) {
            userTranscriptRef.current = (userTranscriptRef.current + delta).slice(-4000);
          }
        } else if (type === 'conversation.item.input_audio_transcription.completed') {
          const userText = typeof message.transcript === 'string'
            ? message.transcript.slice(0, 4000)
            : userTranscriptRef.current;
          userTranscriptRef.current = userText;
          setTranscript(current => current + (current ? '\n' : '') + 'You: ' + userText);
        } else if (type === 'response.output_audio_transcript.delta') {
          const delta = typeof message.delta === 'string' ? message.delta : '';
          assistantTranscriptRef.current = (assistantTranscriptRef.current + delta).slice(-4000);
        } else if (type === 'response.output_audio_transcript.done') {
          const completed = typeof message.transcript === 'string'
            ? message.transcript
            : assistantTranscriptRef.current;
          assistantTranscriptRef.current = '';
          if (completed) {
            setTranscript(current => current + (current ? '\n' : '') + 'Muse: ' + completed);
          }
        } else if (type === 'response.output_audio.delta') {
          const encoded = typeof message.delta === 'string' ? message.delta : '';
          const audioContext = contextRef.current;
          if (encoded && audioContext) {
            try {
              const samples = pcmBase64ToFloat(encoded);
              const stableSamples = new Float32Array(samples.length);
              stableSamples.set(samples);
              const buffer = audioContext.createBuffer(1, stableSamples.length, 24000);
              buffer.copyToChannel(stableSamples, 0);
              const node = audioContext.createBufferSource();
              node.buffer = buffer;
              node.connect(audioContext.destination);
              audioNodesRef.current.add(node);
              const startAt = Math.max(audioContext.currentTime, playbackCursorRef.current);
              node.start(startAt);
              playbackCursorRef.current = startAt + buffer.duration;
              setVoiceState('speaking');
              node.onended = () => {
                audioNodesRef.current.delete(node);
                if (audioNodesRef.current.size === 0 && socketRef.current === socket) {
                  setVoiceState('listening');
                }
              };
            } catch (error) {
              setVoiceError(error instanceof Error ? error.message : 'PCM audio playback decoding failed.');
            }
          }
        } else if (type === 'input_audio_buffer.speech_started') {
          clearPlayback();
          setVoiceState('listening');
        } else if (type === 'conversation.delegation.created') {
          setVoiceState('thinking');
        } else if (type === 'safety_violation') {
          const violationType = String(message.violation_type || payload.violationType || 'UNKNOWN');
          setVoiceState('blocked');
          setVoiceError('Muse Realtime Voice blocked this turn (' + violationType + '). The block was logged for independent review; no automatic retry was attempted.');
          void recordVoiceBlock(userTranscriptRef.current, violationType);
        } else if (type === 'response.done') {
          if (audioNodesRef.current.size === 0) setVoiceState('listening');
        } else if (type === 'error') {
          const errorValue = typeof message.error === 'object' && message.error !== null
            ? (message.error as Record<string, unknown>).message
            : message.error;
          setVoiceError(String(errorValue || payload.error || 'Muse voice connection error.'));
          setVoiceState('error');
        }
      };

      socket.onerror = () => {
        setVoiceError('Muse Realtime Voice WebSocket failed. Check the server-side key, provider status, and relay logs.');
        setVoiceState('error');
      };
      socket.onclose = event => {
        if (socketRef.current === socket) {
          socketRef.current = null;
          sessionReadyRef.current = false;
          processorRef.current?.disconnect();
          processorRef.current = null;
          sourceRef.current?.disconnect();
          sourceRef.current = null;
          mutedGainRef.current?.disconnect();
          mutedGainRef.current = null;
          streamRef.current?.getTracks().forEach(track => track.stop());
          streamRef.current = null;
          clearPlayback();
          const audioContext = contextRef.current;
          contextRef.current = null;
          if (audioContext && audioContext.state !== 'closed') void audioContext.close();
          setVoiceState(current => current === 'blocked' || current === 'error' ? current : 'idle');
          if (event.code !== 1000 && event.code !== 1001) {
            setVoiceError('Voice session ended with WebSocket close code ' + event.code + '.');
          }
        }
      };

      processor.onaudioprocess = audioEvent => {
        if (socket.readyState !== WebSocket.OPEN || !sessionReadyRef.current) return;
        const audio = audioEvent.inputBuffer.getChannelData(0);
        socket.send(JSON.stringify(makeRealtimeEvent('input_audio_buffer.append', {
          audio: pcmFloatToBase64(audio)
        })));
      };
    } catch (error) {
      stopVoice('Voice session setup failed');
      setVoiceState('error');
      setVoiceError(error instanceof Error ? error.message : 'Unable to start Muse Realtime Voice.');
    }
  }, [clearPlayback, costAcknowledged, museStatus, recordVoiceBlock, stopVoice]);

  const loadLocalRpc = useCallback(async () => {
    setRpcError(null);
    try {
      const [identityResponse, messageResponse] = await Promise.all([
        apiAuthFetch('/api/sef/big5/identities'),
        apiAuthFetch('/api/sef/big5/messages')
      ]);
      const [identityData, messageData] = await Promise.all([
        identityResponse.json(),
        messageResponse.json()
      ]);
      if (!identityResponse.ok) throw new Error(identityData.error || 'BIG5 identity query failed.');
      if (!messageResponse.ok) throw new Error(messageData.error || 'BIG5 mailbox query failed.');
      const identities = (Array.isArray(identityData) ? identityData : [])
        .filter((identity: RpcIdentity) => !identity.revoked);
      const messages = (Array.isArray(messageData) ? messageData : [])
        .filter((record: RpcMessage) =>
          record.envelope?.payload?.channel === 'muse-hybrid' &&
          record.envelope?.payload?.kind === 'rpc-chat'
        );
      setRpcIdentities(identities);
      setRpcMessages(messages.slice(0, 100));
      if (!rpcRecipientId) {
        const candidate = identities.find((identity: RpcIdentity) => identity.kind === 'agent')
          || identities.find((identity: RpcIdentity) => identity.id !== 'operator:root-admin');
        if (candidate) setRpcRecipientId(candidate.id);
      }
    } catch (error) {
      setRpcError(error instanceof Error ? error.message : 'BIG5 local RPC is unavailable.');
    }
  }, [rpcRecipientId]);

  const enrollMuseCodeRpc = useCallback(async () => {
    setMuseCodeEnrollBusy(true);
    setMuseCodeEnrollError(null);
    setMuseCodeEnrollNotice(null);
    setMuseCodeToken(null);
    setMuseCodeTokenId(null);
    try {
      const response = await apiAuthFetch('/api/sef/big5/muse-code/enroll', { method: 'POST' });
      const data = await response.json();
      if (!response.ok || !data.ok || typeof data.token !== 'string') {
        throw new Error(data.error || 'Muse Code BIG5 enrollment failed.');
      }
      setMuseCodeToken(data.token);
      setMuseCodeTokenId(String(data.tokenId || ''));
      setMuseCodeEnrollNotice('Muse Code received its dedicated agent:muse-code identity and a scoped 7-day RPC token. Copy the token once and store it in the private file below.');
      await loadLocalRpc();
    } catch (error) {
      setMuseCodeEnrollError(error instanceof Error ? error.message : 'Muse Code BIG5 enrollment failed.');
    } finally {
      setMuseCodeEnrollBusy(false);
    }
  }, [loadLocalRpc]);

  const copyMuseCodeToken = useCallback(async () => {
    if (!museCodeToken) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this browser context.');
      await navigator.clipboard.writeText(museCodeToken);
      setMuseCodeToken(null);
      setMuseCodeEnrollNotice('Token copied once. In a terminal, save it to ~/.local/state/muse-android-bridge/big5-agent.token with mode 600.');
    } catch (error) {
      setMuseCodeEnrollError(error instanceof Error ? error.message : 'Unable to copy the one-time token.');
    }
  }, [museCodeToken]);

  const sendLocalRpc = useCallback(async () => {
    const messageText = rpcDraft.trim();
    if (!messageText || !rpcRecipientId) return;
    setRpcBusy(true);
    setRpcError(null);
    setRpcNotice(null);
    try {
      const response = await apiAuthFetch('/api/sef/big5/messages/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipientId: rpcRecipientId,
          messageType: 'PROGRESS_REPORT',
          capabilityAuthorization: '*',
          payload: {
            protocol: 'MUSE_HYBRID_RPC/1.0',
            channel: 'muse-hybrid',
            kind: 'rpc-chat',
            text: messageText.slice(0, 4000),
            source: 'muse-hybrid-panel',
            sentAt: new Date().toISOString(),
            llmTokensUsed: 0
          }
        })
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'BIG5 message dispatch failed.');
      setRpcDraft('');
      setRpcNotice('Ed25519-signed BIG5 message dispatched. Local transport used 0 model tokens.');
      await loadLocalRpc();
    } catch (error) {
      setRpcError(error instanceof Error ? error.message : 'BIG5 message dispatch failed.');
    } finally {
      setRpcBusy(false);
    }
  }, [rpcDraft, rpcRecipientId, loadLocalRpc]);

  useEffect(() => {
    void loadLocalRpc();
    const timer = window.setInterval(() => void loadLocalRpc(), 4000);
    return () => window.clearInterval(timer);
  }, [loadLocalRpc]);

  const connectBridge = useCallback(async () => {
    if (!bridgeToken.trim()) {
      setBridgeError('Enter the token from ~/.local/state/muse-android-bridge/operator.token.');
      return;
    }
    setBridgeBusy(true);
    setBridgeError(null);
    setBridgeNotice(null);
    try {
      const health = await bridgeRequest<BridgeHealth>(bridgeUrl, bridgeToken, '/v1/health');
      const deviceResult = await bridgeRequest<{ devices: AndroidDevice[] }>(bridgeUrl, bridgeToken, '/v1/devices');
      setBridgeHealth(health);
      setDevices(deviceResult.devices || []);
      setSelectedSerial(deviceResult.devices?.[0]?.serial || '');
      setPackages([]);
      setSelectedPackage('');
      setBridgeNotice('Connected to the local bridge. The AI Studio cloud preview remains a separate instrumentation target.');
    } catch (error) {
      setBridgeHealth(null);
      setDevices([]);
      setBridgeError(error instanceof Error ? error.message : 'Local Android bridge connection failed.');
    } finally {
      setBridgeBusy(false);
    }
  }, [bridgeUrl, bridgeToken]);

  const loadPackages = useCallback(async () => {
    if (!selectedSerial || !bridgeToken.trim()) return;
    setBridgeBusy(true);
    setBridgeError(null);
    try {
      const result = await bridgeRequest<{ eligible: string[] }>(
        bridgeUrl,
        bridgeToken,
        '/v1/packages?serial=' + encodeURIComponent(selectedSerial)
      );
      setPackages(result.eligible || []);
      setSelectedPackage(result.eligible?.[0] || '');
      if (!result.eligible?.length) setBridgeNotice('No allowlisted third-party application was found on this device.');
    } catch (error) {
      setBridgeError(error instanceof Error ? error.message : 'Android package discovery failed.');
    } finally {
      setBridgeBusy(false);
    }
  }, [bridgeUrl, bridgeToken, selectedSerial]);

  const startFrida = useCallback(async () => {
    if (!selectedSerial || !selectedPackage || !ownerAuthorized) {
      setBridgeError('Select an owned test application and confirm written authorization.');
      return;
    }
    setSessionBusy(true);
    setBridgeError(null);
    try {
      const result = await bridgeRequest<{ id: string; status: string }>(
        bridgeUrl,
        bridgeToken,
        '/v1/sessions/start',
        {
          method: 'POST',
          body: JSON.stringify({
            serial: selectedSerial,
            package: selectedPackage,
            ownerAuthorized: true
          })
        }
      );
      setFridaSession({
        id: result.id,
        serial: selectedSerial,
        package: selectedPackage,
        status: result.status,
        exitCode: null,
        startedAt: Date.now() / 1000,
        log: ''
      });
    } catch (error) {
      setBridgeError(error instanceof Error ? error.message : 'Frida observation session failed to start.');
    } finally {
      setSessionBusy(false);
    }
  }, [bridgeUrl, bridgeToken, ownerAuthorized, selectedPackage, selectedSerial]);

  const stopFrida = useCallback(async () => {
    if (!fridaSession) return;
    setSessionBusy(true);
    try {
      await bridgeRequest<{ status: string }>(
        bridgeUrl,
        bridgeToken,
        '/v1/sessions/' + encodeURIComponent(fridaSession.id) + '/stop',
        { method: 'POST', body: '{}' }
      );
      setFridaSession(current => current ? { ...current, status: 'stopped' } : current);
    } catch (error) {
      setBridgeError(error instanceof Error ? error.message : 'Unable to stop the Frida observation session.');
    } finally {
      setSessionBusy(false);
    }
  }, [bridgeUrl, bridgeToken, fridaSession]);

  useEffect(() => {
    if (!fridaSession || fridaSession.status === 'stopped' || fridaSession.status === 'exited') return;
    const timer = window.setInterval(() => {
      void bridgeRequest<FridaSession>(
        bridgeUrl,
        bridgeToken,
        '/v1/sessions/' + encodeURIComponent(fridaSession.id)
      ).then(value => {
        setFridaSession(current => current ? { ...current, ...value } : current);
      }).catch(error => {
        setBridgeError(error instanceof Error ? error.message : 'Frida session status update failed.');
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [bridgeUrl, bridgeToken, fridaSession?.id, fridaSession?.status]);

  const reasoningReady = Boolean(museStatus?.reasoningProvider?.configured);
  const voiceReady = Boolean(museStatus?.configured && reasoningReady);
  const voiceStatusClass = voiceState === 'error' || voiceState === 'blocked'
    ? 'text-rose-600 dark:text-rose-400'
    : voiceState === 'listening' || voiceState === 'speaking' || voiceState === 'thinking'
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-amber-600 dark:text-amber-400';

  return (
    <div className="space-y-5">
      <LocalReasoningPanel />
      <section className="rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              <Activity className="h-4 w-4 text-violet-500" />
              Muse Hybrid — voice and reasoning
            </div>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-neutral-500">
              Meta Muse Realtime Voice handles speech. The existing server-side Gemini integration handles delegated project reasoning. Provider keys remain server-side; the ChatGPT consumer session is not exposed as an app API.
            </p>
          </div>
          <button
            onClick={() => void loadMuseStatus()}
            className="inline-flex items-center gap-2 self-start rounded-md border border-neutral-300 px-3 py-2 text-xs dark:border-neutral-700"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh provider status
          </button>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <div className="rounded-lg bg-neutral-50 p-3 dark:bg-neutral-950">
            <div className="text-[10px] uppercase tracking-wider text-neutral-500">Muse Realtime Voice</div>
            <div className={'mt-1 text-sm font-semibold ' + (museStatus?.configured ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400')}>
              {museStatus ? (museStatus.configured ? 'Server key configured' : 'MODEL_API_KEY missing') : 'Checking'}
            </div>
          </div>
          <div className="rounded-lg bg-neutral-50 p-3 dark:bg-neutral-950">
            <div className="text-[10px] uppercase tracking-wider text-neutral-500">Reasoning provider</div>
            <div className={'mt-1 text-sm font-semibold ' + (reasoningReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400')}>
              {reasoningReady ? 'Gemini operational' : 'Gemini unavailable'}
            </div>
            <div className="mt-1 text-[10px] text-neutral-500">
              {museStatus?.reasoningProvider?.availableModels.map(model => model.modelId).join(', ') || 'No operational model reported'}
            </div>
          </div>
          <div className="rounded-lg bg-neutral-50 p-3 dark:bg-neutral-950">
            <div className="text-[10px] uppercase tracking-wider text-neutral-500">Voice session rate</div>
            <div className="mt-1 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              $0.02 / connected minute
            </div>
            <div className="mt-1 text-[10px] text-neutral-500">Gemini reasoning usage may incur separate provider charges.</div>
          </div>
        </div>
        {museStatusError && <p className="mt-3 text-xs text-rose-600">{museStatusError}</p>}

        <div className="mt-5 flex flex-col items-center gap-4 rounded-xl border border-neutral-200 bg-gradient-to-b from-violet-50 to-white p-6 dark:border-neutral-800 dark:from-violet-950/20 dark:to-neutral-950">
          <div className={'relative flex h-32 w-32 items-center justify-center rounded-full border border-violet-300 bg-gradient-to-br from-violet-400 via-fuchsia-500 to-indigo-600 shadow-xl ' + (voiceState === 'speaking' ? 'animate-pulse' : '')}>
            <div className="absolute inset-3 rounded-full border border-white/60" />
            <div className="absolute inset-6 rounded-full border border-white/30" />
            <div className="absolute inset-9 rounded-full bg-white/25 blur-md" />
            <div className="relative text-center text-xs font-bold tracking-[0.2em] text-white">MUSE</div>
          </div>
          <div className="text-center">
            <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Muse Hybrid avatar</div>
            <div className={'mt-1 text-xs capitalize ' + voiceStatusClass}>{voiceState}</div>
            <div className="mt-1 max-w-2xl text-[10px] text-neutral-500">
              Custom voice-reactive avatar surface. Meta’s proprietary app avatar assets/runtime are not exposed through the Realtime Voice API.
            </div>
          </div>

          {voiceState === 'idle' || voiceState === 'error' || voiceState === 'blocked' ? (
            <button
              onClick={() => void startVoice()}
              disabled={!voiceReady}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Mic className="h-4 w-4" /> Start voice session
            </button>
          ) : (
            <button onClick={() => stopVoice()} className="inline-flex items-center gap-2 rounded-lg bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white">
              <MicOff className="h-4 w-4" /> Stop voice session
            </button>
          )}

          <label className="flex max-w-xl items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
            <input
              type="checkbox"
              checked={costAcknowledged}
              onChange={event => setCostAcknowledged(event.target.checked)}
              className="mt-0.5"
            />
            I acknowledge that Meta bills the Realtime Voice session while connected, including silence.
          </label>
          {voiceError && (
            <div className="flex w-full max-w-3xl items-start gap-2 rounded-md border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{voiceError}</span>
            </div>
          )}
          {transcript && (
            <pre className="max-h-56 w-full max-w-3xl overflow-auto whitespace-pre-wrap rounded-md bg-neutral-950 p-3 text-xs text-neutral-100">
              {transcript}
            </pre>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              <Activity className="h-4 w-4 text-emerald-500" />
              BIG5 local agent RPC — zero model tokens
            </div>
            <p className="mt-1 max-w-3xl text-xs text-neutral-500">
              Existing Ed25519-signed, tenant-bound, replay-protected mailbox. Messages are durable control-plane traffic and do not invoke Muse, Gemini, or another language model.
            </p>
          </div>
          <button onClick={() => void loadLocalRpc()} disabled={rpcBusy}
            className="inline-flex items-center gap-2 self-start rounded-md border border-neutral-300 px-3 py-2 text-xs dark:border-neutral-700">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh mailbox
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={() => void enrollMuseCodeRpc()}
            disabled={museCodeEnrollBusy}
            className="rounded-md border border-violet-300 px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-50 disabled:opacity-50 dark:border-violet-800 dark:text-violet-300 dark:hover:bg-violet-950/30"
          >
            {museCodeEnrollBusy ? 'Enrolling…' : 'Enroll / rotate Muse Code RPC identity'}
          </button>
          {museCodeToken && (
            <button
              onClick={() => void copyMuseCodeToken()}
              className="rounded-md bg-violet-700 px-3 py-2 text-xs font-semibold text-white"
            >
              Copy one-time BIG5 token
            </button>
          )}
          {museCodeTokenId && <span className="font-mono text-[10px] text-neutral-500">Token ID: {museCodeTokenId}</span>}
        </div>
        {museCodeEnrollNotice && <div className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">{museCodeEnrollNotice}</div>}
        {museCodeEnrollError && (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {museCodeEnrollError}
          </div>
        )}
        <p className="mt-1 text-[10px] text-neutral-500">
          The token is a scoped API credential, not an LLM token. Save the copied value to ~/.local/state/muse-android-bridge/big5-agent.token; the existing token is revoked when you re-enroll.
        </p>
        <div className="mt-3 grid gap-3 md:grid-cols-[1fr_2fr]">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-neutral-600 dark:text-neutral-400">Recipient identity</span>
            <select value={rpcRecipientId} onChange={event => setRpcRecipientId(event.target.value)}
              className="w-full rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-950">
              <option value="">Select enrolled agent or machine</option>
              {rpcIdentities.filter(identity => identity.id !== 'operator:root-admin').map(identity => (
                <option key={identity.id} value={identity.id}>
                  {identity.label} · {identity.kind} · {identity.id}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-neutral-600 dark:text-neutral-400">Message</span>
            <textarea value={rpcDraft} onChange={event => setRpcDraft(event.target.value)} rows={2} maxLength={4000}
              placeholder="Send an agent task, research update, or reply..."
              className="w-full rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-950" />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button onClick={() => void sendLocalRpc()} disabled={rpcBusy || !rpcRecipientId || !rpcDraft.trim()}
            className="rounded-md bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">
            {rpcBusy ? 'Dispatching…' : 'Send signed local message'}
          </button>
          <span className="text-[11px] font-mono text-neutral-500">
            Enrolled identities: {rpcIdentities.length} · Muse-channel messages: {rpcMessages.length} · LLM tokens: 0
          </span>
        </div>
        {rpcNotice && <div className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">{rpcNotice}</div>}
        {rpcError && (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {rpcError}
          </div>
        )}
        <div className="mt-4 max-h-72 space-y-2 overflow-auto">
          {rpcMessages.length === 0 ? (
            <div className="rounded-md bg-neutral-50 p-3 text-xs text-neutral-500 dark:bg-neutral-950">
              No messages in the Muse Hybrid RPC channel yet.
            </div>
          ) : rpcMessages.slice(0, 30).map(record => (
            <article key={record.messageId} className="rounded-md border border-neutral-200 p-3 text-xs dark:border-neutral-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                  {record.envelope.senderId} → {record.envelope.recipientId}
                </span>
                <span className="text-[10px] text-neutral-500">
                  {record.envelope.messageType} · {record.envelope.llmTokensUsed} tokens · {record.verified ? 'signature verified' : 'unverified'}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-neutral-700 dark:text-neutral-300">
                {String(record.envelope.payload.text || '')}
              </p>
              <div className="mt-1 text-[10px] text-neutral-500">
                {record.envelope.issuedAt} · {record.messageId}
              </div>
              {record.verificationError && <div className="mt-1 text-[10px] text-rose-600">{record.verificationError}</div>}
            </article>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
          <Smartphone className="h-4 w-4 text-sky-500" />
          Android + Frida observation bridge
        </div>
        <p className="mt-1 text-xs leading-relaxed text-neutral-500">
          Connect this panel to the loopback sidecar on Linux Mint. It instruments an explicitly allowlisted app you own or are authorized to test. Meta consumer apps and Android/Google system packages are excluded.
        </p>

        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_2fr]">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-neutral-600 dark:text-neutral-400">Local bridge URL</span>
            <input
              value={bridgeUrl}
              onChange={event => setBridgeUrl(event.target.value)}
              className="w-full rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 font-mono dark:border-neutral-700 dark:bg-neutral-950"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-neutral-600 dark:text-neutral-400">Local operator token</span>
            <input
              type="password"
              value={bridgeToken}
              onChange={event => setBridgeToken(event.target.value)}
              placeholder="Paste token from ~/.local/state/muse-android-bridge/operator.token"
              className="w-full rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 font-mono dark:border-neutral-700 dark:bg-neutral-950"
            />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={() => void connectBridge()}
            disabled={bridgeBusy}
            className="inline-flex items-center gap-2 rounded-md bg-neutral-900 px-3 py-2 text-xs font-semibold text-white dark:bg-neutral-100 dark:text-neutral-900 disabled:opacity-50"
          >
            <Wifi className="h-3.5 w-3.5" /> Connect local bridge
          </button>
          {bridgeHealth && (
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {bridgeHealth.bind} · Frida {bridgeHealth.frida.version || (bridgeHealth.frida.installed ? 'installed' : 'missing')}
            </span>
          )}
        </div>

        {bridgeHealth && (
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <div className="rounded-md bg-neutral-50 p-3 text-xs dark:bg-neutral-950">
              <div className="text-neutral-500">ADB devices</div>
              <div className="mt-1 font-semibold">{devices.length}</div>
            </div>
            <div className="rounded-md bg-neutral-50 p-3 text-xs dark:bg-neutral-950">
              <div className="text-neutral-500">Frida observer</div>
              <div className="mt-1 font-semibold">{bridgeHealth.observer ? 'Available' : 'Missing'}</div>
            </div>
            <div className="rounded-md bg-neutral-50 p-3 text-xs dark:bg-neutral-950">
              <div className="text-neutral-500">Active sessions</div>
              <div className="mt-1 font-semibold">{bridgeHealth.activeSessions}</div>
            </div>
          </div>
        )}

        {devices.length > 0 && (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-neutral-600 dark:text-neutral-400">Connected Android device</span>
              <select
                value={selectedSerial}
                onChange={event => {
                  setSelectedSerial(event.target.value);
                  setPackages([]);
                  setSelectedPackage('');
                }}
                className="w-full rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-950"
              >
                {devices.map(device => (
                  <option key={device.serial} value={device.serial}>
                    {device.model || device.serial} · API {device.apiLevel} · {device.serial}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end">
              <button
                onClick={() => void loadPackages()}
                disabled={bridgeBusy || !selectedSerial}
                className="rounded-md border border-neutral-300 px-3 py-2 text-xs font-semibold dark:border-neutral-700 disabled:opacity-50"
              >
                Discover allowlisted apps
              </button>
            </div>
          </div>
        )}

        {packages.length > 0 && (
          <div className="mt-4 space-y-3">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-neutral-600 dark:text-neutral-400">Owned test app package</span>
              <select
                value={selectedPackage}
                onChange={event => setSelectedPackage(event.target.value)}
                className="w-full rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 font-mono dark:border-neutral-700 dark:bg-neutral-950"
              >
                {packages.map(packageName => <option key={packageName} value={packageName}>{packageName}</option>)}
              </select>
            </label>
            <label className="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
              <input
                type="checkbox"
                checked={ownerAuthorized}
                onChange={event => setOwnerAuthorized(event.target.checked)}
                className="mt-0.5"
              />
              I own this app or have written authorization to run this test against it.
            </label>
            <button
              onClick={() => void startFrida()}
              disabled={sessionBusy || !ownerAuthorized || !selectedPackage}
              className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              <Activity className="h-3.5 w-3.5" /> Start fixed Frida observer
            </button>
          </div>
        )}

        {fridaSession && (
          <div className="mt-4 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                Frida session {fridaSession.id} · {fridaSession.status}
              </div>
              {fridaSession.status !== 'stopped' && fridaSession.status !== 'exited' && (
                <button
                  onClick={() => void stopFrida()}
                  disabled={sessionBusy}
                  className="inline-flex items-center gap-1.5 rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  <Square className="h-3 w-3" /> Stop session
                </button>
              )}
            </div>
            <div className="mt-1 break-all font-mono text-[10px] text-neutral-500">
              {fridaSession.package} · {fridaSession.serial} · Log: {fridaSession.log}
            </div>
            {fridaSession.status === 'exited' && (
              <div className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                Frida process exited with code {String(fridaSession.exitCode)}. Inspect the local session log.
              </div>
            )}
          </div>
        )}

        {bridgeNotice && <div className="mt-3 text-xs text-emerald-700 dark:text-emerald-400">{bridgeNotice}</div>}
        {bridgeError && (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> {bridgeError}
          </div>
        )}
        <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
          <div className="font-semibold">AI Studio cloud emulator limitation</div>
          <p className="mt-1">
            Google documents a browser-based Android emulator and browser-mediated device installation, not a local ADB endpoint for external Frida clients. This bridge currently uses ADB with a compatible frida-server and reports only devices actually visible to local ADB. It does not yet implement Frida Gadget remote-socket transport. Export the app source and test an owned debug build on a local emulator with frida-server; the AI Studio cloud preview remains unattached.
          </p>
          <p className="mt-1">
            This observer captures lifecycle, audio start/stop and WebView origin metadata only. It does not collect microphone payloads, credentials, cookies, private app files, or account data.
          </p>
        </div>
      </section>
    </div>
  );
};
