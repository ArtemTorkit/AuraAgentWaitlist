import { app, BrowserWindow, clipboard, ipcMain, screen, session, shell, Tray, Menu, nativeImage } from 'electron';
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { loadEnvFile } from 'node:process';
import { CodexClient } from './CodexClient';
import { startObsServer, type ObsServer } from './obsServer';
import { loadMaomaoDemoAssets } from './characterGenerationDemo';
import type { AuraEvent, CharacterAnimation, CharacterAnimationAsset, CharacterState, Disposition, ElicitationAction, ElicitationValue, SpeechAudioEffects, ThreadPreferences, VirtualMicSettings, VoiceOption, VoicePreview, VoiceSettings } from './types';

const characterStates = new Set<CharacterState>(['waiting', 'listening', 'thinking', 'executing', 'answering', 'error']);
let mainWindow: BrowserWindow | null = null;
let editorWindow: BrowserWindow | null = null;
let voiceWindow: BrowserWindow | null = null;
let demoWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let obsServer: ObsServer | null = null;
let codex: CodexClient | null = null;
let position = { x: 0, y: 0 };
let currentState: CharacterState = 'waiting';
let obsReply = '';
let activeCharacter = 'default';
let overlayContentHeight = 0;
const defaultOverlaySize = 300;
let overlaySize = defaultOverlaySize;
let overlaySaveTimer: NodeJS.Timeout | undefined;
const defaultThreadPreferences: ThreadPreferences = { disposition: 'friendly', behavior: '', commonPhrases: '', showTextInput: false };
const defaultVirtualMicSettings: VirtualMicSettings = { enabled: false, microphoneId: '', outputId: '', microphoneVolume: 1, auraVolume: 1, monitorAura: true };
let threadPreferences: ThreadPreferences = { ...defaultThreadPreferences };
let virtualMicSettings: VirtualMicSettings = { ...defaultVirtualMicSettings };
let selectedVoiceId = '';
let audioEffectCatalog = { filters: [] as Array<{ id: string; name: string }>, environments: [] as Array<{ id: string; name: string }>, noises: [] as Array<{ id: string; name: string }> };
let isQuitting = false;
const requestedCharacter = process.env.AURA_CHARACTER ?? process.argv.find((argument) => argument.startsWith('--aura-character='))?.slice('--aura-character='.length);
const isDedicatedCharacterInstance = Boolean(requestedCharacter && /^[a-zA-Z0-9_-]+$/.test(requestedCharacter));
const defaultUserDataPath = app.getPath('userData');
if (isDedicatedCharacterInstance && requestedCharacter) {
  app.setPath('userData', join(defaultUserDataPath, '..', `aura-agent-${requestedCharacter.toLowerCase()}`));
}
function statePath(): string { return join(app.getPath('userData'), 'aura-state.json'); }
function preferencesPath(): string { return join(app.getPath('userData'), 'aura-preferences.json'); }
function voiceSettingsPath(): string { return join(app.getPath('userData'), 'aura-voice-settings.json'); }
function charactersRoot(): string { return join(app.getAppPath(), 'Characters'); }
function characterSettingsPath(character = activeCharacter): string { return join(charactersRoot(), character, 'settings.json'); }
function listCharacters(): string[] {
  try { return readdirSync(charactersRoot(), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort((a, b) => a.localeCompare(b)); }
  catch { return []; }
}
function readPreferences(): { character?: string; threadPreferences?: Partial<ThreadPreferences>; selectedVoiceId?: string; overlaySize?: number } {
  try {
    return JSON.parse(readFileSync(preferencesPath(), 'utf8')) as { character?: string; threadPreferences?: Partial<ThreadPreferences>; selectedVoiceId?: string };
  } catch { return {}; }
}
function savePreferences(): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeFileSync(preferencesPath(), JSON.stringify({ character: activeCharacter, overlaySize }, null, 2), 'utf8');
}
function saveCharacterSettings(): void {
  mkdirSync(join(charactersRoot(), activeCharacter), { recursive: true });
  writeFileSync(characterSettingsPath(), JSON.stringify({ threadPreferences, selectedVoiceId, virtualMic: virtualMicSettings }, null, 2), 'utf8');
}
function readVoiceSettings(savedFallback?: string): string {
  try {
    const saved = JSON.parse(readFileSync(voiceSettingsPath(), 'utf8')) as { selectedVoiceId?: unknown };
    return typeof saved.selectedVoiceId === 'string' ? saved.selectedVoiceId : '';
  } catch { return savedFallback ?? ''; }
}
function loadCharacterSettings(legacyThread?: Partial<ThreadPreferences>, legacyVoice?: string): void {
  const allowed: Disposition[] = ['friendly', 'calm', 'playful', 'professional', 'direct'];
  let saved: { threadPreferences?: Partial<ThreadPreferences>; selectedVoiceId?: unknown; virtualMic?: Partial<VirtualMicSettings> } = {};
  const path = characterSettingsPath();
  const hadSettingsFile = existsSync(path);
  try { if (hadSettingsFile) saved = JSON.parse(readFileSync(path, 'utf8')) as typeof saved; } catch { saved = {}; }
  const thread = saved.threadPreferences ?? legacyThread ?? {};
  threadPreferences = {
    disposition: allowed.includes(thread.disposition as Disposition) ? thread.disposition as Disposition : defaultThreadPreferences.disposition,
    behavior: typeof thread.behavior === 'string' ? thread.behavior : '',
    commonPhrases: typeof thread.commonPhrases === 'string' ? thread.commonPhrases : '',
    showTextInput: thread.showTextInput === true,
  };
  selectedVoiceId = typeof saved.selectedVoiceId === 'string' ? saved.selectedVoiceId : legacyVoice ?? '';
  const mic = saved.virtualMic ?? {};
  virtualMicSettings = {
    enabled: mic.enabled === true,
    microphoneId: typeof mic.microphoneId === 'string' ? mic.microphoneId : '',
    outputId: typeof mic.outputId === 'string' ? mic.outputId : '',
    microphoneVolume: typeof mic.microphoneVolume === 'number' && Number.isFinite(mic.microphoneVolume) ? Math.max(0, Math.min(1, mic.microphoneVolume)) : 1,
    auraVolume: typeof mic.auraVolume === 'number' && Number.isFinite(mic.auraVolume) ? Math.max(0, Math.min(1, mic.auraVolume)) : 1,
    monitorAura: mic.monitorAura !== false,
  };
  if (!hadSettingsFile) saveCharacterSettings();
}
function developerInstructions(): string {
  const characterName = activeCharacter.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toLocaleUpperCase());
  const disposition: Record<Disposition, string> = {
    friendly: 'Be warm, friendly, and approachable.', calm: 'Be calm, patient, and reassuring.',
    playful: 'Be lightly playful and conversational while staying useful.', professional: 'Be composed, professional, and clear.', direct: 'Be direct and concise, without unnecessary pleasantries.',
  };
  const parts = [`Character identity: You are Aura Agent's ${characterName} character, speaking in the roleplay/persona described by this character's settings. If asked who you are, introduce yourself as ${characterName}, the user's Aura companion; do not default to calling yourself ChatGPT or a generic AI assistant. If asked whether you are literally the real person or character, be honest that you are an AI roleplaying as them.\n\nFollow these style and behavior preferences in every reply unless a higher-priority instruction conflicts.\nDisposition: ${disposition[threadPreferences.disposition]}`];
  if (threadPreferences.behavior.trim()) parts.push(`Behavior preferences:\n${threadPreferences.behavior.trim()}`);
  if (threadPreferences.commonPhrases.trim()) parts.push(`Common words or phrases to use naturally when they fit:\n${threadPreferences.commonPhrases.trim()}`);
  if (audioEffectCatalog.filters.length || audioEffectCatalog.environments.length || audioEffectCatalog.noises.length) {
    parts.push(`Spoken reply effects: when an audio effect would clearly improve a reply, append one machine-only block at the very end after all user-facing text, using exactly this format: [[AURA_AUDIO_EFFECTS]]{"filter_preset_id":"valid-id","distance":0.6,"environment_id":"valid-id","send_level":0.35,"background_noise_id":"valid-id","pan":0}[[/AURA_AUDIO_EFFECTS]]. Include only fields that are needed. Omit the block for ordinary replies. Use only these currently available catalog IDs: filter presets ${audioEffectCatalog.filters.map((item) => `${item.name}=${item.id}`).join(', ') || 'none'}; environments ${audioEffectCatalog.environments.map((item) => `${item.name}=${item.id}`).join(', ') || 'none'}; background noises ${audioEffectCatalog.noises.map((item) => `${item.name}=${item.id}`).join(', ') || 'none'}. Numeric ranges: distance 0..1, send_level 0..1, pan -1..1. Keep background noise rare and subtle; never let the block appear in user-facing prose.`);
  }
  return `Aura Agent thread preferences\n${parts.join('\n\n')}`;
}

async function loadAudioEffectCatalog(): Promise<void> {
  const response = await fetch('https://api.elevenlabs.io/v1/audio-effects/catalog', { headers: { 'xi-api-key': elevenLabsKey() } });
  if (!response.ok) throw await elevenLabsError(response, 'audio effects catalog');
  const result = await response.json() as { filter_presets?: Array<{ filter_preset_id?: string; name?: string }>; environments?: Array<{ environment_id?: string; name?: string }>; background_noises?: Array<{ background_noise_id?: string; name?: string }> };
  audioEffectCatalog = {
    filters: (result.filter_presets ?? []).flatMap((item) => item.filter_preset_id && item.name ? [{ id: item.filter_preset_id, name: item.name }] : []),
    environments: (result.environments ?? []).flatMap((item) => item.environment_id && item.name ? [{ id: item.environment_id, name: item.name }] : []),
    noises: (result.background_noises ?? []).flatMap((item) => item.background_noise_id && item.name ? [{ id: item.background_noise_id, name: item.name }] : []),
  };
}

function validatedAudioEffects(value: unknown): SpeechAudioEffects | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  const output: SpeechAudioEffects = {};
  if (typeof input.filter_preset_id === 'string' && audioEffectCatalog.filters.some((item) => item.id === input.filter_preset_id)) output.filter_preset_id = input.filter_preset_id;
  if (typeof input.environment_id === 'string' && audioEffectCatalog.environments.some((item) => item.id === input.environment_id)) output.environment_id = input.environment_id;
  if (typeof input.background_noise_id === 'string' && audioEffectCatalog.noises.some((item) => item.id === input.background_noise_id)) output.background_noise_id = input.background_noise_id;
  if (typeof input.distance === 'number' && Number.isFinite(input.distance)) output.distance = Math.max(0, Math.min(1, input.distance));
  if (typeof input.send_level === 'number' && Number.isFinite(input.send_level)) output.send_level = Math.max(0, Math.min(1, input.send_level));
  if (typeof input.pan === 'number' && Number.isFinite(input.pan)) output.pan = Math.max(-1, Math.min(1, input.pan));
  return Object.keys(output).length ? output : undefined;
}

function readState(): { threadId?: string; threadIds?: Record<string, string> } {
  let state: { threadId?: string; threadIds?: Record<string, string> } = {};
  try { state = JSON.parse(readFileSync(statePath(), 'utf8')) as typeof state; }
  catch { /* a new instance may have no local thread yet */ }
  if (!isDedicatedCharacterInstance) return state;

  // Dedicated instances keep one character's thread in their own user-data
  // folder. Migrate its older per-character ID once, but reject IDs already
  // assigned to another character so a bad legacy mapping cannot merge chats.
  if (!state.threadId) {
    try {
      const shared = JSON.parse(readFileSync(join(defaultUserDataPath, 'aura-state.json'), 'utf8')) as { threadIds?: Record<string, string> };
      const threadId = shared.threadIds?.[activeCharacter];
      const belongsToAnotherCharacter = Boolean(threadId && Object.entries(shared.threadIds ?? {}).some(([character, id]) => character !== activeCharacter && id === threadId));
      if (threadId && !belongsToAnotherCharacter) state = { threadId, threadIds: { [activeCharacter]: threadId } };
    } catch { /* this character starts a fresh thread */ }
  }
  const localThreadId = state.threadIds?.[activeCharacter] ?? state.threadId;
  if (localThreadId && Object.entries(state.threadIds ?? {}).some(([character, id]) => character !== activeCharacter && id === localThreadId)) return {};
  return localThreadId ? { threadId: localThreadId, threadIds: { [activeCharacter]: localThreadId } } : {};
}
function saveState(state: { threadId?: string; threadIds?: Record<string, string> }): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeFileSync(statePath(), JSON.stringify(state, null, 2), 'utf8');
}
function send(event: AuraEvent): void {
  if (event.type === 'state') currentState = event.state;
  if (event.type === 'delta') obsReply = `${obsReply}${event.text}`.replace(/\[\[AURA_AUDIO_EFFECTS\]\][\s\S]*?(?:\[\[\/AURA_AUDIO_EFFECTS\]\]|$)/g, '').trim();
  if (event.type === 'message') obsReply = event.text.replace(/\[\[AURA_AUDIO_EFFECTS\]\][\s\S]*?(?:\[\[\/AURA_AUDIO_EFFECTS\]\]|$)/g, '').trim();
  if (event.type === 'thread-reset') obsReply = '';
  if (event.type === 'overlay-settings-changed') applyOverlayHeight(event.showTextInput);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('aura:event', event);
}
function obsAssetBuffer(stateValue: string): Buffer | null {
  if (!characterStates.has(stateValue as CharacterState)) return null;
  const state = stateValue as CharacterState;
  const characterDir = join(charactersRoot(), activeCharacter);
  const assetState = state === 'executing' ? 'thinking' : state === 'error' ? 'waiting' : state;
  const asset = [join(characterDir, `${state}.gif`), join(characterDir, assetState, 'loop.gif')].find((candidate) => existsSync(candidate));
  return asset ? readFileSync(asset) : null;
}
function preferredObsPort(character: string): number {
  let hash = 0;
  for (const letter of character.toLocaleLowerCase()) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return 43_000 + hash % 2_000;
}
function applyOverlayHeight(showTextInput: boolean, anchorBottomRight = false): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [x, y] = mainWindow.getPosition();
  const bounds = mainWindow.getBounds();
  const area = screen.getDisplayNearestPoint({ x, y }).workArea;
  const width = Math.min(overlaySize + 60, area.width);
  const height = Math.min(overlaySize + (showTextInput ? 120 : 40) + overlayContentHeight, area.height);
  const targetX = anchorBottomRight ? x + bounds.width - width : x;
  const targetY = anchorBottomRight ? y + bounds.height - height : y;
  const nextX = Math.max(area.x, Math.min(targetX, area.x + area.width - width));
  const nextY = Math.max(area.y, Math.min(targetY, area.y + area.height - height));
  if (bounds.x !== nextX || bounds.y !== nextY || bounds.width !== width || bounds.height !== height) {
    mainWindow.setBounds({ x: nextX, y: nextY, width, height });
    position = { x: nextX, y: nextY };
  }
}
function elevenLabsKey(): string {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error('Set ELEVENLABS_API_KEY in .env to use ElevenLabs voice features.');
  return key;
}
function gifDurationMs(data: Buffer): number {
  if (data.length < 13) return 700;
  let offset = 13;
  const screenPacked = data[10];
  if (screenPacked & 0x80) offset += 3 * (2 ** ((screenPacked & 0x07) + 1));
  let frameCount = 0;
  let pendingDelay = 0;
  let total = 0;
  while (offset < data.length) {
    const marker = data[offset++];
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = data[offset++];
      if (label === 0xf9 && offset < data.length) {
        const blockSize = data[offset++];
        if (blockSize >= 4 && offset + 2 < data.length) pendingDelay = data[offset + 1] | (data[offset + 2] << 8);
        offset += blockSize;
        if (data[offset] === 0) offset += 1;
      } else {
        while (offset < data.length) { const size = data[offset++]; if (!size) break; offset += size; }
      }
      continue;
    }
    if (marker !== 0x2c || offset + 9 > data.length) break;
    const imagePacked = data[offset + 8];
    offset += 9;
    if (imagePacked & 0x80) offset += 3 * (2 ** ((imagePacked & 0x07) + 1));
    if (offset >= data.length) break;
    offset += 1;
    while (offset < data.length) { const size = data[offset++]; if (!size) break; offset += size; }
    frameCount += 1;
    total += pendingDelay > 0 ? Math.max(pendingDelay * 10, 20) : 100;
    pendingDelay = 0;
  }
  return Math.min(Math.max(total, frameCount ? 20 : 700), 15_000);
}
async function elevenLabsError(response: Response, feature: string): Promise<Error> {
  const body = await response.text();
  try {
    const data = JSON.parse(body) as { detail?: { message?: string } | string; message?: string };
    const detail = typeof data.detail === 'string' ? data.detail : data.detail?.message ?? data.message;
    return new Error(detail || `ElevenLabs ${feature} failed (${response.status}).`);
  } catch { return new Error(`ElevenLabs ${feature} failed (${response.status}).`); }
}

function createWindow(): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(overlaySize + 60, area.width);
  const height = Math.min(overlaySize + (threadPreferences.showTextInput ? 120 : 40), area.height);
  position = { x: area.x + area.width - width - 18, y: area.y + area.height - height - 18 };
  const window = new BrowserWindow({
    ...position, width, height, frame: false, transparent: true, backgroundColor: '#00000000', alwaysOnTop: true,
    skipTaskbar: true, resizable: false, minimizable: false, maximizable: false, hasShadow: false, show: false,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.setAlwaysOnTop(true, 'screen-saver');
  window.once('ready-to-show', () => window.show());
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void window.loadFile(join(__dirname, '../renderer/index.html'));
  window.on('closed', () => { mainWindow = null; });
  window.on('close', (event) => {
    if (!isQuitting) { event.preventDefault(); window.hide(); }
  });
  return window;
}

function refreshTrayMenu(): void {
  if (!tray) return;
  const characterItems = listCharacters().map((character) => ({
    label: character,
    type: 'radio' as const,
    checked: character === activeCharacter,
    click: () => { void selectCharacter(character); },
  }));
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(listCharacters().some((character) => character !== activeCharacter) ? [{ label: 'Open another character', submenu: listCharacters().filter((character) => character !== activeCharacter).map((character) => ({ label: character, click: () => openCharacterInstance(character) })) }] : []),
    ...(!isDedicatedCharacterInstance ? [{ label: 'Character', submenu: characterItems.length ? characterItems : [{ label: 'No characters found', enabled: false }] }] : []),
    { label: 'Character generation', click: () => showCharacterGenerationDemo() },
    { label: 'Edit character', click: () => showCharacterEditor() },
    { label: 'Voice settings', click: () => showVoiceSettings() },
    { type: 'separator' },
    { label: 'Quit Aura Agent', click: () => { isQuitting = true; app.quit(); } },
  ]));
}

function openCharacterInstance(character: string): void {
  if (!listCharacters().includes(character) || character === activeCharacter) return;
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), `--aura-character=${character}`];
  try {
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, AURA_CHARACTER: character } });
    child.unref();
  } catch (error) {
    console.error(`[Aura Agent] Could not open ${character}:`, error);
  }
}

function showCharacterEditor(): void {
  if (editorWindow && !editorWindow.isDestroyed()) {
    editorWindow.show();
    editorWindow.focus();
    return;
  }
  editorWindow = new BrowserWindow({
    width: 520, height: 680, minWidth: 460, minHeight: 560,
    title: 'Aura Agent · Edit character', icon: join(app.getAppPath(), 'assets', 'logo.png'), show: false, autoHideMenuBar: true, backgroundColor: '#11111a',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  editorWindow.once('ready-to-show', () => editorWindow?.show());
  editorWindow.on('closed', () => { editorWindow = null; });
  editorWindow.webContents.on('did-fail-load', (_event, code, description) => console.error('[Aura Agent] Editor window failed to load:', code, description));
  if (process.env.ELECTRON_RENDERER_URL) void editorWindow.loadURL(`${process.env.ELECTRON_RENDERER_URL}?window=editor`);
  else void editorWindow.loadFile(join(__dirname, '../renderer/index.html'), { query: { window: 'editor' } });
}

function showVoiceSettings(): void {
  if (voiceWindow && !voiceWindow.isDestroyed()) { voiceWindow.show(); voiceWindow.focus(); return; }
  voiceWindow = new BrowserWindow({
    width: 460, height: 480, minWidth: 400, minHeight: 420,
    title: 'Aura Agent · Voice settings', icon: join(app.getAppPath(), 'assets', 'logo.png'), show: false, autoHideMenuBar: true, backgroundColor: '#11111a',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  voiceWindow.once('ready-to-show', () => voiceWindow?.show());
  voiceWindow.on('closed', () => { voiceWindow = null; });
  if (process.env.ELECTRON_RENDERER_URL) void voiceWindow.loadURL(`${process.env.ELECTRON_RENDERER_URL}?window=voice`);
  else void voiceWindow.loadFile(join(__dirname, '../renderer/index.html'), { query: { window: 'voice' } });
}

function showCharacterGenerationDemo(): void {
  if (demoWindow && !demoWindow.isDestroyed()) { demoWindow.show(); demoWindow.focus(); return; }
  demoWindow = new BrowserWindow({
    width: 1160, height: 760, minWidth: 960, minHeight: 640,
    title: 'Aura Agent · Character Generation', icon: join(app.getAppPath(), 'assets', 'logo.png'),
    show: false, autoHideMenuBar: true, backgroundColor: '#0d0e14',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  demoWindow.once('ready-to-show', () => demoWindow?.show());
  demoWindow.on('closed', () => { demoWindow = null; });
  if (process.env.ELECTRON_RENDERER_URL) void demoWindow.loadURL(`${process.env.ELECTRON_RENDERER_URL}?window=character-demo`);
  else void demoWindow.loadFile(join(__dirname, '../renderer/index.html'), { query: { window: 'character-demo' } });
}

ipcMain.handle('aura:open-voice-settings', () => showVoiceSettings());
ipcMain.handle('aura:open-character-settings', () => showCharacterEditor());
ipcMain.handle('aura:demo:get-maomao-assets', (event) => {
  if (event.sender !== demoWindow?.webContents) throw new Error('This demo-only endpoint is not available in this window.');
  return loadMaomaoDemoAssets(charactersRoot());
});

async function selectCharacter(character: string): Promise<void> {
  if (isDedicatedCharacterInstance && character !== activeCharacter) throw new Error('This Aura Agent window is dedicated to its character. Open another character from the tray menu.');
  if (!listCharacters().includes(character) || character === activeCharacter) return;
  activeCharacter = character;
  loadCharacterSettings();
  savePreferences();
  refreshTrayMenu();
  send({ type: 'character-changed', character });
  send({ type: 'overlay-settings-changed', showTextInput: threadPreferences.showTextInput });
  for (const window of [editorWindow, voiceWindow]) {
    if (window && !window.isDestroyed()) window.webContents.send('aura:event', { type: 'character-changed', character } satisfies AuraEvent);
  }
  send({ type: 'virtual-mic-settings-changed', settings: { ...virtualMicSettings } });
  try { await codex?.switchCharacter(character); }
  catch (error) {
    console.warn(`[Aura Agent] Could not switch to ${character}'s Codex thread:`, error);
    send({ type: 'state', state: 'error' });
    send({ type: 'turn-finished', status: 'failed', error: error instanceof Error ? error.message : String(error) });
  }
}

function createTray(): void {
  const iconPath = join(app.getAppPath(), 'assets', 'logo.png');
  const icon = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('Aura Agent');
  tray.on('click', () => showCharacterEditor());
  tray.on('double-click', () => { mainWindow?.show(); mainWindow?.focus(); });
  refreshTrayMenu();
}

app.whenReady().then(async () => {
  const envPath = join(app.getAppPath(), '.env');
  if (existsSync(envPath)) {
    try { loadEnvFile(envPath); }
    catch (error) { console.error('[Aura Agent] Could not load .env:', error); }
  }
  const savedPreferences = readPreferences();
  if (typeof savedPreferences.overlaySize === 'number' && Number.isFinite(savedPreferences.overlaySize)) {
    overlaySize = Math.max(180, Math.min(600, Math.round(savedPreferences.overlaySize)));
  }
  const availableCharacters = listCharacters();
  activeCharacter = requestedCharacter && availableCharacters.includes(requestedCharacter)
    ? requestedCharacter
    : savedPreferences.character && availableCharacters.includes(savedPreferences.character) ? savedPreferences.character : availableCharacters.includes('default') ? 'default' : availableCharacters[0] ?? 'default';
  const legacyVoice = readVoiceSettings(typeof savedPreferences.selectedVoiceId === 'string' ? savedPreferences.selectedVoiceId : undefined);
  loadCharacterSettings(savedPreferences.threadPreferences, legacyVoice);
  try {
    obsServer = await startObsServer(() => ({ character: activeCharacter, state: currentState, reply: obsReply }), obsAssetBuffer, preferredObsPort(activeCharacter));
  } catch (error) { console.warn('[Aura Agent] OBS overlay endpoint unavailable:', error); }
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const trustedWindow = webContents === mainWindow?.webContents || webContents === editorWindow?.webContents;
    const audioInput = permission === 'media' && 'mediaTypes' in details && (details.mediaTypes ?? []).includes('audio');
    callback(trustedWindow && (audioInput || permission === 'speaker-selection'));
  });
  mainWindow = createWindow();
  createTray();
  codex = new CodexClient(readState(), saveState, app.getPath('userData'), developerInstructions, activeCharacter);
  codex.on('event', send);
  codex.on('diagnostic', (message: string) => console.warn(`[Aura Agent] ${message}`));
  try { await loadAudioEffectCatalog(); }
  catch (error) { console.warn('[Aura Agent] Audio effects unavailable; Codex will use plain speech:', error); }
  try { await codex.start(); }
  catch (error) {
    console.error('[Aura Agent] Codex connection failed:', error);
    send({ type: 'state', state: 'error' });
    send({ type: 'turn-finished', status: 'failed', error: error instanceof Error ? error.message : String(error) });
  }
});

ipcMain.handle('aura:get-character-asset', (_event, state: CharacterState, animation: CharacterAnimation = 'loop') => {
  if (!characterStates.has(state) || !['loop', 'transition_in', 'transition_out'].includes(animation)) return null;
  const characterDir = join(charactersRoot(), activeCharacter);
  const assetState = state === 'executing' ? 'thinking' : state === 'error' ? 'waiting' : state;
  const candidates = animation === 'loop' ? [join(characterDir, `${state}.gif`), join(characterDir, assetState, 'loop.gif')] : [join(characterDir, assetState, `${animation}.gif`)];
  if (animation !== 'loop') candidates.push(join(characterDir, assetState, 'loop.gif'));
  const asset = candidates.find((candidate) => existsSync(candidate));
  return asset ? `data:image/gif;base64,${readFileSync(asset).toString('base64')}` : null;
});
ipcMain.handle('aura:get-character-animation-asset', (_event, state: CharacterState, animation: 'transition_in' | 'transition_out'): CharacterAnimationAsset | null => {
  if (!characterStates.has(state) || !['transition_in', 'transition_out'].includes(animation)) return null;
  const assetState = state === 'executing' ? 'thinking' : state === 'error' ? 'waiting' : state;
  const asset = join(charactersRoot(), activeCharacter, assetState, `${animation}.gif`);
  if (!existsSync(asset)) return null;
  const data = readFileSync(asset);
  return { src: `data:image/gif;base64,${data.toString('base64')}`, durationMs: gifDurationMs(data) };
});
ipcMain.handle('aura:get-state', () => currentState);
ipcMain.handle('aura:get-overlay-size', () => overlaySize);
ipcMain.handle('aura:set-overlay-size', (_event, size: number) => {
  if (typeof size !== 'number' || !Number.isFinite(size)) throw new Error('Invalid overlay size.');
  overlaySize = Math.max(180, Math.min(600, Math.round(size)));
  applyOverlayHeight(threadPreferences.showTextInput, true);
  clearTimeout(overlaySaveTimer);
  overlaySaveTimer = setTimeout(() => { savePreferences(); overlaySaveTimer = undefined; }, 250);
  return overlaySize;
});
ipcMain.handle('aura:get-window-position', () => mainWindow?.getPosition() ?? [position.x, position.y]);
ipcMain.on('aura:set-overlay-content-height', (_event, extraHeight: number) => {
  if (!Number.isFinite(extraHeight)) return;
  overlayContentHeight = Math.max(0, Math.min(Math.round(extraHeight), 220));
  applyOverlayHeight(threadPreferences.showTextInput);
});
ipcMain.on('aura:move-window', (_event, x: number, y: number) => {
  if (!mainWindow || !Number.isFinite(x) || !Number.isFinite(y)) return;
  const area = screen.getDisplayNearestPoint({ x, y }).workArea;
  const [width, height] = mainWindow.getSize();
  position = { x: Math.max(area.x, Math.min(x, area.x + area.width - width)), y: Math.max(area.y, Math.min(y, area.y + area.height - height)) };
  mainWindow.setPosition(Math.round(position.x), Math.round(position.y));
});
ipcMain.handle('aura:send-prompt', async (_event, prompt: string) => {
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('Enter a prompt first.');
  if (!codex) throw new Error('Codex is not connected yet.');
  obsReply = '';
  await codex.sendPrompt(prompt.trim());
});
ipcMain.handle('aura:get-apps', async () => {
  if (!codex) throw new Error('Codex is not connected yet.');
  return codex.listApps();
});
ipcMain.handle('aura:use-app', async (_event, appId: string) => {
  if (!codex || typeof appId !== 'string' || appId.length > 200) throw new Error('Invalid app request.');
  await codex.useApp(appId);
});
ipcMain.handle('aura:start-new-thread', async () => {
  if (!codex) throw new Error('Codex is not connected yet.');
  obsReply = '';
  await codex.startNewThread();
});
ipcMain.handle('aura:get-obs-source-url', () => {
  if (!obsServer) throw new Error('Aura could not start its local OBS overlay endpoint.');
  return obsServer.url;
});
ipcMain.handle('aura:copy-text', (_event, value: string) => {
  if (typeof value !== 'string' || value.length > 2000) throw new Error('Invalid text to copy.');
  clipboard.writeText(value);
});
ipcMain.handle('aura:get-editor-data', () => ({ characters: isDedicatedCharacterInstance ? [activeCharacter] : listCharacters(), activeCharacter, threadPreferences, virtualMic: { ...virtualMicSettings } }));
ipcMain.handle('aura:save-virtual-mic-settings', (_event, value: VirtualMicSettings) => {
  if (!value || typeof value.enabled !== 'boolean' || typeof value.microphoneId !== 'string' || typeof value.outputId !== 'string' || typeof value.microphoneVolume !== 'number' || typeof value.auraVolume !== 'number' || typeof value.monitorAura !== 'boolean') throw new Error('Invalid virtual microphone settings.');
  if (value.microphoneId.length > 512 || value.outputId.length > 512 || !Number.isFinite(value.microphoneVolume) || !Number.isFinite(value.auraVolume)) throw new Error('Invalid virtual microphone device or volume.');
  if (value.enabled && !value.outputId) throw new Error('Choose VB-CABLE Input as the virtual microphone output before enabling it. The physical microphone can use the Windows default.');
  virtualMicSettings = { enabled: value.enabled, microphoneId: value.microphoneId, outputId: value.outputId, microphoneVolume: Math.max(0, Math.min(1, value.microphoneVolume)), auraVolume: Math.max(0, Math.min(1, value.auraVolume)), monitorAura: value.monitorAura };
  saveCharacterSettings();
  send({ type: 'virtual-mic-settings-changed', settings: { ...virtualMicSettings } });
});
ipcMain.on('aura:report-virtual-mic-status', (event, active: boolean, message: string) => {
  if (event.sender !== mainWindow?.webContents || typeof active !== 'boolean' || typeof message !== 'string') return;
  editorWindow?.webContents.send('aura:event', { type: 'virtual-mic-status', active, message: message.slice(0, 300) } satisfies AuraEvent);
});
ipcMain.handle('aura:get-voice-settings', async (): Promise<VoiceSettings> => {
  const defaultVoiceId = process.env.ELEVENLABS_VOICE_ID ?? '';
  if (!defaultVoiceId) throw new Error('Set ELEVENLABS_VOICE_ID in .env to keep your default voice configured.');
  const voices: VoiceOption[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const url = new URL('https://api.elevenlabs.io/v2/voices');
    url.searchParams.set('page_size', '100');
    url.searchParams.set('include_total_count', 'false');
    if (pageToken) url.searchParams.set('next_page_token', pageToken);
    const response = await fetch(url, { headers: { 'xi-api-key': elevenLabsKey() } });
    if (!response.ok) throw await elevenLabsError(response, 'voice list');
    const result = await response.json() as { voices?: Array<{ voice_id?: string; name?: string; category?: string; description?: string; preview_url?: string | null; labels?: Record<string, string>; verified_languages?: Array<{ language?: string; accent?: string }> }>; has_more?: boolean; next_page_token?: string | null };
    for (const voice of result.voices ?? []) {
      if (typeof voice.voice_id === 'string' && typeof voice.name === 'string') voices.push({
        voiceId: voice.voice_id, name: voice.name, category: voice.category, description: voice.description,
        previewUrl: voice.preview_url ?? undefined, labels: voice.labels,
        languages: [...new Set([...(voice.labels?.language ? [voice.labels.language] : []), ...(voice.verified_languages ?? []).flatMap((item) => item.language ? [item.language] : [])])],
        accents: [...new Set([...(voice.labels?.accent ? [voice.labels.accent] : []), ...(voice.verified_languages ?? []).flatMap((item) => item.accent ? [item.accent] : [])])],
      });
    }
    if (!result.has_more || !result.next_page_token) break;
    pageToken = result.next_page_token;
  }
  return { voices, defaultVoiceId, selectedVoiceId };
});
ipcMain.handle('aura:get-voice-preview', async (_event, voiceId: string): Promise<VoicePreview> => {
  if (typeof voiceId !== 'string' || !/^[\w-]{1,128}$/.test(voiceId)) throw new Error('Choose a valid ElevenLabs voice.');
  const response = await fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(voiceId)}`, { headers: { 'xi-api-key': elevenLabsKey() } });
  if (!response.ok) throw await elevenLabsError(response, 'voice preview');
  const voice = await response.json() as { preview_url?: string | null; samples?: Array<{ sample_id?: string; mime_type?: string }> | null };
  if (voice.preview_url) {
    const previewUrl = new URL(voice.preview_url);
    if (previewUrl.protocol !== 'https:') throw new Error('ElevenLabs returned an invalid preview link.');
    return { url: previewUrl.toString() };
  }
  const sampleId = voice.samples?.find((sample) => typeof sample.sample_id === 'string')?.sample_id;
  if (!sampleId) throw new Error('ElevenLabs has no preview sample for this voice.');
  const sampleResponse = await fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(voiceId)}/samples/${encodeURIComponent(sampleId)}/audio`, { headers: { 'xi-api-key': elevenLabsKey() } });
  if (!sampleResponse.ok) throw await elevenLabsError(sampleResponse, 'voice sample');
  return { audio: new Uint8Array(await sampleResponse.arrayBuffer()), mimeType: sampleResponse.headers.get('content-type') ?? 'audio/mpeg' };
});
ipcMain.handle('aura:select-voice', (_event, voiceId: string) => {
  if (typeof voiceId !== 'string' || (voiceId !== '' && !/^[\w-]{1,128}$/.test(voiceId))) throw new Error('Choose a valid ElevenLabs voice.');
  selectedVoiceId = voiceId;
  saveCharacterSettings();
});
ipcMain.handle('aura:select-character', (_event, character: string) => {
  if (typeof character !== 'string' || !listCharacters().includes(character)) throw new Error('That character folder was not found.');
  if (isDedicatedCharacterInstance && character !== activeCharacter) throw new Error('This Aura Agent window is dedicated to its character. Open another character from the tray menu.');
  return selectCharacter(character).then(() => ({ characters: isDedicatedCharacterInstance ? [activeCharacter] : listCharacters(), activeCharacter, threadPreferences, virtualMic: { ...virtualMicSettings } }));
});
ipcMain.handle('aura:save-thread-preferences', async (_event, value: ThreadPreferences) => {
  const allowed: Disposition[] = ['friendly', 'calm', 'playful', 'professional', 'direct'];
  if (!value || !allowed.includes(value.disposition) || typeof value.behavior !== 'string' || typeof value.commonPhrases !== 'string' || typeof value.showTextInput !== 'boolean') throw new Error('Invalid thread preferences.');
  if (value.behavior.length > 5000 || value.commonPhrases.length > 2000) throw new Error('Thread preferences are too long.');
  threadPreferences = { disposition: value.disposition, behavior: value.behavior.trim(), commonPhrases: value.commonPhrases.trim(), showTextInput: value.showTextInput };
  saveCharacterSettings();
  send({ type: 'overlay-settings-changed', showTextInput: threadPreferences.showTextInput });
  if (!codex) throw new Error('Codex is not connected yet. Settings were saved; start a new thread after Codex reconnects.');
  await codex.startNewThread();
});
ipcMain.handle('aura:transcribe-audio', async (_event, audioBase64: string, mimeType: string) => {
  const apiKey = elevenLabsKey();
  if (typeof audioBase64 !== 'string' || audioBase64.length > 28_000_000) throw new Error('Recording is too large. Keep it under 20 MB.');
  if (typeof mimeType !== 'string' || !mimeType.startsWith('audio/')) throw new Error('Unsupported audio recording.');
  const audio = Buffer.from(audioBase64, 'base64');
  if (!audio.length) throw new Error('The recording was empty. Try speaking a little longer.');
  const form = new FormData();
  form.append('file', new Blob([audio], { type: mimeType }), `recording.${mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm'}`);
  form.append('model_id', 'scribe_v2');
  const response = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': apiKey }, body: form });
  const result = await response.json() as { text?: string; detail?: { message?: string } | string };
  if (!response.ok) {
    const detail = typeof result.detail === 'string' ? result.detail : result.detail?.message;
    throw new Error(detail || `ElevenLabs transcription failed (${response.status}).`);
  }
  if (!result.text?.trim()) throw new Error('No speech was recognized. Try again closer to the microphone.');
  return result.text.trim();
});
ipcMain.handle('aura:generate-speech', async (_event, text: string, requestedEffects?: unknown) => {
  if (typeof text !== 'string' || !text.trim()) throw new Error('There is no reply to speak.');
  if (text.length > 10_000) throw new Error('This reply is too long for one voice clip.');
  const voiceId = selectedVoiceId || process.env.ELEVENLABS_VOICE_ID;
  if (!voiceId) throw new Error('Set ELEVENLABS_VOICE_ID in .env to choose the voice Aura should use.');
  if (typeof voiceId !== 'string' || !/^[\w-]{1,128}$/.test(voiceId)) throw new Error('Choose a valid ElevenLabs voice.');
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': elevenLabsKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.trim(), model_id: 'eleven_multilingual_v2', audio_effects: validatedAudioEffects(requestedEffects) }),
  });
  if (!response.ok) throw await elevenLabsError(response, 'speech generation');
  return new Uint8Array(await response.arrayBuffer());
});
ipcMain.handle('aura:interrupt', async () => codex?.interrupt());
ipcMain.handle('aura:resolve-approval', (_event, requestId: string | number, decision: string) => {
  if ((typeof requestId !== 'number' && typeof requestId !== 'string') || !['accept', 'acceptForSession', 'decline'].includes(decision)) throw new Error('Invalid permission decision.');
  codex?.resolveApproval(requestId, decision as 'accept' | 'acceptForSession' | 'decline');
});
ipcMain.handle('aura:respond-to-elicitation', (_event, requestId: string | number, action: ElicitationAction, content?: Record<string, ElicitationValue>) => {
  if ((typeof requestId !== 'number' && typeof requestId !== 'string') || !['accept', 'decline', 'cancel'].includes(action)) throw new Error('Invalid input response.');
  codex?.respondToElicitation(requestId, action, content);
});
ipcMain.handle('aura:open-external-url', async (_event, value: string) => {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Invalid link.'); }
  if (url.protocol !== 'https:') throw new Error('Aura only opens secure HTTPS links from permission prompts.');
  await shell.openExternal(url.toString());
});
ipcMain.on('aura:close', () => mainWindow?.close());
ipcMain.on('aura:close-character', (event) => {
  if (event.sender !== mainWindow?.webContents) return;
  isQuitting = true;
  app.quit();
});

app.on('before-quit', (event) => {
  isQuitting = true;
  if (overlaySaveTimer) {
    clearTimeout(overlaySaveTimer);
    overlaySaveTimer = undefined;
    savePreferences();
  }
  if (codex) {
    event.preventDefault();
    const current = codex;
    codex = null;
    void current.stop().finally(() => app.exit(0));
  }
});
app.on('window-all-closed', () => app.quit());
