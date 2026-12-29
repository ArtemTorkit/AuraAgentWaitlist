export type CharacterState = 'waiting' | 'listening' | 'thinking' | 'executing' | 'answering' | 'error';
export type CharacterAnimation = 'loop' | 'transition_in' | 'transition_out';
export interface CharacterAnimationAsset { src: string; durationMs: number; }
export type ApprovalDecision = 'accept' | 'acceptForSession' | 'decline';
export type ElicitationValue = string | number | boolean | string[];
export interface ElicitationField { name: string; label: string; description?: string; type: 'text' | 'number' | 'boolean' | 'select' | 'multiselect'; required: boolean; options?: Array<{ value: string; label: string }>; defaultValue?: ElicitationValue; }
export type ElicitationAction = 'accept' | 'decline' | 'cancel';
export interface AuraApp { id: string; name: string; description: string | null; installUrl: string | null; isAccessible: boolean; isEnabled: boolean; }
export type Disposition = 'friendly' | 'calm' | 'playful' | 'professional' | 'direct';
export interface ThreadPreferences { disposition: Disposition; behavior: string; commonPhrases: string; showTextInput: boolean; }
export interface VirtualMicSettings { enabled: boolean; microphoneId: string; outputId: string; microphoneVolume: number; auraVolume: number; monitorAura: boolean; }
export interface AudioDevice { deviceId: string; label: string; }
export type DemoCharacterAssets = Record<string, string>;
export interface EditorData { characters: string[]; activeCharacter: string; threadPreferences: ThreadPreferences; virtualMic: VirtualMicSettings; }
export interface VoiceOption { voiceId: string; name: string; category?: string; description?: string; previewUrl?: string; labels?: Record<string, string>; languages?: string[]; accents?: string[]; }
export interface VoiceSettings { voices: VoiceOption[]; defaultVoiceId: string; selectedVoiceId: string; }
export interface VoicePreview { url?: string; audio?: Uint8Array; mimeType?: string; }
export interface SpeechAudioEffects { filter_preset_id?: string; distance?: number; environment_id?: string; background_noise_id?: string; send_level?: number; pan?: number; }

export type AuraEvent =
  | { type: 'app-suggestion'; apps: AuraApp[] }
  | { type: 'state'; state: CharacterState }
  | { type: 'delta'; text: string }
  | { type: 'message'; text: string }
  | { type: 'turn-finished'; status: 'completed' | 'interrupted' | 'failed'; error?: string }
  | { type: 'approval-request'; requestId: string | number; kind: 'command' | 'file-change'; command?: string; cwd?: string; reason?: string; grantRoot?: string; canAcceptForSession: boolean }
  | { type: 'elicitation-request'; requestId: string | number; serverName: string; message: string; fields: ElicitationField[]; url?: string }
  | { type: 'character-changed'; character: string }
  | { type: 'virtual-mic-settings-changed'; settings: VirtualMicSettings }
  | { type: 'virtual-mic-status'; active: boolean; message: string }
  | { type: 'overlay-settings-changed'; showTextInput: boolean }
  | { type: 'thread-reset' };

export interface AuraBridge {
  getOverlaySize(): Promise<number>;
  setOverlaySize(size: number): Promise<number>;
  getApps(): Promise<AuraApp[]>;
  useApp(appId: string): Promise<void>;
  onEvent(callback: (event: AuraEvent) => void): () => void;
  getCharacterAsset(state: CharacterState, animation?: CharacterAnimation): Promise<string | null>;
  getCharacterAnimationAsset(state: CharacterState, animation: Exclude<CharacterAnimation, 'loop'>): Promise<CharacterAnimationAsset | null>;
  getState(): Promise<CharacterState>;
  getWindowPosition(): Promise<{ x: number; y: number }>;
  setOverlayContentHeight(extraHeight: number): void;
  moveWindow(x: number, y: number): void;
  sendPrompt(text: string): Promise<void>;
  startNewThread(): Promise<void>;
  getEditorData(): Promise<EditorData>;
  selectCharacter(character: string): Promise<EditorData>;
  saveThreadPreferences(preferences: ThreadPreferences): Promise<void>;
  getVoiceSettings(): Promise<VoiceSettings>;
  getVoicePreview(voiceId: string): Promise<VoicePreview>;
  selectVoice(voiceId: string): Promise<void>;
  openCharacterSettings(): Promise<void>;
  openVoiceSettings(): Promise<void>;
  closeCharacter(): void;
  getObsSourceUrl(): Promise<string>;
  copyText(value: string): Promise<void>;
  getDemoCharacterAssets(): Promise<DemoCharacterAssets>;
  saveVirtualMicSettings(settings: VirtualMicSettings): Promise<void>;
  reportVirtualMicStatus(active: boolean, message: string): void;
  transcribeAudio(audioBase64: string, mimeType: string): Promise<string>;
  generateSpeech(text: string, effects?: SpeechAudioEffects): Promise<Uint8Array>;
  resolveApproval(requestId: string | number, decision: ApprovalDecision): Promise<void>;
  respondToElicitation(requestId: string | number, action: ElicitationAction, content?: Record<string, ElicitationValue>): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  interrupt(): Promise<void>;
  close(): void;
}

declare global {
  interface Window { aura: AuraBridge; }
}
