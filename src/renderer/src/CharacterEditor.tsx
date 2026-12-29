import { useEffect, useState } from 'react';
import type { AudioDevice, Disposition, EditorData, ThreadPreferences, VirtualMicSettings } from '../../main/types';
import logoUrl from '../../../assets/logo.png';
import './editor.css';

const dispositions: Array<{ value: Disposition; label: string; description: string }> = [
  { value: 'friendly', label: 'Friendly', description: 'Warm and approachable' },
  { value: 'calm', label: 'Calm', description: 'Patient and reassuring' },
  { value: 'playful', label: 'Playful', description: 'Light and conversational' },
  { value: 'professional', label: 'Professional', description: 'Composed and clear' },
  { value: 'direct', label: 'Direct', description: 'Concise and to the point' },
];
const defaultVirtualMic: VirtualMicSettings = { enabled: false, microphoneId: '', outputId: '', microphoneVolume: 1, auraVolume: 1, monitorAura: true };

export default function CharacterEditor() {
  const [data, setData] = useState<EditorData | null>(null);
  const [preferences, setPreferences] = useState<ThreadPreferences>({ disposition: 'friendly', behavior: '', commonPhrases: '', showTextInput: false });
  const [saving, setSaving] = useState(false);
  const [startingThread, setStartingThread] = useState(false);
  const [virtualMic, setVirtualMic] = useState<VirtualMicSettings>(defaultVirtualMic);
  const [audioInputs, setAudioInputs] = useState<AudioDevice[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<AudioDevice[]>([]);
  const [refreshingDevices, setRefreshingDevices] = useState(false);
  const [savingVirtualMic, setSavingVirtualMic] = useState(false);
  const [testingVirtualOutput, setTestingVirtualOutput] = useState(false);
  const [virtualMicStatus, setVirtualMicStatus] = useState('Virtual microphone is off.');
  const [obsSourceUrl, setObsSourceUrl] = useState('');
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    void window.aura.getEditorData().then(async (next) => {
      setData(next); setPreferences(next.threadPreferences); setVirtualMic(next.virtualMic ?? defaultVirtualMic);
      setPreview(await window.aura.getCharacterAsset('waiting', 'loop'));
    }).catch((error: unknown) => setStatus(error instanceof Error ? error.message : String(error)));
    void window.aura.getObsSourceUrl().then(setObsSourceUrl).catch((error: unknown) => setStatus(error instanceof Error ? error.message : String(error)));
    return window.aura.onEvent((event) => {
      if (event.type === 'virtual-mic-status') setVirtualMicStatus(event.message);
      if (event.type === 'character-changed') {
        void window.aura.getEditorData().then(async (next) => {
          setData(next); setPreferences(next.threadPreferences); setVirtualMic(next.virtualMic ?? defaultVirtualMic);
          setPreview(await window.aura.getCharacterAsset('waiting', 'loop'));
        }).catch((error: unknown) => setStatus(error instanceof Error ? error.message : String(error)));
      }
    });
  }, []);

  const update = <K extends keyof ThreadPreferences>(key: K, value: ThreadPreferences[K]) => setPreferences((current) => ({ ...current, [key]: value }));
  const save = async () => {
    setSaving(true); setStatus('');
    try { await window.aura.saveThreadPreferences(preferences); setStatus('Saved. Started a fresh thread with these settings.'); }
    catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setSaving(false); }
  };
  const startNewConversation = async () => {
    setStartingThread(true); setStatus('');
    try { await window.aura.startNewThread(); setStatus('Started a new conversation for this character.'); }
    catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setStartingThread(false); }
  };
  const refreshAudioDevices = async () => {
    setRefreshingDevices(true); setStatus('');
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioInputs(devices.filter((device) => device.kind === 'audioinput').map((device, index) => ({ deviceId: device.deviceId, label: device.label || `Microphone ${index + 1}` })));
      setAudioOutputs(devices.filter((device) => device.kind === 'audiooutput').map((device, index) => ({ deviceId: device.deviceId, label: device.label || `Audio output ${index + 1}` })));
      setStatus('Audio devices refreshed.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not access audio devices.'); }
    finally { stream?.getTracks().forEach((track) => track.stop()); setRefreshingDevices(false); }
  };
  const chooseAudioOutput = async () => {
    const devicesApi = navigator.mediaDevices as MediaDevices & { selectAudioOutput?: (options?: { deviceId?: string }) => Promise<MediaDeviceInfo> };
    if (!devicesApi.selectAudioOutput) { setStatus('This Electron version does not provide the system audio-output picker. Refresh devices and choose an output from the list.'); return; }
    setStatus('');
    try {
      const selected = await devicesApi.selectAudioOutput(virtualMic.outputId ? { deviceId: virtualMic.outputId } : undefined);
      const device = { deviceId: selected.deviceId, label: selected.label || 'Selected audio output' };
      setAudioOutputs((current) => [...current.filter((item) => item.deviceId !== device.deviceId), device]);
      updateVirtualMic('outputId', device.deviceId);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not select an audio output.'); }
  };
  const saveVirtualMicSettings = async () => {
    if (virtualMic.enabled && !virtualMic.outputId) { setStatus('Choose VB-CABLE Input as the virtual microphone output before enabling it.'); return; }
    setSavingVirtualMic(true); setStatus('');
    try { await window.aura.saveVirtualMicSettings(virtualMic); setStatus(virtualMic.enabled ? 'Virtual microphone enabled.' : 'Virtual microphone settings saved.'); }
    catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setSavingVirtualMic(false); }
  };
  const testVirtualOutput = async () => {
    if (!virtualMic.outputId) { setVirtualMicStatus('Choose VB-CABLE Input first.'); return; }
    setTestingVirtualOutput(true);
    let context: AudioContext | null = null;
    let player: HTMLAudioElement | null = null;
    let oscillator: OscillatorNode | null = null;
    try {
      context = new AudioContext();
      await context.resume();
      const destination = context.createMediaStreamDestination();
      player = new Audio();
      player.srcObject = destination.stream;
      const sinkable = player as HTMLAudioElement & { setSinkId?: (deviceId: string) => Promise<void> };
      if (!sinkable.setSinkId) throw new Error('This Electron version cannot select an audio output.');
      await sinkable.setSinkId(virtualMic.outputId);
      await player.play();
      oscillator = context.createOscillator();
      const gain = context.createGain();
      gain.gain.value = 0.08;
      oscillator.frequency.value = 440;
      oscillator.connect(gain).connect(destination);
      oscillator.start();
      await new Promise<void>((resolve) => setTimeout(resolve, 900));
      setVirtualMicStatus('Test tone sent. Check whether the Google Meet microphone meter moved.');
    } catch (error) { setVirtualMicStatus(error instanceof Error ? `Output test failed: ${error.message}` : 'Output test failed.'); }
    finally {
      try { oscillator?.stop(); } catch { /* test may already have ended */ }
      player?.pause();
      if (player) player.srcObject = null;
      await context?.close().catch(() => undefined);
      setTestingVirtualOutput(false);
    }
  };
  const updateVirtualMic = <K extends keyof VirtualMicSettings>(key: K, value: VirtualMicSettings[K]) => setVirtualMic((current) => ({ ...current, [key]: value }));

  return <main className="editor-page">
    <header className="editor-header"><div className="editor-mark"><img className="editor-logo" src={logoUrl} alt="Aura Agent logo" /></div><div><h1>Aura settings</h1><p>Character and Codex thread</p></div></header>
    <section className="editor-section">
      <label className="editor-label" htmlFor="character-select">Character</label>
      <select id="character-select" value={data?.activeCharacter ?? ''} disabled={!data?.characters.length} onChange={(event) => {
        const character = event.target.value;
        if (!character) return;
        void window.aura.selectCharacter(character).then(async (next) => {
          setData(next);
          setPreferences(next.threadPreferences);
          setVirtualMic(next.virtualMic ?? defaultVirtualMic);
          setPreview(await window.aura.getCharacterAsset('waiting', 'loop'));
        }).catch((error: unknown) => setStatus(error instanceof Error ? error.message : String(error)));
      }}>
        {data?.characters.length ? data.characters.map((character) => <option key={character} value={character}>{character}</option>) : <option value="">No character folders found</option>}
      </select>
      <div className="character-preview" aria-label={`${data?.activeCharacter ?? 'Selected'} character preview`}>
        {preview ? <img src={preview} alt={`${data?.activeCharacter ?? 'Selected'} character waiting animation`} /> : <span>No waiting animation found</span>}
      </div>
      <p className="editor-help">Each character keeps its settings in <code>Characters/{data?.activeCharacter ?? 'name'}/settings.json</code>.</p>
    </section>

    <section className="editor-section">
      <h2>Overlay</h2>
      <label className="text-input-toggle"><input type="checkbox" checked={preferences.showTextInput} onChange={(event) => update('showTextInput', event.target.checked)} /><span>Show text input on the overlay</span></label>
      <p className="editor-help">When hidden, click Aura to talk. The text composer is hidden by default.</p>
    </section>
    <section className="editor-section editor-voice-section">
      <div><h2>Voice</h2><p className="editor-help">Choose Aura’s ElevenLabs voice. Your .env voice stays the default.</p></div>
      <button className="voice-settings-button" type="button" onClick={() => void window.aura.openVoiceSettings()}>Open voice settings</button>
    </section>
    <section className="editor-section">
      <div className="meeting-heading"><div><h2>Virtual microphone</h2><p className="editor-help">Mix your physical microphone with Aura’s spoken replies for Discord, Meet, and other call apps.</p></div><label className="text-input-toggle"><input type="checkbox" checked={virtualMic.enabled} onChange={(event) => updateVirtualMic('enabled', event.target.checked)} /><span>Enabled</span></label></div>
      <button className="editor-secondary-action refresh-audio-devices" type="button" disabled={refreshingDevices} onClick={() => void refreshAudioDevices()}>{refreshingDevices ? 'Refreshing…' : 'Refresh audio devices'}</button>
      <label className="editor-label" htmlFor="virtual-mic-input">Physical microphone</label>
      <select id="virtual-mic-input" value={virtualMic.microphoneId} onChange={(event) => updateVirtualMic('microphoneId', event.target.value)}><option value="">Use Windows default microphone</option>{audioInputs.map((device) => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}</select>
      <label className="editor-label" htmlFor="virtual-mic-output">Virtual cable output</label>
      <select id="virtual-mic-output" value={virtualMic.outputId} onChange={(event) => updateVirtualMic('outputId', event.target.value)}><option value="">Choose VB-CABLE Input</option>{audioOutputs.map((device) => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}</select>
      <button className="editor-secondary-action refresh-audio-devices" type="button" onClick={() => void chooseAudioOutput()}>Choose output device…</button>
      <button className="editor-secondary-action refresh-audio-devices" type="button" disabled={testingVirtualOutput} onClick={() => void testVirtualOutput()}>{testingVirtualOutput ? 'Sending test tone…' : 'Test VB-CABLE output (sends a tone)'}</button>
      <div className="audio-level-control"><label htmlFor="physical-mic-volume">Microphone level <span>{Math.round(virtualMic.microphoneVolume * 100)}%</span></label><input id="physical-mic-volume" type="range" min="0" max="100" value={Math.round(virtualMic.microphoneVolume * 100)} onChange={(event) => updateVirtualMic('microphoneVolume', Number(event.target.value) / 100)} /></div>
      <div className="audio-level-control"><label htmlFor="aura-mic-volume">Aura voice level <span>{Math.round(virtualMic.auraVolume * 100)}%</span></label><input id="aura-mic-volume" type="range" min="0" max="100" value={Math.round(virtualMic.auraVolume * 100)} onChange={(event) => updateVirtualMic('auraVolume', Number(event.target.value) / 100)} /></div>
      <label className="text-input-toggle"><input type="checkbox" checked={virtualMic.monitorAura} onChange={(event) => updateVirtualMic('monitorAura', event.target.checked)} /><span>Also hear Aura through my speakers</span></label>
      <p className="editor-help">Choose <code>CABLE Input</code> here. In Discord or Meet, choose <code>CABLE Output</code> as your microphone. Keep your physical mic selected above to mix both voices.</p>
      <p className="virtual-mic-status">Selected virtual output: {audioOutputs.find((device) => device.deviceId === virtualMic.outputId)?.label ?? (virtualMic.outputId ? 'Saved device (refresh to view its name)' : 'None — choose CABLE Input above')}</p>
      <p className="virtual-mic-status" role="status">{virtualMicStatus}</p>
      <button className="save-preferences virtual-mic-save" type="button" disabled={savingVirtualMic || !data} onClick={() => void saveVirtualMicSettings()}>{savingVirtualMic ? 'Saving…' : 'Save virtual microphone settings'}</button>
    </section>
    <section className="editor-section">
      <h2>OBS virtual camera</h2>
      <p className="editor-help">Add Aura’s transparent character and replies to OBS as a Browser Source, then start OBS Virtual Camera.</p>
      <div className="obs-url-row"><code>{obsSourceUrl || 'Starting local OBS feed…'}</code><button className="editor-secondary-action" type="button" disabled={!obsSourceUrl} onClick={() => void window.aura.copyText(obsSourceUrl).then(() => setStatus('OBS Browser Source URL copied.')).catch((error: unknown) => setStatus(error instanceof Error ? error.message : String(error)))}>Copy URL</button></div>
      <ol className="editor-help obs-steps"><li>In OBS, add a <strong>Browser</strong> source and paste the URL above.</li><li>Set its width and height to your OBS canvas, usually 1920 × 1080.</li><li>Click <strong>Start Virtual Camera</strong>, then select <strong>OBS Virtual Camera</strong> in your call app.</li></ol>
    </section>
    <section className="editor-section">
      <h2>Thread disposition</h2>
      <p className="editor-help">Sets the general tone Codex should use in Aura’s thread.</p>
      <div className="disposition-grid">{dispositions.map((item) => <button key={item.value} type="button" className={`disposition-card${preferences.disposition === item.value ? ' selected' : ''}`} onClick={() => update('disposition', item.value)}><span>{item.label}</span><small>{item.description}</small></button>)}</div>
      <label className="editor-label" htmlFor="behavior">Behavior preferences</label>
      <textarea id="behavior" value={preferences.behavior} onChange={(event) => update('behavior', event.target.value)} placeholder="For example: explain unfamiliar terms briefly and ask one question at a time." rows={3} />
      <label className="editor-label" htmlFor="phrases">Words or phrases to use</label>
      <textarea id="phrases" value={preferences.commonPhrases} onChange={(event) => update('commonPhrases', event.target.value)} placeholder={'One phrase per line, for example:\n“Let’s take a look”\n“Here’s the short version”'} rows={3} />
      <p className="editor-help">Codex will use these naturally when they fit the conversation.</p>
    </section>
    <footer className="editor-footer"><span role="status">{status}</span><div className="editor-actions"><button className="editor-secondary-action" type="button" disabled={startingThread || saving || !data} onClick={() => void startNewConversation()}>{startingThread ? 'Starting…' : 'Start new conversation'}</button><button className="save-preferences" type="button" disabled={saving || startingThread || !data} onClick={() => void save()}>{saving ? 'Saving…' : 'Save & start new thread'}</button></div></footer>
  </main>;
}
