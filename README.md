# Aura Agent

Aura Agent is a lightweight floating Electron companion with a transparent always-on-top character and a dedicated Codex App Server conversation. It runs independently of Codex Desktop.

## Requirements

- Windows 10 or later
- Node.js 22 or later
- Codex CLI installed and signed in (`codex --version`)

## Run

```powershell
npm install
npm run dev
```

The app opens in the bottom-right corner and adds an icon to the Windows notification area (hidden icons tray). The tray menu can switch among folders directly inside `Characters/`, open another character in a separate Aura Agent process, open character or voice settings, or quit Aura Agent. Right-click a character to open character settings, voice settings, or start a new conversation. Each open character has its own overlay, Codex App Server process, and conversation. Existing per-character thread IDs are reused when an additional character is opened. Clicking the tray icon opens character settings; double-clicking restores the overlay. Closing the overlay window hides it to the tray. Click the prompt area to enter a message; press **Ctrl+Enter** or click **Send**. Click **Stop** to interrupt the active turn.

The tray menu also includes **Character generation**, a self-contained simulation that plays a mock generation flow and previews Maomao's local GIF animations. It does not call an AI generation service or change the active character.

## OBS virtual camera

Character settings show a local Browser Source URL for the active Aura character. In OBS, add a **Browser** source with that URL, set its dimensions to your canvas, then select **Start Virtual Camera** in OBS. The transparent feed follows the active character animation and displays the current reply text. Each Aura character process has its own loopback-only source URL.

For voice features, set `ELEVENLABS_API_KEY` and one `ELEVENLABS_VOICE_ID` in the project `.env` file. Click the microphone to start recording and click it again to stop; the transcript is added to the prompt for review. Completed Codex replies are spoken automatically in the configured voice. Aura does not call the voices-list endpoint. The key is read by Electron's main process and is never exposed to the renderer. `.env` is ignored by Git.

## Virtual microphone

Install VB-CABLE, then open character settings and refresh audio devices. Choose the physical microphone and `CABLE Input`, enable the virtual microphone, and save. Aura passes the physical microphone and its generated speech into the cable. In Discord, Google Meet, or another call app, select `CABLE Output` as the microphone. The character settings also let you adjust each source level and choose whether Aura should play locally through your speakers. The physical microphone remains live to the virtual cable while the feature is enabled.

```powershell
ELEVENLABS_API_KEY=your-key
ELEVENLABS_VOICE_ID=your-voice-id
```

## Character GIFs

Copy animations into `Characters/default/` using these names: `waiting.gif`, `listening.gif`, `thinking.gif`, `executing.gif`, `answering.gif`, and `error.gif`. GIFs load directly from the local filesystem. Missing files show the built-in fallback character.

## Codex connection

Aura Agent starts `codex app-server --stdio` in Electron's main process. It initializes JSON-RPC and creates a dedicated read-only thread when you send the first prompt. The thread ID is saved under Electron's local user data and resumed on later launches. The Codex CLI uses its existing local sign-in. The thread runs with `approvalPolicy: on-request` and `sandbox: read-only`. Aura displays command and file-change approval requests with **Allow once**, **Allow for session** (when offered by Codex), and **Deny** choices. MCP form requests appear in an input dialog, and URL requests can open a secure sign-in link in the system browser.

Animation states follow App Server events: submitted prompt → `thinking`, execution item → `executing`, assistant message delta → `answering`, completed turn → `waiting`, failed turn or connection → `error`. The thread is separate from conversations in Codex Desktop.

## Controls and data

- `Characters/default/` contains user-provided artwork.
- Electron stores only the dedicated Codex thread ID in its app data directory.
- The renderer has no Node.js access; it communicates through a context-isolated preload bridge.

## Current scope

Voice input uses the ElevenLabs Speech to Text API (`scribe_v2`). Speech output uses ElevenLabs Text to Speech and the fixed voice ID in `.env`. Audio is recorded locally and sent for transcription after you stop recording. Codex App Server is experimental; Aura Agent uses the protocol emitted by the installed Codex CLI and may need updates when that CLI changes its protocol.
