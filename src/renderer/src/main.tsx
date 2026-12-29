import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import CharacterEditor from './CharacterEditor';
import VoiceSettings from './VoiceSettings';
import CharacterGenerationDemo from './demo/CharacterGenerationDemo';
import './styles.css';

const isEditor = new URLSearchParams(window.location.search).get('window') === 'editor';
const isVoiceSettings = new URLSearchParams(window.location.search).get('window') === 'voice';
const isCharacterDemo = new URLSearchParams(window.location.search).get('window') === 'character-demo';
if (isEditor || isVoiceSettings) document.documentElement.classList.add('aura-editor-window');
createRoot(document.getElementById('root')!).render(<React.StrictMode>{isEditor ? <CharacterEditor /> : isVoiceSettings ? <VoiceSettings /> : isCharacterDemo ? <CharacterGenerationDemo /> : <App />}</React.StrictMode>);
