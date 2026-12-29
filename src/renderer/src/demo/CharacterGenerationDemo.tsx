import { useEffect, useRef, useState } from 'react';
import type { DemoCharacterAssets } from '../../../main/types';
import logoUrl from '../../../../assets/logo.png';
import './CharacterGenerationDemo.css';

const steps = [
  { title: 'Reading the character brief', detail: 'Building a personality and visual direction' },
  { title: 'Creating the character preview', detail: 'Rendering the first expressions' },
  { title: 'Generating animation states', detail: 'Preparing listening, thinking, and answering loops' },
  { title: 'Checking animation transitions', detail: 'Matching motion between each state' },
  { title: 'Finishing the character profile', detail: 'Saving the generated character pack' },
];
const animationCards = [
  { key: 'waiting', title: 'Waiting', caption: 'Ready for a prompt' },
  { key: 'listening', title: 'Listening', caption: 'Capturing the user' },
  { key: 'thinking', title: 'Thinking', caption: 'Working through a reply' },
  { key: 'answering', title: 'Answering', caption: 'Speaking to the user' },
];
const expressionCards = [
  { key: 'happy', title: 'Happy' }, { key: 'shy', title: 'Shy' }, { key: 'surprised', title: 'Surprised' }, { key: 'angry', title: 'Angry' }, { key: 'bored', title: 'Bored' },
];

export default function CharacterGenerationDemo() {
  const [assets, setAssets] = useState<DemoCharacterAssets>({});
  const [phase, setPhase] = useState<'idle' | 'generating' | 'complete'>('idle');
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [selectedAnimation, setSelectedAnimation] = useState<string | null>(null);
  const viewerRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = viewerRef.current;
    if (!dialog) return;
    if (selectedAnimation && !dialog.open) dialog.showModal();
    else if (!selectedAnimation && dialog.open) dialog.close();
  }, [selectedAnimation]);

  useEffect(() => {
    void window.aura.getDemoCharacterAssets().then(setAssets).catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'Could not load the Maomao demo assets.'));
  }, []);
  useEffect(() => {
    if (phase !== 'generating') return;
    const timer = setTimeout(() => {
      if (step + 1 >= steps.length) setPhase('complete');
      else setStep((current) => current + 1);
    }, 920);
    return () => clearTimeout(timer);
  }, [phase, step]);

  const progress = phase === 'complete' ? 100 : phase === 'generating' ? Math.round(((step + 1) / steps.length) * 100) : 0;
  const previewKey = phase === 'complete' ? 'waiting' : 'portrait';
  const previewVisible = phase === 'complete' || (phase === 'generating' && step >= 1);
  const revealedAnimations = phase === 'complete' ? animationCards.length : phase === 'generating' ? [0, 0, 1, 3, 4][step] ?? 0 : 0;
  const viewerItems = [
    ...(previewVisible && assets[previewKey] ? [{ key: previewKey, title: 'Character preview' }] : []),
    ...animationCards.slice(0, revealedAnimations).filter((card) => assets[card.key]),
    ...(phase === 'complete' ? expressionCards.filter((card) => assets[card.key]) : []),
  ].filter((item, index, items) => items.findIndex((other) => other.key === item.key) === index);
  const viewerIndex = viewerItems.findIndex((item) => item.key === selectedAnimation);
  const viewerItem = viewerItems[viewerIndex];
  const moveViewer = (direction: number) => {
    if (viewerItems.length < 2) return;
    setSelectedAnimation(viewerItems[(viewerIndex + direction + viewerItems.length) % viewerItems.length].key);
  };
  const startGeneration = () => { setError(''); setStep(0); setPhase('generating'); };

  return <main className="character-demo">
    <aside className="demo-sidebar">
      <div className="demo-brand"><img src={logoUrl} alt="Aura Agent" /><span>AURA<span className="demo-brand-light">/STUDIO</span></span></div>
      <div className="demo-side-label">WORKSPACE</div>
      <div className="demo-nav active"><span className="demo-nav-icon">✦</span> Character generation</div>
      <div className="demo-nav muted"><span className="demo-nav-icon">◷</span> Generation history</div>
      <div className="demo-sidebar-bottom"><span className="demo-live-dot" />Demo simulation<span className="demo-build">LOCAL PREVIEW</span></div>
    </aside>

    <section className="demo-content">
      <header className="demo-topbar"><div className="demo-breadcrumb">Character Studio <span>/</span> New character</div><div className="demo-demo-tag"><i /> AI GENERATION · DEMO</div></header>
      <div className="demo-heading"><div><div className="demo-eyebrow">CHARACTER CREATOR</div><h1>Bring a character to life</h1><p>Turn a character brief into a ready-to-use animated companion.</p></div><div className="demo-step-tag">STEP 01 <span>—</span> GENERATE</div></div>

      <div className="demo-layout">
        <section className="demo-brief-card">
          <div className="demo-card-top"><div><span className="demo-card-kicker">YOUR CHARACTER BRIEF</span><h2>Who should we create?</h2></div><span className="demo-sparkle">✦</span></div>
          <div className="demo-prompt-label">DESCRIPTION</div>
          <div className="demo-prompt-box">A close-up portrait of Maomao, pale skin with subtle freckles, striking emerald-green eyes, and a faint smug smirk. Her dark forest-green hair is styled in a small top bun with twin low pigtails, secured by blue hair ties and red beads, featuring messy bangs. She wears a sage-green hanfu over a light pink undergarment. Framed as a tight bust shot with a slight head tilt and direct eye contact, finished with crisp black outlines and vibrant cel shading.</div>
          <div className="demo-tags"><span>Herbalist</span><span>Calm</span><span>Observant</span></div>
          <div className="demo-divider" />
          <div className="demo-section-title">Generation plan</div>
          <div className="demo-timeline">
            {steps.map((item, index) => {
              const isDone = phase === 'complete' || (phase === 'generating' && index < step);
              const isCurrent = phase === 'generating' && index === step;
              return <div className={`demo-timeline-row${isDone ? ' done' : ''}${isCurrent ? ' current' : ''}`} key={item.title}>
                <span className="demo-timeline-mark">{isDone ? '✓' : isCurrent ? <i /> : String(index + 1).padStart(2, '0')}</span>
                <div><strong>{item.title}</strong><small>{item.detail}</small></div>
              </div>;
            })}
          </div>
          {phase !== 'complete' ? <button className="demo-generate-button" type="button" disabled={!assets.waiting || phase === 'generating'} onClick={startGeneration}>{phase === 'generating' ? <><span className="demo-button-spinner" /> Generating character…</> : <>✦ &nbsp; Generate character</>}</button> : <button className="demo-generate-button complete-button" type="button" onClick={startGeneration}>↻ &nbsp; Generate again</button>}
          <div className="demo-simulation-note">Simulation only · Uses the local Maomao animation pack</div>
        </section>

        <section className={`demo-output-card${phase === 'complete' ? ' output-ready' : ''}`}>
          <div className="demo-output-head"><div><span className="demo-card-kicker">GENERATED OUTPUT</span><h2>{phase === 'complete' ? 'Character ready' : phase === 'generating' ? 'Creating your character' : 'Preview canvas'}</h2></div><span className={`demo-output-status${phase === 'complete' ? ' ready' : ''}`}><i />{phase === 'complete' ? 'READY' : phase === 'generating' ? `${progress}%` : 'WAITING'}</span></div>
          <div className={`demo-preview${phase === 'generating' ? ' preview-generating' : ''}`}>
            <div className="demo-preview-grid" />
            {previewVisible && assets[previewKey] ? <img className={`demo-preview-character${phase === 'generating' && step === 1 ? ' materializing' : ''}`} src={assets[previewKey]} alt="Maomao character animation preview" /> : <div className="demo-preview-placeholder"><span>✦</span><small>{error || (phase === 'generating' ? 'Preparing character render…' : 'Character preview will appear here')}</small></div>}
            {previewVisible && assets[previewKey] && <button className="demo-preview-open" type="button" onClick={() => setSelectedAnimation(previewKey)}>Open preview ↗</button>}
            <div className="demo-preview-label"><span className="demo-live-dot" />{phase === 'complete' ? 'MAOMAO · CHARACTER PREVIEW' : phase === 'generating' ? steps[step]?.title.toUpperCase() : 'AWAITING GENERATION'}</div>
            {phase === 'generating' && <div className="demo-scanline" />}
          </div>
          <div className="demo-progress-row"><div className="demo-progress-copy"><span>{phase === 'complete' ? 'Generation complete' : phase === 'generating' ? steps[step]?.title : 'Ready when you are'}</span><strong>{progress}%</strong></div><div className="demo-progress-track"><i style={{ width: `${progress}%` }} /></div></div>

          <div className="demo-animation-heading"><div><span className="demo-card-kicker">ANIMATION PACK</span><h3>Conversation states</h3></div><span>4 ANIMATIONS</span></div>
          <div className="demo-animation-grid">{animationCards.map((card, index) => <button type="button" disabled={index >= revealedAnimations || !assets[card.key]} onClick={() => setSelectedAnimation(card.key)} className={`demo-animation-card${index < revealedAnimations ? ' selected' : ''}`} key={card.key}>
            {index < revealedAnimations && assets[card.key] ? <img className="demo-animation-revealed" src={assets[card.key]} alt="" /> : <span className="demo-animation-fallback"><span>◇</span><small>{phase === 'generating' && step >= 2 ? 'Processing' : 'Queued'}</small></span>}
            <span className="demo-animation-copy"><strong>{card.title}</strong><small>{card.caption}</small></span><span className="demo-animation-check">✓</span>
          </button>)}</div>
        </section>
      </div>

      {phase === 'complete' && <section className="demo-expressions"><div className="demo-animation-heading"><div><span className="demo-card-kicker">EXPRESSION SET</span><h3>Character reactions</h3></div><span>5 EXPRESSIONS</span></div><div className="demo-expression-grid">{expressionCards.map((card) => <button className="demo-expression-card" type="button" key={card.key} disabled={!assets[card.key]} onClick={() => setSelectedAnimation(card.key)}>{assets[card.key] ? <img src={assets[card.key]} alt="" /> : null}<span>{card.title}</span></button>)}</div></section>}
      <footer className="demo-footer"><span>✦ &nbsp; The animation preview uses Maomao’s existing character assets.</span><span>CHARACTER STUDIO <b>·</b> DEMO MODE</span></footer>
    </section>
    <dialog ref={viewerRef} className="demo-viewer" aria-labelledby="demo-viewer-title" onClose={() => setSelectedAnimation(null)} onClick={(event) => { if (event.target === event.currentTarget) setSelectedAnimation(null); }} onKeyDown={(event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); moveViewer(event.key === 'ArrowLeft' ? -1 : 1); }
    }}>
      <div className="demo-viewer-header"><div><span className="demo-card-kicker">ANIMATION VIEWER</span><h2 id="demo-viewer-title">{viewerItem?.title ?? 'Animation'}</h2></div><button type="button" onClick={() => setSelectedAnimation(null)} aria-label="Close viewer">✕</button></div>
      <div className="demo-viewer-stage">{viewerItem && assets[viewerItem.key] && <img src={assets[viewerItem.key]} alt={`${viewerItem.title} animation`} />}</div>
      <div className="demo-viewer-footer"><button type="button" disabled={viewerItems.length < 2} onClick={() => moveViewer(-1)}>← Previous</button><span>{viewerIndex + 1} / {viewerItems.length}</span><button type="button" disabled={viewerItems.length < 2} onClick={() => moveViewer(1)}>Next →</button></div>
    </dialog>
  </main>;
}
