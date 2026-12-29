import React, { useEffect, useRef, useState } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { callFunction } from './api';
import './styles.css';

const characters = [
  { name: 'Maomao', folder: 'maomao', states: [
    { file: 'waiting', label: 'Ready', message: 'What shall we work on today?' },
    { file: 'thinking', label: 'Thinking', message: 'Let me think about that…' },
    { file: 'answering', label: 'Speaking', message: 'Here’s what I found for you.' },
    { file: 'happy', label: 'Happy', message: 'That went rather well!' },
  ] },
  { name: 'Todo', folder: 'todo', states: [
    { file: 'waiting', label: 'Ready', message: 'What are we working on today, bratha?' },
    { file: 'listening', label: 'Listening', message: 'I’m listening, bratha!' },
    { file: 'thinking', label: 'Thinking', message: 'Let me think this through…' },
    { file: 'answering', label: 'Speaking', message: 'Locked in, bratha!' },
  ] },
];

function Mark({ small = false }) {
  return <svg className={small ? 'mark small' : 'mark'} viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <path d="M20 2.5 24.4 14 36 20l-11.6 5.2L20 37.5l-4.6-12.3L4 20l11.4-6L20 2.5Z" fill="currentColor" />
    <path d="m20 11 2.3 7 6.7 2-6.7 2.3L20 29l-2.4-6.7L11 20l6.6-2 2.4-7Z" fill="#c8b7ff" />
  </svg>;
}

function Arrow({ diagonal = false }) {
  return <span aria-hidden="true" className="arrow">{diagonal ? '↗' : '→'}</span>;
}

function CharacterStage() {
  const [position, setPosition] = useState({ characterIndex: 0, stateIndex: 0 });
  const [playing, setPlaying] = useState(true);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPlaying(!preference.matches);
    const onChange = () => setPlaying(!preference.matches);
    preference.addEventListener('change', onChange);
    return () => preference.removeEventListener('change', onChange);
  }, []);
  const { characterIndex, stateIndex } = position;
  const character = characters[characterIndex];
  const state = character.states[stateIndex];
  const nextCharacter = () => {
    setPosition((current) => ({ characterIndex: (current.characterIndex + 1) % characters.length, stateIndex: 0 }));
  };
  const interact = () => {
    setPosition((current) => {
      const nextState = current.stateIndex + 1;
      return nextState < characters[current.characterIndex].states.length
        ? { ...current, stateIndex: nextState }
        : { characterIndex: (current.characterIndex + 1) % characters.length, stateIndex: 0 };
    });
  };
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(interact, 4500);
    return () => window.clearTimeout(timer);
  }, [playing, position]);
  return <section className="character-stage" aria-label="Interactive character preview">
    <div className="stage-grid" aria-hidden="true" />
    <div className="stage-orbit orbit-one" aria-hidden="true" />
    <div className="stage-orbit orbit-two" aria-hidden="true" />
    <span className="stage-star star-one" aria-hidden="true">✦</span>
    <span className="stage-star star-two" aria-hidden="true">✧</span>
    <div className="stage-top"><span className="live-dot" /> LIVE CHARACTER</div>
    <div className="stage-number" aria-hidden="true">FIG. 01</div>
    <button className="character-button" type="button" onClick={interact} aria-label="Skip to the next animation or character">
      <img key={`${character.folder}-${state.file}`} src={`/characters/${character.folder}/${state.file}.gif`} alt={`${character.name} — ${state.label}`} />
    </button>
    <div className="speech-bubble"><span className="bubble-spark">✦</span>{state.message}</div>
    <div className="stage-controls">
      <div><strong>{character.name}</strong><span className="state-label"><i />{state.label}</span></div>
      <div className="stage-actions">
        <button type="button" onClick={() => setPlaying((current) => !current)} aria-label={playing ? 'Pause automatic cycling' : 'Play automatic cycling'}>{playing ? 'Ⅱ' : '▶'}</button>
        <button type="button" onClick={nextCharacter}>Change character <span aria-hidden="true">↻</span></button>
      </div>
    </div>
    <span className="stage-hint">Click the character to skip</span>
  </section>;
}

function Signup() {
  const [status, setStatus] = useState({ kind: 'idle', text: '' });
  const submit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get('email') || '').trim();
    setStatus({ kind: 'pending', text: '' });
    try {
      await callFunction('signup', { email });
      form.reset();
      setStatus({ kind: 'success', text: 'You’re on the waitlist. See you at launch!' });
    } catch (error) {
      setStatus({ kind: 'error', text: error.message || 'Could not join the waitlist.' });
    }
  };
  return <div id="waitlist" className="signup">
    <form className="signup-form" onSubmit={submit}>
      <label className="sr-only" htmlFor="signup-email">Your email address</label>
      <input id="signup-email" name="email" type="email" autoComplete="email" placeholder="Your email address" maxLength={254} required />
      <button type="submit" disabled={status.kind === 'pending'}>{status.kind === 'pending' ? 'Joining…' : 'Join the waitlist'} <Arrow /></button>
    </form>
    <p className={`form-note ${status.kind}`} role="status">{status.text || 'Early access updates only. No spam, ever.'}</p>
    <div className="signup-social-proof">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="9" cy="8" r="3" /><path d="M3 19v-1.5a6 6 0 0 1 12 0V19H3Z" />
        <path d="M16 5.3a3 3 0 0 1 0 5.7M17 13a5 5 0 0 1 4 4.9V19h-3" />
      </svg>
      <span><strong>1,500+ people</strong> have already joined the waitlist.</span>
    </div>
  </div>;
}

function Contact({ dialogRef }) {
  const [status, setStatus] = useState({ kind: 'idle', text: '' });
  const submit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setStatus({ kind: 'pending', text: '' });
    try {
      await callFunction('contact', { email: String(data.get('email') || '').trim(), message: String(data.get('message') || '').trim() });
      form.reset();
      setStatus({ kind: 'success', text: 'Message sent. Thanks for getting in touch!' });
    } catch (error) {
      setStatus({ kind: 'error', text: error.message || 'Could not send your message.' });
    }
  };
  return <dialog ref={dialogRef} className="contact-dialog" onClose={() => setStatus({ kind: 'idle', text: '' })}>
    <div className="dialog-heading"><div><span className="eyebrow">GET IN TOUCH</span><h2>Contact us</h2></div>
      <button className="close-button" type="button" onClick={() => dialogRef.current?.close()} aria-label="Close contact form">×</button></div>
    <p>Have a question or an idea? Send us a message.</p>
    <form onSubmit={submit}>
      <label htmlFor="contact-email">Email address</label>
      <input id="contact-email" name="email" type="email" autoComplete="email" maxLength={254} required />
      <label htmlFor="contact-message">Message</label>
      <textarea id="contact-message" name="message" rows={5} maxLength={5000} required placeholder="Write your message…" />
      <button className="primary-button" disabled={status.kind === 'pending'}>{status.kind === 'pending' ? 'Sending…' : 'Send message'} <Arrow /></button>
      <p className={`form-note ${status.kind}`} role="status">{status.text}</p>
    </form>
  </dialog>;
}

function Demo() {
  const videoUrl = import.meta.env.VITE_DEMO_VIDEO_URL || '/aura-demo.mp4';
  const posterUrl = import.meta.env.VITE_DEMO_POSTER_URL || (import.meta.env.VITE_DEMO_VIDEO_URL ? undefined : '/aura-demo-poster.jpg');
  const [videoFailed, setVideoFailed] = useState(false);
  const [nearViewport, setNearViewport] = useState(false);
  const [visible, setVisible] = useState(false);
  const frameRef = useRef(null);
  const videoRef = useRef(null);
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    if (!('IntersectionObserver' in window)) {
      setNearViewport(true);
      setVisible(true);
      return;
    }
    const preloadObserver = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setNearViewport(true);
        preloadObserver.disconnect();
      }
    }, { rootMargin: '300px' });
    const playbackObserver = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.2 });
    preloadObserver.observe(frame);
    playbackObserver.observe(frame);
    return () => { preloadObserver.disconnect(); playbackObserver.disconnect(); };
  }, []);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !nearViewport) return;
    if (visible) {
      video.muted = true;
      void video.play().catch(() => { /* Native controls remain available if autoplay is blocked. */ });
    } else video.pause();
  }, [nearViewport, visible, videoFailed]);
  return <section id="demo" className="demo-section">
    <div className="demo-heading">
      <div><span className="eyebrow"><span className="eyebrow-line" /> THE DEMO</span><h2>See Aura in action.</h2></div>
      <p>A closer look at your animated desktop companion.</p>
    </div>
    {!videoFailed ? <div ref={frameRef} className="demo-video-frame">
      <video ref={videoRef} className="demo-video" controls muted loop playsInline autoPlay={visible} preload="metadata"
        poster={nearViewport ? posterUrl : undefined} src={nearViewport ? videoUrl : undefined}
        aria-label="Aura Agent product demo" onError={() => setVideoFailed(true)} />
    </div> :
      <div className="demo-placeholder">
        <div className="demo-window" aria-hidden="true">
          <div className="mini-top"><i /><i /><i /></div>
          <div className="mini-content"><div className="mini-sidebar"><Mark small /><b /><b /><b /></div>
            <div className="mini-chat"><span /><span /><span /></div>
            <img src="/characters/maomao/waiting.gif" alt="" />
          </div>
        </div>
        <div className="demo-placeholder-caption"><span className="play-icon" aria-hidden="true">▶</span><div><strong>Product walkthrough</strong><small>Demo video unavailable</small></div></div>
      </div>}
  </section>;
}

function App() {
  const contactRef = useRef(null);
  const openContact = () => contactRef.current?.showModal();
  useEffect(() => {
    const dialog = contactRef.current;
    const backdrop = (event) => { if (event.target === dialog) dialog.close(); };
    dialog?.addEventListener('click', backdrop);
    return () => dialog?.removeEventListener('click', backdrop);
  }, []);
  return <>
    <header className="site-header"><div className="header-inner">
      <a className="brand" href="#" aria-label="Aura Agent home"><Mark /><span>Aura <b>Agent</b></span></a>
      <nav aria-label="Main navigation"><a href="#demo">Demo</a><button type="button" onClick={openContact}>Contact us</button></nav>
      <a className="header-cta" href="#waitlist">Early access <Arrow diagonal /></a>
    </div></header>
    <main>
      <section className="hero page-width">
        <div className="hero-copy">
          <div className="eyebrow"><span className="eyebrow-line" /> INTRODUCING AURA AGENT</div>
          <h1>Your AI companion,<br /><em>with personality.</em></h1>
          <p className="hero-description">An animated AI agent for your desktop. Talk, get things done, and make your workspace feel a little more alive.</p>
          <Signup />
          <div className="hero-details"><span><i>✦</i> Animated characters</span><span><i>◉</i> Voice interaction</span><span><i>⌘</i> Desktop AI</span></div>
        </div>
        <CharacterStage />
      </section>
      <div className="page-width"><Demo /></div>
      <section className="features-section page-width" aria-labelledby="features-title">
        <div className="eyebrow"><span className="eyebrow-line" /> ABOUT AURA AGENT</div>
        <h2 id="features-title">An AI companion for your desktop.</h2>
        <div className="features-grid">
          <article><h3>Animated characters</h3><p>Choose a companion with its own personality and animated states for listening, thinking, and speaking.</p></article>
          <article><h3>Voice interaction</h3><p>Click your character to talk and hear responses aloud as you work on your desktop.</p></article>
          <article><h3>Connected apps</h3><p>Use supported connections and permissions to help your agent work with your tools and schedule.</p></article>
        </div>
      </section>
    </main>
    <footer className="site-footer page-width"><a className="brand footer-brand" href="#"><Mark small /><span>Aura Agent</span></a><span suppressHydrationWarning>© {new Date().getFullYear()} Aura Agent</span><button type="button" onClick={openContact}>Contact us</button></footer>
    <Contact dialogRef={contactRef} />
  </>;
}

export { App };

if (!import.meta.env.SSR) {
  const root = document.getElementById('root');
  if (root.hasChildNodes()) hydrateRoot(root, <App />);
  else createRoot(root).render(<App />);
}
