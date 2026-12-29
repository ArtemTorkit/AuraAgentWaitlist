import { useEffect, useMemo, useRef, useState } from 'react';
import type { VoiceOption, VoiceSettings as VoiceSettingsData } from '../../main/types';
import logoUrl from '../../../assets/logo.png';
import './editor.css';

export default function VoiceSettings() {
  const [settings, setSettings] = useState<VoiceSettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingVoice, setSavingVoice] = useState('');
  const [search, setSearch] = useState('');
  const [genderFilter, setGenderFilter] = useState('');
  const [languageFilter, setLanguageFilter] = useState('');
  const [accentFilter, setAccentFilter] = useState('');
  const [playingVoice, setPlayingVoice] = useState('');
  const [previewLoading, setPreviewLoading] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const player = useRef<HTMLAudioElement | null>(null);
  const previewObjectUrl = useRef<string | null>(null);

  const refresh = async () => {
    setLoading(true); setError('');
    try { setSettings(await window.aura.getVoiceSettings()); }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    void refresh();
    const unsubscribe = window.aura.onEvent((event) => {
      if (event.type === 'character-changed') { setStatus(''); void refresh(); }
    });
    return () => { unsubscribe(); player.current?.pause(); player.current = null; if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current); };
  }, []);

  const filteredVoices = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return (settings?.voices ?? []).filter((voice) => {
      const gender = voice.labels?.gender?.toLocaleLowerCase() ?? '';
      const languages = [...(voice.languages ?? []), ...(voice.labels?.language ? [voice.labels.language] : [])];
      const accents = [...(voice.accents ?? []), ...(voice.labels?.accent ? [voice.labels.accent] : [])];
      const matchesSearch = !query || [voice.name, voice.voiceId, voice.category, voice.description, ...Object.values(voice.labels ?? {})].some((value) => value?.toLocaleLowerCase().includes(query));
      return matchesSearch && (!genderFilter || gender === genderFilter) && (!languageFilter || languages.some((value) => value.toLocaleLowerCase() === languageFilter.toLocaleLowerCase())) && (!accentFilter || accents.some((value) => value.toLocaleLowerCase() === accentFilter.toLocaleLowerCase()));
    });
  }, [accentFilter, genderFilter, languageFilter, search, settings]);
  const filterOptions = useMemo(() => {
    const voices = settings?.voices ?? [];
    return {
      languages: [...new Set(voices.flatMap((voice) => [...(voice.languages ?? []), ...(voice.labels?.language ? [voice.labels.language] : [])]))].sort((a, b) => a.localeCompare(b)),
      accents: [...new Set(voices.flatMap((voice) => [...(voice.accents ?? []), ...(voice.labels?.accent ? [voice.labels.accent] : [])]))].sort((a, b) => a.localeCompare(b)),
    };
  }, [settings]);

  const choose = async (voiceId: string) => {
    setSavingVoice(voiceId || 'default'); setError(''); setStatus('');
    try {
      await window.aura.selectVoice(voiceId);
      setSettings((current) => current ? { ...current, selectedVoiceId: voiceId } : current);
      setStatus(voiceId ? 'Voice saved.' : 'Using the .env default voice.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    finally { setSavingVoice(''); }
  };

  const togglePreview = async (voice: VoiceOption) => {
    if (playingVoice === voice.voiceId) {
      player.current?.pause();
      player.current = null;
      if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current);
      previewObjectUrl.current = null;
      setPlayingVoice('');
      return;
    }
    player.current?.pause();
    if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current);
    previewObjectUrl.current = null;
    setPreviewLoading(voice.voiceId); setError('');
    try {
      let sourceUrl = voice.previewUrl;
      if (!sourceUrl) {
        const preview = await window.aura.getVoicePreview(voice.voiceId);
        sourceUrl = preview.url;
        if (!sourceUrl && preview.audio) {
          const copy = new Uint8Array(preview.audio.length);
          copy.set(preview.audio);
          sourceUrl = URL.createObjectURL(new Blob([copy.buffer as ArrayBuffer], { type: preview.mimeType || 'audio/mpeg' }));
          previewObjectUrl.current = sourceUrl;
        }
      }
      if (!sourceUrl) throw new Error('ElevenLabs has no preview sample for this voice.');
      const next = new Audio(sourceUrl);
      player.current = next;
      setPlayingVoice(voice.voiceId);
      next.onended = () => { if (player.current === next) { player.current = null; setPlayingVoice(''); if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current); previewObjectUrl.current = null; } };
      next.onerror = () => { if (player.current === next) { player.current = null; setPlayingVoice(''); if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current); previewObjectUrl.current = null; setError(`Could not play the preview for ${voice.name}.`); } };
      await next.play();
    } catch (caught) {
      if (player.current) { player.current.pause(); player.current = null; }
      if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current);
      previewObjectUrl.current = null;
      setPlayingVoice(''); setError(caught instanceof Error ? caught.message : 'Could not play voice preview.');
    } finally { setPreviewLoading(''); }
  };

  const defaultVoice = settings?.voices.find((voice) => voice.voiceId === settings.defaultVoiceId);
  return <main className="editor-page voice-page">
    <header className="editor-header"><div className="editor-mark"><img className="editor-logo" src={logoUrl} alt="Aura Agent logo" /></div><div><h1>Voice settings</h1><p>Preview and choose Aura’s ElevenLabs voice</p></div></header>
    {settings && <section className="voice-default-row">
      <div className="voice-default-copy"><strong>.env default</strong><span>{defaultVoice?.name ?? settings.defaultVoiceId}</span><code>{settings.defaultVoiceId}</code></div>
      <button className="voice-action" type="button" disabled={previewLoading === settings.defaultVoiceId} onClick={() => void togglePreview(defaultVoice ?? { voiceId: settings.defaultVoiceId, name: '.env default' })}>{previewLoading === settings.defaultVoiceId ? 'Loading…' : playingVoice === settings.defaultVoiceId ? 'Stop preview' : '▶ Preview'}</button>
      <button className={`voice-action${settings.selectedVoiceId === '' ? ' active' : ''}`} type="button" disabled={savingVoice !== ''} onClick={() => void choose('')}>{savingVoice === 'default' ? 'Saving…' : settings.selectedVoiceId === '' ? 'Using default' : 'Use default'}</button>
    </section>}
    <label className="voice-search-label" htmlFor="voice-search">Find voices by name, ID, category, or description</label>
    <input id="voice-search" className="voice-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search voice name or ElevenLabs ID…" />
    <div className="voice-filters" aria-label="Filter voices">
      <label>Gender<select value={genderFilter} onChange={(event) => setGenderFilter(event.target.value)}><option value="">Any</option><option value="female">Female</option><option value="male">Male</option></select></label>
      <label>Language<select value={languageFilter} onChange={(event) => setLanguageFilter(event.target.value)}><option value="">Any</option>{filterOptions.languages.map((language) => <option key={language} value={language}>{language}</option>)}</select></label>
      <label>Accent<select value={accentFilter} onChange={(event) => setAccentFilter(event.target.value)}><option value="">Any</option>{filterOptions.accents.map((accent) => <option key={accent} value={accent}>{accent}</option>)}</select></label>
    </div>
    {loading && <p className="editor-help">Loading voices from ElevenLabs…</p>}
    {error && <p className="voice-error" role="alert">{error}</p>}
    {!loading && settings && <div className="voice-results-head"><span>{filteredVoices.length} {filteredVoices.length === 1 ? 'voice' : 'voices'}</span>{(search || genderFilter || languageFilter || accentFilter) && <button type="button" onClick={() => { setSearch(''); setGenderFilter(''); setLanguageFilter(''); setAccentFilter(''); }}>Clear filters</button>}</div>}
    <section className="voice-list" aria-label="Available voices">
      {filteredVoices.map((voice) => {
        const selected = settings?.selectedVoiceId === voice.voiceId;
        const voiceMeta = [voice.labels?.gender, voice.languages?.[0] ?? voice.labels?.language, voice.accents?.[0] ?? voice.labels?.accent].filter(Boolean).join(' · ');
        return <article className={`voice-card${selected ? ' selected' : ''}`} key={voice.voiceId}>
          <div className="voice-card-main"><div className="voice-card-title"><strong>{voice.name}</strong>{voice.category && <span>{voice.category}</span>}{voice.voiceId === settings?.defaultVoiceId && <small>.env default</small>}</div><code>{voice.voiceId}</code>{voiceMeta && <p className="voice-meta">{voiceMeta}</p>}{voice.description && <p>{voice.description}</p>}</div>
          <div className="voice-card-actions">
            <button className="voice-action" type="button" disabled={previewLoading === voice.voiceId} onClick={() => void togglePreview(voice)}>{previewLoading === voice.voiceId ? 'Loading…' : playingVoice === voice.voiceId ? '■ Stop' : '▶ Preview'}</button>
            <button className={`voice-action${selected ? ' active' : ''}`} type="button" disabled={selected || savingVoice !== ''} onClick={() => void choose(voice.voiceId)}>{savingVoice === voice.voiceId ? 'Saving…' : selected ? 'Selected' : 'Use voice'}</button>
          </div>
        </article>;
      })}
      {!loading && settings && filteredVoices.length === 0 && <div className="voice-empty">No voices match “{search}”. Try a voice name or ID.</div>}
    </section>
    <footer className="voice-footer"><span role="status">{status}</span><button className="save-preferences" type="button" disabled={loading} onClick={() => void refresh()}>{loading ? 'Loading…' : 'Refresh voice list'}</button></footer>
  </main>;
}
