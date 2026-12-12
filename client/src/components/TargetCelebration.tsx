// Target achieved: the Matsya-yantra (owner, 26 Nov 2026: "when target reached, Matsya-veda Arjuna arrow target fish GIF animation"). An original
// drawing in SVG + CSS (no outside GIF or copied art): a wooden fish turning on a wheel at the top of a pole, its reflection in the water basin
// below, a bow at the side; the arrow flies up and pierces the fish's eye, a burst of light, then "Target achieved!". Shown once per achieved
// target per viewer (components/Targets.tsx remembers it), closes by itself after ~6 s. Visitors who ask for less motion get the still picture
// of the hit (CSS in index.css, .m4t-cele-*; animations only under prefers-reduced-motion: no-preference).
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

// Geometry (viewBox 320 × 300): the eye of the fish is the arrow's end point.
const EYE = { x: 219, y: 33 }

export function MatsyaYantra({ play = 0, className }: { play?: number; className?: string }) {
  return (
    // key = play: a new number restarts every animation (Replay)
    <svg key={play} viewBox="0 0 320 300" className={className} role="img" aria-label="An arrow pierces the eye of the turning fish above the water basin" data-matsya>
      <defs>
        <radialGradient id="m4t-cele-glow" cx="50%" cy="42%" r="60%">
          <stop offset="0%" stopColor="#f3e8ff" />
          <stop offset="70%" stopColor="#faf7fd" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="m4t-cele-water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4d8ebd" />
          <stop offset="100%" stopColor="#0d3a5c" />
        </linearGradient>
        <linearGradient id="m4t-cele-wood" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f59e42" />
          <stop offset="100%" stopColor="#c2410c" />
        </linearGradient>
        <clipPath id="m4t-cele-pool"><ellipse cx="200" cy="262" rx="62" ry="14" /></clipPath>
      </defs>
      <circle cx="170" cy="140" r="150" fill="url(#m4t-cele-glow)" />

      {/* pole + turning wheel */}
      <line x1="200" y1="46" x2="200" y2="252" stroke="#124e78" strokeWidth="4" strokeLinecap="round" />
      <g className="m4t-cele-wheel">
        <circle cx="200" cy="110" r="18" fill="none" stroke="#124e78" strokeWidth="3" />
        {[0, 60, 120].map((a) => <line key={a} x1="200" y1="92" x2="200" y2="128" stroke="#124e78" strokeWidth="2" transform={`rotate(${a} 200 110)`} />)}
        <circle cx="200" cy="110" r="4" fill="#f29f05" />
      </g>

      {/* the wooden fish */}
      <g className="m4t-cele-fish">
        <path d="M168 33 L154 21 L157 33 L154 45 Z" fill="url(#m4t-cele-wood)" stroke="#9a3412" strokeWidth="1.5" strokeLinejoin="round" />
        <ellipse cx="196" cy="33" rx="30" ry="12" fill="url(#m4t-cele-wood)" stroke="#9a3412" strokeWidth="1.5" />
        <path d="M186 23 Q194 33 186 43" fill="none" stroke="#9a3412" strokeWidth="1.2" opacity=".7" />
        <path d="M193 45 L201 53 L205 44" fill="#f59e42" stroke="#9a3412" strokeWidth="1.2" strokeLinejoin="round" />
        <circle cx={EYE.x} cy={EYE.y} r="3.4" fill="#fff" stroke="#0d3a5c" strokeWidth="1.2" />
        <circle cx={EYE.x} cy={EYE.y} r="1.4" fill="#0d3a5c" />
      </g>

      {/* the water basin and the fish's reflection (Arjuna aimed by looking down into it) */}
      <ellipse cx="200" cy="262" rx="74" ry="20" fill="#f29f05" opacity=".9" />
      <ellipse cx="200" cy="262" rx="62" ry="14" fill="url(#m4t-cele-water)" />
      <g clipPath="url(#m4t-cele-pool)">
        <g transform="matrix(1 0 0 -0.32 0 272.6)" opacity=".45">
          <g className="m4t-cele-reflect">
            <path d="M168 33 L154 21 L157 33 L154 45 Z" fill="#f59e42" />
            <ellipse cx="196" cy="33" rx="30" ry="12" fill="#f59e42" />
            <circle cx={EYE.x} cy={EYE.y} r="3" fill="#fff" />
          </g>
        </g>
        <ellipse cx="200" cy="262" rx="20" ry="4" fill="none" stroke="#fff" strokeOpacity=".5" className="m4t-cele-ripple" />
        <ellipse cx="200" cy="262" rx="20" ry="4" fill="none" stroke="#fff" strokeOpacity=".4" className="m4t-cele-ripple m4t-cele-ripple2" />
      </g>

      {/* the bow at the side, along the arrow's line */}
      <g className="m4t-cele-bow">
        <path d="M48 202 Q 106 190 112 248" fill="none" stroke="#124e78" strokeWidth="5" strokeLinecap="round" />
        <line x1="48" y1="202" x2="112" y2="248" stroke="#0d3a5c" strokeWidth="1.3" />
      </g>

      {/* the arrow: drawn at the hit (tip in the eye); it flies in from the bow */}
      <g className="m4t-cele-arrow">
        <line x1={EYE.x - 30} y1={EYE.y + 42} x2={EYE.x - 2} y2={EYE.y + 3} stroke="#0d3a5c" strokeWidth="2.6" strokeLinecap="round" />
        <path d={`M${EYE.x} ${EYE.y} L${EYE.x - 9.5} ${EYE.y + 5.5} L${EYE.x - 2.5} ${EYE.y + 10.5} Z`} fill="#0d3a5c" />
        <path d={`M${EYE.x - 30} ${EYE.y + 42} l-8 2 l4 -7 Z M${EYE.x - 30} ${EYE.y + 42} l2 8 l4 -7 Z`} fill="#f29f05" />
      </g>

      {/* the burst at the hit */}
      <g className="m4t-cele-burst">
        {Array.from({ length: 10 }, (_, i) => i * 36).map((a) => (
          <line key={a} x1={EYE.x} y1={EYE.y - 9} x2={EYE.x} y2={EYE.y - 20} stroke={a % 72 === 0 ? '#f29f05' : '#124e78'} strokeWidth="2.4" strokeLinecap="round" transform={`rotate(${a} ${EYE.x} ${EYE.y})`} />
        ))}
        <circle cx={EYE.x} cy={EYE.y} r="7" fill="none" stroke="#f29f05" strokeWidth="1.6" />
      </g>
      <g className="m4t-cele-sparks" fill="#f29f05">
        {[[250, 18, 1], [262, 52, 0.8], [178, 8, 0.7], [240, 70, 0.6], [150, 60, 0.6]].map(([x, y, s], i) => (
          <path key={i} d="M0 -6 L1.6 -1.6 L6 0 L1.6 1.6 L0 6 L-1.6 1.6 L-6 0 L-1.6 -1.6 Z" transform={`translate(${x} ${y}) scale(${s})`} className={`m4t-cele-spark m4t-cele-spark${i}`} />
        ))}
      </g>
    </svg>
  )
}

export function TargetCelebration({ open, title, detail, onClose }: { open: boolean; title: string; detail: string; onClose: () => void }) {
  const [play, setPlay] = useState(0)
  const still = typeof window !== 'undefined' && (document.documentElement.dataset.motion === 'off' || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    if (!open) return
    const t = window.setTimeout(onClose, still ? 8000 : 6500)
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => { window.clearTimeout(t); window.removeEventListener('keydown', esc) }
  }, [open, play, still, onClose])
  if (!open) return null
  // Rendered into document.body: inside the page, Design Model 2's rise-in animation (a transform on the page blocks) would make this "fixed"
  // window follow the page instead of the screen, so it showed far down (owner, 28 Nov 2026: "replay ... show down the screen").
  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-[#071d2e]/55 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="Target achieved"
      onClick={onClose} data-target-celebration data-still={still ? '1' : '0'}>
      <div className="m4t-cele-card relative w-full max-w-sm overflow-hidden rounded-2xl bg-white p-5 text-center shadow-float" onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={onClose} className="absolute top-3 right-3 rounded-full p-1 text-muted hover:bg-paper hover:text-ink" aria-label="Close" data-cele-close><X className="size-5" /></button>
        <MatsyaYantra play={play} className="mx-auto w-full max-w-[280px]" />
        <div className="m4t-cele-text">
          <p className="mt-1 text-xl font-bold text-brand">Target achieved!</p>
          <p className="mt-1 text-sm font-semibold text-ink">{title}</p>
          <p className="mt-0.5 text-sm text-muted">{detail}</p>
          <p className="mt-2 text-[11px] text-muted">Like Arjuna at the Matsya-yantra: eyes on the target, and the arrow found it.</p>
        </div>
        {!still && <button type="button" className="mt-3 text-xs font-semibold text-brand underline" onClick={() => setPlay((p) => p + 1)} data-cele-replay-inner>Play again</button>}
      </div>
    </div>,
    document.body,
  )
}
