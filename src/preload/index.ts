import { contextBridge, ipcRenderer } from 'electron';
import type { ApprovalDecision, AuraBridge, AuraEvent, CharacterAnimation, CharacterAnimationAsset, CharacterState, DemoCharacterAssets, ElicitationAction, ElicitationValue, SpeechAudioEffects, ThreadPreferences, VirtualMicSettings, VoicePreview, VoiceSettings } from '../main/types';

const bridge: AuraBridge = {
  getOverlaySize: () => ipcRenderer.invoke('aura:get-overlay-size'),
  setOverlaySize: (size) => ipcRenderer.invoke('aura:set-overlay-size', size),
  getApps: () => ipcRenderer.invoke('aura:get-apps'),
  useApp: (appId) => ipcRenderer.invoke('aura:use-app', appId),
  onEvent(callback) {
    const listener = (_event: Electron.IpcRendererEvent, value: AuraEvent) => callback(value);
    ipcRenderer.on('aura:event', listener);
    return () => ipcRenderer.removeListener('aura:event', listener);
  },
  getCharacterAsset: (state: CharacterState, animation?: CharacterAnimation) => ipcRenderer.invoke('aura:get-character-asset', state, animation),
  getCharacterAnimationAsset: (state, animation) => ipcRenderer.invoke('aura:get-character-animation-asset', state, animation) as Promise<CharacterAnimationAsset | null>,
  getState: () => ipcRenderer.invoke('aura:get-state'),
  getWindowPosition: async () => {
    const [x, y] = await ipcRenderer.invoke('aura:get-window-position') as [number, number];
    return { x, y };
  },
  setOverlayContentHeight: (extraHeight) => ipcRenderer.send('aura:set-overlay-content-height', extraHeight),
  moveWindow: (x, y) => ipcRenderer.send('aura:move-window', x, y),
  sendPrompt: (text) => ipcRenderer.invoke('aura:send-prompt', text),
  startNewThread: () => ipcRenderer.invoke('aura:start-new-thread'),
  getEditorData: () => ipcRenderer.invoke('aura:get-editor-data'),
  selectCharacter: (character) => ipcRenderer.invoke('aura:select-character', character),
  saveThreadPreferences: (preferences: ThreadPreferences) => ipcRenderer.invoke('aura:save-thread-preferences', preferences),
  getVoiceSettings: () => ipcRenderer.invoke('aura:get-voice-settings') as Promise<VoiceSettings>,
  getVoicePreview: (voiceId) => ipcRenderer.invoke('aura:get-voice-preview', voiceId) as Promise<VoicePreview>,
  selectVoice: (voiceId) => ipcRenderer.invoke('aura:select-voice', voiceId),
  openCharacterSettings: () => ipcRenderer.invoke('aura:open-character-settings'),
  openVoiceSettings: () => ipcRenderer.invoke('aura:open-voice-settings'),
  closeCharacter: () => ipcRenderer.send('aura:close-character'),
  saveVirtualMicSettings: (settings: VirtualMicSettings) => ipcRenderer.invoke('aura:save-virtual-mic-settings', settings),
  getObsSourceUrl: () => ipcRenderer.invoke('aura:get-obs-source-url'),
  copyText: (value) => ipcRenderer.invoke('aura:copy-text', value),
  getDemoCharacterAssets: () => ipcRenderer.invoke('aura:demo:get-maomao-assets') as Promise<DemoCharacterAssets>,
  reportVirtualMicStatus: (active, message) => ipcRenderer.send('aura:report-virtual-mic-status', active, message),
  transcribeAudio: (audioBase64, mimeType) => ipcRenderer.invoke('aura:transcribe-audio', audioBase64, mimeType),
  generateSpeech: (text, effects?: SpeechAudioEffects) => ipcRenderer.invoke('aura:generate-speech', text, effects) as Promise<Uint8Array>,
  resolveApproval: (requestId, decision: ApprovalDecision) => ipcRenderer.invoke('aura:resolve-approval', requestId, decision),
  respondToElicitation: (requestId, action: ElicitationAction, content?: Record<string, ElicitationValue>) => ipcRenderer.invoke('aura:respond-to-elicitation', requestId, action, content),
  openExternalUrl: (url) => ipcRenderer.invoke('aura:open-external-url', url),
  interrupt: () => ipcRenderer.invoke('aura:interrupt'),
  close: () => ipcRenderer.send('aura:close'),
};
contextBridge.exposeInMainWorld('aura', bridge);
