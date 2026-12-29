import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ApprovalDecision, AuraApp, AuraEvent, CharacterState, ElicitationValue, SpeechAudioEffects, VirtualMicSettings } from '../../main/types';

const labels: Record<CharacterState, string> = { waiting: 'Ready', listening: 'Listening', thinking: 'Thinking', executing: 'Working', answering: 'Answering', error: 'Connection issue' };
const effectsStart = '[[AURA_AUDIO_EFFECTS]]';
const effectsEnd = '[[/AURA_AUDIO_EFFECTS]]';
function parseAudioEffectBlock(raw: string): { text: string; effects?: SpeechAudioEffects } {
  const start = raw.indexOf(effectsStart);
  if (start < 0) {
    let held = 0;
    for (let size = Math.min(effectsStart.length - 1, raw.length); size > 0; size -= 1) {
      if (raw.endsWith(effectsStart.slice(0, size))) { held = size; break; }
    }
    return { text: held ? raw.slice(0, -held) : raw };
  }
  const end = raw.indexOf(effectsEnd, start + effectsStart.length);
  if (end < 0) return { text: raw.slice(0, start) };
  const payload = raw.slice(start + effectsStart.length, end).trim();
  let effects: SpeechAudioEffects | undefined;
  try {
    const parsed = JSON.parse(payload) as SpeechAudioEffects;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) effects = parsed;
  } catch { /* malformed control metadata is hidden and ignored */ }
  return { text: `${raw.slice(0, start)}${raw.slice(end + effectsEnd.length)}`.trimEnd(), effects };
}
async function setAudioSink(audio: HTMLAudioElement, sinkId: string): Promise<void> {
  const sinkable = audio as HTMLAudioElement & { setSinkId?: (deviceId: string) => Promise<void> };
  if (!sinkable.setSinkId) throw new Error('This Electron version cannot route audio to a selected device.');
  await sinkable.setSinkId(sinkId);
}
const defaultVirtualMicSettings: VirtualMicSettings = { enabled: false, microphoneId: '', outputId: '', microphoneVolume: 1, auraVolume: 1, monitorAura: true };

export default function App() {
  const [state, setState] = useState<CharacterState>('waiting');
  const [characterRevision, setCharacterRevision] = useState(0);
  const [asset, setAsset] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [suggestedApps, setSuggestedApps] = useState<AuraApp[]>([]);
  const [appsOpen, setAppsOpen] = useState(false);
  const [apps, setApps] = useState<AuraApp[]>([]);
  const [appSearch, setAppSearch] = useState('');
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsError, setAppsError] = useState('');
  const [approvals, setApprovals] = useState<Array<Extract<AuraEvent, { type: 'approval-request' }>>>([]);
  const approval = approvals[0] ?? null;
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [elicitation, setElicitation] = useState<Extract<AuraEvent, { type: 'elicitation-request' }> | null>(null);
  const [elicitationValues, setElicitationValues] = useState<Record<string, ElicitationValue>>({});
  const [elicitationBusy, setElicitationBusy] = useState(false);
  const [elicitationOpened, setElicitationOpened] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [showTextInput, setShowTextInput] = useState(false);
  const [overlaySize, setOverlaySize] = useState(300);
  const [resizeOpen, setResizeOpen] = useState(false);
  const resizeSliderRef = useRef<HTMLInputElement>(null);
  const [characterMenu, setCharacterMenu] = useState<{ x: number; y: number } | null>(null);
  const characterMenuRef = useRef<HTMLElement | null>(null);
  const [virtualMicSettings, setVirtualMicSettings] = useState<VirtualMicSettings>(defaultVirtualMicSettings);
  const recorder = useRef<MediaRecorder | null>(null);
  const recordingStream = useRef<MediaStream | null>(null);
  const silenceTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const autoSubmitRecording = useRef(false);
  const voiceDetected = useRef(false);
  const lastVoiceAt = useRef(0);
  const audioChunks = useRef<Blob[]>([]);
  const replyText = useRef('');
  const rawReplyText = useRef('');
  const audioEffects = useRef<SpeechAudioEffects | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const virtualSpeechAudio = useRef<HTMLAudioElement | null>(null);
  const virtualMicAudio = useRef<HTMLAudioElement | null>(null);
  const virtualMicStream = useRef<MediaStream | null>(null);
  const virtualMicSettingsRef = useRef<VirtualMicSettings>(defaultVirtualMicSettings);
  const audioUrl = useRef<string | null>(null);
  const speechActive = useRef(false);
  const assetRef = useRef<string | null>(null);
  const requestedState = useRef<CharacterState>('waiting');
  const displayedState = useRef<CharacterState | null>(null);
  const animationRunning = useRef(false);
  const mounted = useRef(true);
  const lastCharacterRevision = useRef(0);
  const drag = useRef<{ pointerX: number; pointerY: number; currentX: number; currentY: number; windowX?: number; windowY?: number; moved: boolean; beganOnCharacter: boolean } | null>(null);


  useEffect(() => {
    void window.aura.getState().then(setState).catch(() => undefined);
    void window.aura.getOverlaySize().then(setOverlaySize).catch(() => undefined);
    void window.aura.getEditorData().then((data) => {
      setShowTextInput(data.threadPreferences.showTextInput);
      const settings = data.virtualMic ?? defaultVirtualMicSettings;
      virtualMicSettingsRef.current = settings;
      setVirtualMicSettings(settings);
    }).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!resizeOpen) return;
    resizeSliderRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setResizeOpen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [resizeOpen]);
  useEffect(() => {
    requestedState.current = state;
    if (lastCharacterRevision.current !== characterRevision) {
      lastCharacterRevision.current = characterRevision;
      displayedState.current = null;
    }
    if (animationRunning.current) return;
    const show = (src: string | null) => { assetRef.current = src; if (mounted.current) setAsset(src); };
    // Let React commit and paint each GIF before starting its playback timer.
    // Otherwise a slow frame can consume part (or nearly all) of the measured
    // duration before the newly selected GIF is actually visible.
    const wait = async (durationMs: number) => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      // GIF timing metadata can include a little extra tail time compared with
      // Chromium's playback. Trim a small amount so the next state takes over
      // closer to the visible end of the transition.
      await new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, durationMs - 60)));
    };
    const run = async () => {
      if (animationRunning.current) return;
      animationRunning.current = true;
      try {
        if (displayedState.current === null) {
          const initial = requestedState.current;
          show(await window.aura.getCharacterAsset(initial, 'loop'));
          displayedState.current = initial;
        }
        while (mounted.current && displayedState.current !== requestedState.current) {
          const outgoingState = displayedState.current;
          if (!outgoingState) break;
          const outgoing = await window.aura.getCharacterAnimationAsset(outgoingState, 'transition_out').catch(() => null);
          if (!mounted.current) break;
          if (outgoing) { show(outgoing.src); await wait(outgoing.durationMs); }
          if (!mounted.current) break;
          const nextState: CharacterState = requestedState.current;
          const incoming = await window.aura.getCharacterAnimationAsset(nextState, 'transition_in').catch(() => null);
          if (!mounted.current) break;
          if (incoming) { show(incoming.src); await wait(incoming.durationMs); }
          if (!mounted.current) break;
          displayedState.current = nextState;
          if (requestedState.current === nextState) show(await window.aura.getCharacterAsset(nextState, 'loop'));
        }
      } catch { if (mounted.current) show(null); }
      finally {
        animationRunning.current = false;
        if (mounted.current && displayedState.current !== requestedState.current) void run();
      }
    };
    void run();
  }, [state, characterRevision]);
  useEffect(() => {
    const timer = setTimeout(() => {
      const extraHeight = ['.reply', '.error', '.app-suggestion'].reduce((total, selector) => {
        const element = document.querySelector<HTMLElement>(selector);
        if (!element) return total;
        const style = window.getComputedStyle(element);
        return total + element.getBoundingClientRect().height + (Number.parseFloat(style.marginTop) || 0) + (Number.parseFloat(style.marginBottom) || 0);
      }, 0);
      window.aura.setOverlayContentHeight(Math.ceil(extraHeight));
    }, 40);
    return () => clearTimeout(timer);
  }, [reply, error, showTextInput, suggestedApps]);
  useEffect(() => window.aura.onEvent((event: AuraEvent) => {
    if (event.type === 'state') {
      // Codex reports waiting as soon as its turn ends, while the voice reply is still playing.
      if (!(event.state === 'waiting' && speechActive.current)) setState(event.state);
    }
    else if (event.type === 'delta') {
      rawReplyText.current += event.text;
      const parsed = parseAudioEffectBlock(rawReplyText.current);
      replyText.current = parsed.text;
      if (parsed.effects) audioEffects.current = parsed.effects;
      setReply(parsed.text);
    }
    else if (event.type === 'message') {
      rawReplyText.current = event.text;
      const parsed = parseAudioEffectBlock(event.text);
      replyText.current = parsed.text;
      audioEffects.current = parsed.effects ?? null;
      setReply(parsed.text);
    }
    else if (event.type === 'approval-request') setApprovals((current) => [...current, event]);
    else if (event.type === 'app-suggestion') setSuggestedApps(event.apps);
    else if (event.type === 'elicitation-request') {
      setElicitation(event);
      setElicitationValues(Object.fromEntries(event.fields.flatMap((field) => field.defaultValue === undefined ? [] : [[field.name, field.defaultValue]])));
      setElicitationBusy(false);
      setElicitationOpened(false);
    }
    else if (event.type === 'character-changed') setCharacterRevision((revision) => revision + 1);
    else if (event.type === 'virtual-mic-settings-changed') {
      virtualMicSettingsRef.current = event.settings;
      setVirtualMicSettings(event.settings);
    }
    else if (event.type === 'overlay-settings-changed') setShowTextInput(event.showTextInput);
    else if (event.type === 'thread-reset') {
      stopSpeech();
      replyText.current = ''; rawReplyText.current = ''; audioEffects.current = null;
      setReply(''); setPrompt(''); setError(''); setBusy(false); setState('waiting');
      setApprovals([]); setElicitation(null);
      setSuggestedApps([]); setAppsOpen(false);
    }
    else if (event.type === 'turn-finished') {
      setBusy(false);
      if (event.status === 'failed') setError(event.error ?? 'Codex turn failed.');
      else if (event.status === 'interrupted') setError('Turn interrupted.');
      else if (replyText.current.trim()) void speakReply(replyText.current, audioEffects.current ?? undefined);
    }
  }), []);

  const stopSpeech = () => {
    speechActive.current = false;
    audio.current?.pause();
    audio.current = null;
    virtualSpeechAudio.current?.pause();
    virtualSpeechAudio.current = null;
    if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    audioUrl.current = null;
  };
  const stopVirtualMic = () => {
    virtualMicAudio.current?.pause();
    if (virtualMicAudio.current) virtualMicAudio.current.srcObject = null;
    virtualMicAudio.current = null;
    virtualMicStream.current?.getTracks().forEach((track) => track.stop());
    virtualMicStream.current = null;
  };
  useEffect(() => {
    let cancelled = false;
    stopVirtualMic();
    if (!virtualMicSettings.enabled) {
      window.aura.reportVirtualMicStatus(false, 'Virtual microphone is off.');
      return () => { cancelled = true; };
    }
    const startPassthrough = async () => {
      try {
        if (!virtualMicSettings.outputId) throw new Error('Choose VB-CABLE Input as the virtual microphone output in character settings.');
        const audioConstraints: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
        if (virtualMicSettings.microphoneId) audioConstraints.deviceId = { exact: virtualMicSettings.microphoneId };
        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return; }
        const passthrough = new Audio();
        passthrough.srcObject = stream;
        passthrough.volume = virtualMicSettings.microphoneVolume;
        await setAudioSink(passthrough, virtualMicSettings.outputId);
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return; }
        await passthrough.play();
        virtualMicStream.current = stream;
        virtualMicAudio.current = passthrough;
        window.aura.reportVirtualMicStatus(true, 'Physical microphone is live through VB-CABLE.');
      } catch (caught) {
        if (!cancelled) {
          const message = caught instanceof Error ? caught.message : String(caught);
          setError(`Virtual microphone failed: ${message}`);
          window.aura.reportVirtualMicStatus(false, `Virtual microphone failed: ${message}`);
        }
      }
    };
    void startPassthrough();
    return () => { cancelled = true; stopVirtualMic(); window.aura.reportVirtualMicStatus(false, 'Virtual microphone stopped.'); };
  }, [virtualMicSettings]);
  useLayoutEffect(() => {
    if (!characterMenu || !characterMenuRef.current) return;
    const bounds = characterMenuRef.current.getBoundingClientRect();
    const x = Math.max(8, Math.min(characterMenu.x, window.innerWidth - bounds.width - 8));
    const y = Math.max(8, Math.min(characterMenu.y, window.innerHeight - bounds.height - 8));
    if (x !== characterMenu.x || y !== characterMenu.y) setCharacterMenu({ x, y });
  }, [characterMenu]);
  const decideApproval = async (decision: ApprovalDecision) => {
    if (!approval || approvalBusy) return;
    setApprovalBusy(true);
    try {
      await window.aura.resolveApproval(approval.requestId, decision);
      setApprovals((current) => current.filter((item) => item.requestId !== approval.requestId));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setApprovals((current) => current.filter((item) => item.requestId !== approval.requestId));
    } finally { setApprovalBusy(false); }
  };
  const respondToElicitation = async (action: 'accept' | 'decline' | 'cancel') => {
    if (!elicitation || elicitationBusy) return;
    setElicitationBusy(true);
    try { await window.aura.respondToElicitation(elicitation.requestId, action, elicitationValues); }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    finally { setElicitation(null); setElicitationBusy(false); }
  };
  const openElicitationUrl = async () => {
    if (!elicitation?.url) return;
    try { await window.aura.openExternalUrl(elicitation.url); setElicitationOpened(true); }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
  };
  const speakReply = async (text: string, effects?: SpeechAudioEffects) => {
    stopSpeech();
    speechActive.current = true;
    setState('answering');
    try {
      const bytes = await window.aura.generateSpeech(text, effects);
      const copy = new Uint8Array(bytes.length);
      copy.set(bytes);
      const url = URL.createObjectURL(new Blob([copy.buffer], { type: 'audio/mpeg' }));
      audioUrl.current = url;
      const player = new Audio(url);
      const settings = virtualMicSettingsRef.current;
      let localPlaybackEnded = false;
      let virtualPlaybackEnded = !settings.enabled || !settings.outputId;
      player.muted = settings.enabled && !settings.monitorAura;
      audio.current = player;
      const finish = () => {
        if (audio.current !== player || !localPlaybackEnded || !virtualPlaybackEnded) return;
        stopSpeech();
        setState('waiting');
      };
      player.onended = () => { localPlaybackEnded = true; finish(); };
      player.onerror = () => {
        localPlaybackEnded = true;
        setError('Could not play the generated voice audio.');
        finish();
      };
      if (settings.enabled && settings.outputId) {
        const virtualPlayer = new Audio(url);
        virtualPlayer.volume = settings.auraVolume;
        try {
          await setAudioSink(virtualPlayer, settings.outputId);
          virtualSpeechAudio.current = virtualPlayer;
          virtualPlayer.onended = () => { virtualPlaybackEnded = true; finish(); };
          virtualPlayer.onerror = () => {
            virtualPlaybackEnded = true;
            if (audio.current === player) { player.muted = false; setError('Aura could not finish playing through the virtual microphone.'); finish(); }
          };
          await virtualPlayer.play();
        } catch (caught) {
          virtualPlaybackEnded = true;
          virtualPlayer.pause();
          virtualSpeechAudio.current = null;
          player.muted = false;
          setError(caught instanceof Error ? `Could not send Aura to the virtual microphone: ${caught.message}` : 'Could not send Aura to the virtual microphone.');
          finish();
        }
      }
      await player.play();
    } catch (caught) {
      stopSpeech();
      setState('waiting');
      setError(caught instanceof Error ? `Voice reply failed: ${caught.message}` : `Voice reply failed: ${String(caught)}`);
    }
  };

  const send = async (value: string) => {
    if (!value.trim() || busy) return;
    stopSpeech(); replyText.current = ''; rawReplyText.current = ''; audioEffects.current = null;
    setBusy(true); setReply(''); setError(''); setPrompt(''); setSuggestedApps([]);
    try { await window.aura.sendPrompt(value); }
    catch (caught) { setBusy(false); setError(caught instanceof Error ? caught.message : String(caught)); setState('error'); }
  };
  const loadApps = async () => {
    setAppsLoading(true); setAppsError('');
    try { setApps(await window.aura.getApps()); }
    catch (caught) { setAppsError(caught instanceof Error ? caught.message : String(caught)); }
    finally { setAppsLoading(false); }
  };
  const openApps = (search = '') => {
    setCharacterMenu(null); setAppSearch(search); setAppsOpen(true); void loadApps();
  };
  const useApp = async (app: AuraApp) => {
    if (busy) return;
    setAppsError(''); setBusy(true);
    try {
      await window.aura.useApp(app.id);
      setAppsOpen(false); setSuggestedApps([]); setReply(''); setError('');
      replyText.current = ''; rawReplyText.current = ''; audioEffects.current = null; stopSpeech();
    } catch (caught) {
      setBusy(false); setAppsError(caught instanceof Error ? caught.message : String(caught));
    }
  };
  const stopRecording = () => {
    if (silenceTimer.current) clearInterval(silenceTimer.current);
    silenceTimer.current = null;
    if (recorder.current?.state === 'recording') {
      setRecording(false);
      recorder.current.stop();
    }
  };
  const startRecording = async (autoSubmit: boolean) => {
    if (busy || transcribing || recorder.current?.state === 'recording') return;
    try {
      setError('');
      if (autoSubmit) stopSpeech();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStream.current = stream;
      const preferredType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type));
      const nextRecorder = preferredType ? new MediaRecorder(stream, { mimeType: preferredType }) : new MediaRecorder(stream);
      recorder.current = nextRecorder;
      audioChunks.current = [];
      nextRecorder.ondataavailable = (event) => { if (event.data.size) audioChunks.current.push(event.data); };
      nextRecorder.onstop = async () => {
        if (silenceTimer.current) clearInterval(silenceTimer.current);
        silenceTimer.current = null;
        void audioContext.current?.close().catch(() => undefined);
        audioContext.current = null;
        stream.getTracks().forEach((track) => track.stop());
        recordingStream.current = null;
        recorder.current = null;
        const shouldSubmit = autoSubmitRecording.current;
        autoSubmitRecording.current = false;
        const audio = new Blob(audioChunks.current, { type: nextRecorder.mimeType || 'audio/webm' });
        audioChunks.current = [];
        if (!audio.size) return;
        setTranscribing(true);
        setError('');
        try {
          const base64 = await audio.arrayBuffer().then((buffer) => {
            const bytes = new Uint8Array(buffer);
            let binary = '';
            for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
            return btoa(binary);
          });
          const transcript = await window.aura.transcribeAudio(base64, audio.type || 'audio/webm');
          if (shouldSubmit) {
            setPrompt(transcript);
            setState('thinking');
            await send(transcript);
          } else {
            setPrompt((current) => current.trim() ? `${current.trim()} ${transcript}` : transcript);
            setState('listening');
          }
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : String(caught));
        } finally { setTranscribing(false); }
      };
      nextRecorder.start();
      setRecording(true);
      autoSubmitRecording.current = autoSubmit;
      setState('listening');
      if (autoSubmit) {
        const context = new AudioContext();
        audioContext.current = context;
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        voiceDetected.current = false;
        lastVoiceAt.current = Date.now();
        silenceTimer.current = setInterval(() => {
          if (nextRecorder.state !== 'recording') return;
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (const sample of samples) { const normalized = (sample - 128) / 128; sum += normalized * normalized; }
          const level = Math.sqrt(sum / samples.length);
          if (level > 0.035) { voiceDetected.current = true; lastVoiceAt.current = Date.now(); }
          else if (voiceDetected.current && Date.now() - lastVoiceAt.current >= 1800) stopRecording();
        }, 120);
      }
    } catch (caught) {
      autoSubmitRecording.current = false;
      setError(caught instanceof Error ? caught.message : 'Could not access the microphone.');
    }
  };
  const toggleRecording = () => {
    if (recorder.current?.state === 'recording') stopRecording();
    else void startRecording(false);
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (silenceTimer.current) clearInterval(silenceTimer.current);
      if (recorder.current?.state === 'recording') recorder.current.stop();
      recordingStream.current?.getTracks().forEach((track) => track.stop());
      void audioContext.current?.close().catch(() => undefined);
      audio.current?.pause();
      virtualSpeechAudio.current?.pause();
      stopVirtualMic();
      if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    };
  }, []);
  const onPointerDown = async (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button,textarea,input,.approval-dialog')) return;
    const beganOnCharacter = Boolean((event.target as HTMLElement).closest('.character'));
    if (!beganOnCharacter) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const pointer: NonNullable<typeof drag.current> = { pointerX: event.screenX, pointerY: event.screenY, currentX: event.screenX, currentY: event.screenY, moved: false, beganOnCharacter };
    drag.current = pointer;
    try {
      const pos = await window.aura.getWindowPosition();
      if (drag.current !== pointer) return;
      pointer.windowX = pos.x;
      pointer.windowY = pos.y;
      if (pointer.moved) window.aura.moveWindow(pos.x + pointer.currentX - pointer.pointerX, pos.y + pointer.currentY - pointer.pointerY);
    } catch { /* a click can still activate voice if position lookup fails */ }
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current) {
      const dx = event.screenX - drag.current.pointerX;
      const dy = event.screenY - drag.current.pointerY;
      drag.current.currentX = event.screenX;
      drag.current.currentY = event.screenY;
      // Ignore hand jitter during a press. A short accidental drag was also
      // being treated as a character click on release, which starts voice
      // capture and can grow the overlay when the reply appears.
      if (Math.hypot(dx, dy) > 14) drag.current.moved = true;
      if (drag.current.beganOnCharacter && drag.current.moved && drag.current.windowX !== undefined && drag.current.windowY !== undefined) {
        window.aura.moveWindow(drag.current.windowX + dx, drag.current.windowY + dy);
      }
    }
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const wasClick = drag.current?.beganOnCharacter && !drag.current.moved;
    drag.current = null;
    if (wasClick && !recording && !transcribing && !busy) void startRecording(true);
  };

  const resizeOverlay = (size: number) => {
    setOverlaySize(size);
    void window.aura.setOverlaySize(size).catch((caught: unknown) => setError(caught instanceof Error ? caught.message : String(caught)));
  };
  return <main className="companion" style={{ '--overlay-character-size': `${overlaySize}px` } as React.CSSProperties} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { drag.current = null; }}>
    <section className="character" title="Click Aura to speak" onContextMenu={(event) => {
      event.preventDefault();
      drag.current = null;
      setCharacterMenu({ x: event.clientX, y: event.clientY });
    }}>
      {asset ? <>
        <img className="character-gif" src={asset} alt={`Aura is ${labels[state].toLowerCase()}`} draggable={false} />
      </> : <div className="empty-character"><div className="aura-orb"><span>A</span></div><small>Add GIFs to Characters/default</small></div>}
      <div className="state-pill"><i className={`dot ${state}`} />{labels[state]}</div>
    </section>
    {characterMenu && <>
      <div className="character-context-dismiss" onPointerDown={(event) => event.stopPropagation()} onClick={() => setCharacterMenu(null)} />
      <nav ref={characterMenuRef} className="character-context-menu" style={{ left: characterMenu.x, top: characterMenu.y }} aria-label="Character actions" onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}>
        <button type="button" onClick={() => { setCharacterMenu(null); void window.aura.openCharacterSettings(); }}>Character settings</button>
        <button type="button" onClick={() => { setCharacterMenu(null); void window.aura.openVoiceSettings(); }}>Voice settings</button>
        <button type="button" onClick={() => openApps()}>Connected apps</button>
        <button type="button" onClick={() => { setCharacterMenu(null); setResizeOpen(true); }}>Resize overlay</button>
        <button type="button" onClick={() => { setCharacterMenu(null); void window.aura.startNewThread().catch((caught: unknown) => setError(caught instanceof Error ? caught.message : String(caught))); }}>Start new conversation</button>
        <div className="character-context-divider" />
        <button className="character-context-close" type="button" onClick={() => { setCharacterMenu(null); window.aura.closeCharacter(); }}>Close this character</button>
      </nav>
    </>}
    {resizeOpen && <div className="approval-overlay resize-overlay">
      <section className="approval-dialog resize-dialog" role="dialog" aria-modal="true" aria-labelledby="resize-title">
        <div className="resize-heading"><h2 id="resize-title">Resize overlay</h2><strong>{overlaySize}px</strong></div>
        <label htmlFor="overlay-size">Character size</label>
        <input ref={resizeSliderRef} id="overlay-size" type="range" min={180} max={600} step={10} value={overlaySize} onChange={(event) => resizeOverlay(Number(event.target.value))} />
        <div className="approval-actions">
          <button type="button" onClick={() => resizeOverlay(300)}>Reset</button>
          <button type="button" className="approval-allow" onClick={() => setResizeOpen(false)}>Done</button>
        </div>
      </section>
    </div>}
    {reply && <div className="reply" aria-live="polite">{reply}</div>}
    {suggestedApps.length > 0 && <div className="app-suggestion">
      {suggestedApps.map((app) => <button type="button" key={app.id} onClick={() => openApps(app.name)}>✦ {app.name} · Open app</button>)}
    </div>}
    {appsOpen && <div className="approval-overlay apps-overlay">
      <section className="approval-dialog apps-dialog" role="dialog" aria-modal="true" aria-labelledby="apps-title">
        <div className="apps-heading"><h2 id="apps-title">Connected apps</h2><button type="button" onClick={() => setAppsOpen(false)} aria-label="Close apps">✕</button></div>
        <input aria-label="Search apps" placeholder="Search apps…" value={appSearch} onChange={(event) => setAppSearch(event.target.value)} />
        {appsError && <p role="alert">{appsError}</p>}
        <div className="apps-list">
          {appsLoading ? <p>Loading Codex apps…</p> : apps.filter((app) => app.name.toLowerCase().includes(appSearch.toLowerCase())).map((app) => <div className="apps-row" key={app.id}>
            <strong>{app.name}</strong>
            <small>{app.isAccessible && app.isEnabled ? 'Connected' : app.isAccessible ? 'Disabled in Codex' : 'Not connected'}</small>
            {app.isAccessible && app.isEnabled ? <button type="button" disabled={busy} onClick={() => void useApp(app)}>Use in conversation</button> : app.installUrl ? <button type="button" onClick={() => void window.aura.openExternalUrl(app.installUrl!).catch((caught: unknown) => setAppsError(String(caught)))}>Open connection page ↗</button> : <small>No connection link available from Codex.</small>}
          </div>)}
          {!appsLoading && !appsError && !apps.some((app) => app.name.toLowerCase().includes(appSearch.toLowerCase())) && <p>No matching apps found. Availability depends on your Codex account and configuration.</p>}
        </div>
        <button type="button" disabled={appsLoading} onClick={() => void loadApps()}>Refresh connection status</button>
      </section>
    </div>}
    {error && <div className="error" role="alert">{error}</div>}
    {showTextInput && <form className="composer" onSubmit={(event) => { event.preventDefault(); void send(prompt); }}>
      <textarea value={prompt} onFocus={() => !busy && setState('listening')} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void send(prompt); } }} placeholder={transcribing ? 'Transcribing…' : 'Ask Aura anything…'} rows={2} disabled={busy || transcribing} />
      <button className={`mic${recording ? ' recording' : ''}`} type="button" aria-label={recording ? 'Stop recording' : 'Start voice input'} title={recording ? 'Stop recording' : 'Voice input'} onClick={() => void toggleRecording()} disabled={busy || transcribing}>{recording ? '■' : '🎙'}</button>
      {busy ? <button className="send stop" type="button" onClick={() => void window.aura.interrupt()}>Stop</button> : <button className="send" type="submit" disabled={!prompt.trim()}>Send</button>}
    </form>}
    {showTextInput && <div className="hint">Ctrl + Enter to send · click Aura to talk</div>}
    {approval && <div className="approval-overlay">
      <section className="approval-dialog" role="dialog" aria-modal="true" aria-labelledby="approval-title">
        <div className="approval-kicker">Permission needed</div>
        <h2 id="approval-title">{approval.kind === 'command' ? 'Allow Codex to run this command?' : 'Allow Codex to change files?'}</h2>
        {approval.reason && <p>{approval.reason}</p>}
        {approval.command && <pre>{approval.command}</pre>}
        {approval.cwd && <div className="approval-path">Working folder: {approval.cwd}</div>}
        {approval.grantRoot && <div className="approval-path">Requested folder: {approval.grantRoot}</div>}
        <div className="approval-actions">
          <button type="button" className="approval-deny" onClick={() => void decideApproval('decline')} disabled={approvalBusy}>Deny</button>
          {approval.canAcceptForSession && <button type="button" className="approval-session" onClick={() => void decideApproval('acceptForSession')} disabled={approvalBusy}>Allow for session</button>}
          <button type="button" className="approval-allow" onClick={() => void decideApproval('accept')} disabled={approvalBusy}>{approvalBusy ? 'Sending…' : 'Allow once'}</button>
        </div>
      </section>
    </div>}
    {elicitation && <div className="approval-overlay elicitation-overlay">
      <form className="approval-dialog elicitation-dialog" role="dialog" aria-modal="true" aria-labelledby="elicitation-title" onSubmit={(event) => { event.preventDefault(); void respondToElicitation('accept'); }}>
        <div className="approval-kicker">Input requested · {elicitation.serverName}</div>
        <h2 id="elicitation-title">{elicitation.url ? 'Complete the sign-in step' : 'MCP server needs your input'}</h2>
        <p>{elicitation.message}</p>
        {elicitation.url && <div className="elicitation-link"><small>{elicitation.url}</small><button type="button" className="approval-session" onClick={() => void openElicitationUrl()}>{elicitationOpened ? 'Open link again' : 'Open secure link'}</button></div>}
        <div className="elicitation-fields">
          {elicitation.fields.map((field) => <label className="elicitation-field" key={field.name}>
            <span>{field.label}{field.required ? ' *' : ''}</span>
            {field.description && <small>{field.description}</small>}
            {field.type === 'boolean' ? <input type="checkbox" checked={Boolean(elicitationValues[field.name] ?? false)} onChange={(event) => setElicitationValues((current) => ({ ...current, [field.name]: event.target.checked }))} /> : field.type === 'select' || field.type === 'multiselect' ? <select required={field.required} multiple={field.type === 'multiselect'} value={Array.isArray(elicitationValues[field.name]) ? elicitationValues[field.name] as string[] : String(elicitationValues[field.name] ?? '')} onChange={(event) => setElicitationValues((current) => ({ ...current, [field.name]: field.type === 'multiselect' ? Array.from(event.target.selectedOptions, (option) => option.value) : event.target.value }))}>
              {!field.required && field.type === 'select' && <option value="">Choose…</option>}
              {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select> : <input type={field.type === 'number' ? 'number' : 'text'} required={field.required} value={String(elicitationValues[field.name] ?? '')} onChange={(event) => setElicitationValues((current) => ({ ...current, [field.name]: field.type === 'number' ? Number(event.target.value) : event.target.value }))} />}
          </label>)}
          {elicitation.fields.length === 0 && !elicitation.url && <small>This request is asking for your permission to continue.</small>}
        </div>
        <div className="approval-actions">
          <button type="button" className="approval-deny" onClick={() => void respondToElicitation('decline')} disabled={elicitationBusy}>Decline</button>
          <button type="button" onClick={() => void respondToElicitation('cancel')} disabled={elicitationBusy}>Cancel</button>
          <button type="submit" className="approval-allow" disabled={elicitationBusy || Boolean(elicitation.url && !elicitationOpened)}>{elicitationBusy ? 'Sending…' : elicitation.url ? 'Continue' : elicitation.fields.length === 0 ? 'Allow' : 'Submit'}</button>
        </div>
      </form>
    </div>}
  </main>;
}
