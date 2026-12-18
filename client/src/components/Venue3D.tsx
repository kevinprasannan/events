// 3D venue (owner, 13 Dec 2026: "show event seat selection with 3d view"; chose a full 3D venue in the booking window, the websites and
// the venue designer). Built with three.js (MIT), loaded only when the 3D view opens (React.lazy in Event.tsx). The layout follows the 2D
// VenueMap exactly (same section boxes, rotation, curved / tapered rows, tables, standing zones, stage), drawn on a nominal 900 px canvas
// and turned into world units; seated rows rise away from the stage like a theatre. The seat ids are the same as the 2D map's, so booking,
// prices and taken seats need nothing new.
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Armchair, Eye, Maximize2, RotateCw, ZoomIn, ZoomOut } from 'lucide-react'
import { money } from '../lib/format'
import { priceRange, seatPrice, seatedGeometry, type EventSection, type EventSectionView, type StageBox } from './Event'

type Sec = EventSection | EventSectionView
export interface Venue3DProps {
  sections: Sec[]; stage?: string | null; stageBox?: StageBox; taken?: string[]; selected?: string[]; standingLeft?: Record<string, number>
  prices?: Record<string, number | null>; rowPrices?: Record<string, Record<string, number | null>>; currency?: string; onSeat?: (id: string, section: Sec) => void; onZone?: (section: Sec) => void
  /** Designer preview: no picking, a smaller frame. */
  preview?: boolean; height?: number
}

const W = 900 // nominal canvas width in px, as the 2D map
const F = 40 / W // px → world units
const COLORS = { taken: '#cbd5e1', mine: '#16a34a', hover: '#facc15', riser: '#c7d2dc', floor: '#e3e9ee', stage: '#1f2a37', bg: '#eef3f7' }

interface Seat3D { id: string; section: Sec; x: number; z: number; elev: number; yaw: number; size: number; label: string }
interface Zone3D { section: Sec; x: number; z: number; w: number; d: number; yaw: number; shape: string }
interface Label3D { text: string; sub?: string; x: number; z: number; y: number; color: string; section: Sec }

/** The 2D map's placement (VenueMap) on a 900 px canvas, then each section's seats / tables / zone in world units. */
export function venueLayout(sections: Sec[], stageBox?: StageBox) {
  const unit = (W * 0.62) / 100
  const geo = new Map(sections.filter((s) => s.kind === 'Seated').map((s) => {
    const g = seatedGeometry(s)
    const size = Math.max(5, Math.min(20, ((s.w / 100) * W - 6) / (g.w + 1)))
    return [s.id, { ...g, size }]
  }))
  const estimate = (s: Sec) => {
    const width = (s.w / 100) * W
    if (s.kind === 'Standing') return 18 + Math.max(48, Math.max(8, s.h) * 4)
    if (s.kind === 'Tables') {
      const cols = Math.max(1, Math.min(s.tables, Math.round(s.w / 7)))
      const cell = Math.min(64, (width - (cols - 1) * 8) / cols)
      return 18 + Math.ceil(s.tables / cols) * (cell + 8)
    }
    const g = geo.get(s.id)!
    return 18 + g.h * g.size
  }
  const free = (s: Sec) => (s.rotate ?? 0) !== 0 || (s.arc ?? 0) >= 150
  const stageTop = stageBox?.y != null ? stageBox.y * unit : 6
  const stageW = ((stageBox?.w ?? 44) / 100) * W
  const stageH = stageBox?.round ? stageW * 0.5 : Math.max(22, W * 0.03)
  const placed = new Map<string, { top: number; bottom: number }>()
  for (const s of [...sections].sort((a, b) => a.y - b.y)) {
    let top = free(s) ? s.y * unit : Math.max(s.y * unit, stageBox?.y != null ? 0 : stageTop + stageH + 4)
    if (!free(s)) for (const o of sections) {
      const p = placed.get(o.id)
      if (p && !free(o) && o.x < s.x + s.w && s.x < o.x + o.w && top < p.bottom + 8 && s.y * unit >= p.top) top = p.bottom + 8
    }
    const hgt = estimate(s), wid = (s.w / 100) * W
    const a = (((s.rotate ?? 0) % 360) * Math.PI) / 180
    const bboxH = Math.abs(wid * Math.sin(a)) + Math.abs(hgt * Math.cos(a))
    placed.set(s.id, { top, bottom: top + hgt / 2 + bboxH / 2 })
  }
  const sx = ((stageBox?.x ?? 50 - (stageBox?.w ?? 44) / 2) / 100) * W
  const stage = { x: (sx + stageW / 2 - W / 2) * F, z: (stageTop + stageH / 2) * F, w: stageW * F, d: stageH * F, round: !!stageBox?.round }
  const toWorld = (px: number, py: number) => ({ x: (px - W / 2) * F, z: py * F })

  const seats: Seat3D[] = [], zones: Zone3D[] = [], labels: Label3D[] = [], tables: { x: number; z: number; r: number; color: string; name: string }[] = []
  const faceStage = (x: number, z: number) => Math.atan2(stage.x - x, stage.z - z)
  for (const s of sections) {
    const color = s.color || '#124e78'
    const left = (s.x / 100) * W, top = placed.get(s.id)?.top ?? 0, wpx = (s.w / 100) * W, hgt = estimate(s)
    const cx = left + wpx / 2, cy = top + hgt / 2
    const a = (((s.rotate ?? 0) % 360) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a)
    const at = (lx: number, ly: number) => {
      const dx = left + lx - cx, dy = top + ly - cy
      return toWorld(cx + dx * cos - dy * sin, cy + dx * sin + dy * cos)
    }
    const centre = toWorld(cx, cy)
    if (s.kind === 'Standing') {
      const d = Math.max(48, Math.max(8, s.h) * 4)
      const c = at(wpx / 2, 18 + d / 2)
      zones.push({ section: s, x: c.x, z: c.z, w: wpx * F, d: d * F, yaw: -a, shape: s.shape ?? 'Rect' })
      labels.push({ text: s.name, sub: 'Standing', x: c.x, z: c.z, y: 1.4, color, section: s })
      continue
    }
    if (s.kind === 'Tables') {
      const cols = Math.max(1, Math.min(s.tables, Math.round(s.w / 7)))
      const colW = (wpx - (cols - 1) * 8) / cols
      const cell = Math.min(64, colW)
      for (let t = 0; t < s.tables; t++) {
        const c = t % cols, r = Math.floor(t / cols)
        const tx = c * (colW + 8) + colW / 2, ty = 18 + r * (cell + 8) + cell / 2
        const tc = at(tx, ty)
        tables.push({ x: tc.x, z: tc.z, r: cell * 0.24 * F, color, name: `T${t + 1}` })
        for (let n = 0; n < s.seatsPerTable; n++) {
          const ang = (n / s.seatsPerTable) * Math.PI * 2 - Math.PI / 2
          const p = at(tx + Math.cos(ang) * cell * 0.4, ty + Math.sin(ang) * cell * 0.4)
          const id = `${s.id}-T${t + 1}-${n + 1}`
          if (s.blocked.includes(id)) continue
          seats.push({ id, section: s, x: p.x, z: p.z, elev: 0, yaw: Math.atan2(tc.x - p.x, tc.z - p.z), size: cell * 0.2 * F, label: `${s.name} · table ${t + 1}, seat ${n + 1}` })
        }
      }
      labels.push({ text: s.name, x: centre.x, z: centre.z, y: 1.6, color, section: s })
      continue
    }
    const g = geo.get(s.id)!
    const dot = Math.max(4, g.size - 2)
    const offset = Math.max(0, (wpx - g.w * g.size) / 2)
    let maxElev = 0
    for (const p of g.seats) {
      if (s.blocked.includes(p.id)) continue
      const w = at(offset + p.x * g.size + dot / 2, 18 + p.y * g.size + dot / 2)
      const dist = Math.hypot(w.x - stage.x, w.z - stage.z) - Math.max(stage.w, stage.d) / 2
      const elev = Math.max(0, dist - 1.5) * 0.11
      maxElev = Math.max(maxElev, elev)
      seats.push({ id: p.id, section: s, x: w.x, z: w.z, elev, yaw: faceStage(w.x, w.z), size: dot * F * 1.15, label: `${s.name} · row ${p.row}, seat ${p.id.slice(p.id.indexOf('-') + 1 + p.row.length)}` })
    }
    labels.push({ text: s.name, x: centre.x, z: centre.z, y: maxElev + 1.6, color, section: s })
  }
  return { seats, zones, labels, tables, stage }
}

/** WebGL available in this browser? */
export function canUse3D() {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch { return false }
}

function textTexture(text: string, sub: string | undefined, color: string) {
  const c = document.createElement('canvas')
  c.width = 512; c.height = sub ? 160 : 112
  const g = c.getContext('2d')!
  g.font = '600 52px Outfit, system-ui, sans-serif'
  const w = Math.min(500, Math.max(g.measureText(text).width, sub ? g.measureText(sub).width * 0.7 : 0) + 48)
  g.fillStyle = 'rgba(255,255,255,0.92)'
  g.beginPath(); g.roundRect((512 - w) / 2, 4, w, c.height - 8, 28); g.fill()
  g.lineWidth = 6; g.strokeStyle = color; g.stroke()
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(text, 256, sub ? 58 : 56, 470)
  if (sub) { g.font = '500 36px Outfit, system-ui, sans-serif'; g.fillStyle = '#475569'; g.fillText(sub, 256, 116, 470) }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return { t, aspect: c.width / c.height }
}

export default function Venue3D(p: Venue3DProps) {
  const box = useRef<HTMLDivElement>(null)
  const props = useRef(p)
  props.current = p
  const api = useRef<{ paint: () => void; overview: () => void; fromSeat: (id: string) => void; zoom: (k: number) => void; spin: (on: boolean) => void } | null>(null)
  const [tip, setTip] = useState<{ x: number; y: number; text: string; sub?: string } | null>(null)
  const [failed, setFailed] = useState(false)
  const [spin, setSpin] = useState(false)
  const [view, setView] = useState<'overview' | 'seat'>('overview')
  const focus = useRef<string | null>(null)
  const shape = JSON.stringify([p.sections.map((s) => [s.id, s.kind, s.x, s.y, s.w, s.h, s.rows, s.seatsPerRow, s.firstRow, s.aisleAfter, s.curved, s.arc, s.taper, s.rotate, s.tables, s.seatsPerTable, s.blocked, s.color, s.name, s.shape]), p.stageBox, p.stage])

  useEffect(() => {
    const el = box.current
    if (!el) return
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }) } catch { setFailed(true); return }
    const L = venueLayout(props.current.sections, props.current.stageBox)
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    el.appendChild(renderer.domElement)
    renderer.domElement.style.display = 'block'
    renderer.domElement.style.touchAction = 'none'
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(COLORS.bg)
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa8b5, 1.6))
    const sun = new THREE.DirectionalLight(0xffffff, 1.4)
    sun.position.set(-12, 30, 18)
    scene.add(sun)
    const disposables: { dispose: () => void }[] = []
    const keep = <T extends { dispose: () => void }>(x: T) => { disposables.push(x); return x }

    // Bounds of everything, for the floor and the cameras.
    const pts = [...L.seats.map((s) => [s.x, s.z]), ...L.zones.flatMap((z) => [[z.x - z.w / 2, z.z - z.d / 2], [z.x + z.w / 2, z.z + z.d / 2]]), ...L.tables.map((t) => [t.x, t.z]),
      [L.stage.x - L.stage.w / 2, L.stage.z - L.stage.d / 2], [L.stage.x + L.stage.w / 2, L.stage.z + L.stage.d / 2]]
    const minX = Math.min(...pts.map((q) => q[0])), maxX = Math.max(...pts.map((q) => q[0])), minZ = Math.min(...pts.map((q) => q[1])), maxZ = Math.max(...pts.map((q) => q[1]))
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2, span = Math.max(maxX - minX, maxZ - minZ, 12)
    const maxElev = Math.max(0, ...L.seats.map((s) => s.elev))

    const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(span * 1.6, span * 1.6)), keep(new THREE.MeshStandardMaterial({ color: COLORS.floor, roughness: 0.95 })))
    floor.rotation.x = -Math.PI / 2
    floor.position.set(cx, 0, cz)
    scene.add(floor)

    // Stage (+ a screen behind a front stage) and its name.
    const stageMat = keep(new THREE.MeshStandardMaterial({ color: COLORS.stage, roughness: 0.6 }))
    const st = L.stage
    const stageMesh = st.round
      ? new THREE.Mesh(keep(new THREE.CylinderGeometry(st.w / 2, st.w / 2, 0.6, 48)), stageMat)
      : new THREE.Mesh(keep(new THREE.BoxGeometry(st.w, 0.6, Math.max(1.2, st.d))), stageMat)
    if (st.round) stageMesh.scale.z = Math.max(0.3, st.d / st.w)
    stageMesh.position.set(st.x, 0.3, st.z)
    scene.add(stageMesh)
    if (!st.round) {
      const screen = new THREE.Mesh(keep(new THREE.BoxGeometry(st.w * 1.1, 3.6, 0.2)), keep(new THREE.MeshStandardMaterial({ color: '#0f172a', emissive: '#1e3a5f', emissiveIntensity: 0.5 })))
      screen.position.set(st.x, 2.1, st.z - Math.max(1.2, st.d) / 2 - 0.3)
      scene.add(screen)
    }
    {
      const { t, aspect } = textTexture((props.current.stage || 'Stage').toUpperCase(), undefined, '#0f172a')
      keep(t)
      const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(Math.min(st.w * 0.7, 8), Math.min(st.w * 0.7, 8) / aspect)), keep(new THREE.MeshBasicMaterial({ map: t, transparent: true })))
      m.rotation.x = -Math.PI / 2
      m.position.set(st.x, 0.62, st.z)
      scene.add(m)
    }

    // Seats: cushion + back + riser, one instance per seat (thousands stay fast).
    const n = L.seats.length
    const cushionG = keep(new THREE.BoxGeometry(0.86, 0.22, 0.8)); cushionG.translate(0, 0.3, 0)
    const backG = keep(new THREE.BoxGeometry(0.86, 0.72, 0.16)); backG.translate(0, 0.62, -0.36)
    const seatMat = keep(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55 }))
    const cushion = new THREE.InstancedMesh(cushionG, seatMat, Math.max(1, n))
    const back = new THREE.InstancedMesh(backG, seatMat, Math.max(1, n))
    const risers = L.seats.filter((s) => s.elev > 0.03)
    const riser = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(1, 1, 1)), keep(new THREE.MeshStandardMaterial({ color: COLORS.riser, roughness: 0.9 })), Math.max(1, risers.length))
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0)
    L.seats.forEach((s, i) => {
      q.setFromAxisAngle(up, s.yaw)
      m4.compose(new THREE.Vector3(s.x, s.elev, s.z), q, new THREE.Vector3(s.size, s.size, s.size))
      cushion.setMatrixAt(i, m4); back.setMatrixAt(i, m4)
    })
    risers.forEach((s, i) => {
      q.setFromAxisAngle(up, s.yaw)
      m4.compose(new THREE.Vector3(s.x, s.elev / 2, s.z), q, new THREE.Vector3(s.size * 1.05, s.elev, s.size * 1.35))
      riser.setMatrixAt(i, m4)
    })
    cushion.count = back.count = n
    riser.count = risers.length
    scene.add(riser, cushion, back)

    // Tables.
    const tableMat = keep(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.4 }))
    for (const t of L.tables) {
      const top = new THREE.Mesh(keep(new THREE.CylinderGeometry(t.r, t.r, 0.08, 24)), tableMat)
      top.position.set(t.x, 0.62, t.z)
      const leg = new THREE.Mesh(keep(new THREE.CylinderGeometry(t.r * 0.12, t.r * 0.25, 0.6, 12)), keep(new THREE.MeshStandardMaterial({ color: t.color })))
      leg.position.set(t.x, 0.3, t.z)
      scene.add(top, leg)
    }

    // Standing zones (clickable).
    const zoneMeshes: THREE.Mesh[] = []
    for (const z of L.zones) {
      const color = z.section.color || '#124e78'
      let g: THREE.BufferGeometry
      if (z.shape === 'Ellipse' || z.shape === 'Kidney') { g = new THREE.CircleGeometry(0.5, 48); g.scale(z.w, z.d, 1) }
      else {
        const r = z.shape === 'Rounded' ? Math.min(z.w, z.d) * 0.25 : Math.min(z.w, z.d) * 0.06, w = z.w, d = z.d
        const sh = new THREE.Shape()
        sh.moveTo(-w / 2 + r, -d / 2); sh.lineTo(w / 2 - r, -d / 2); sh.quadraticCurveTo(w / 2, -d / 2, w / 2, -d / 2 + r)
        sh.lineTo(w / 2, d / 2 - r); sh.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2); sh.lineTo(-w / 2 + r, d / 2)
        sh.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r); sh.lineTo(-w / 2, -d / 2 + r); sh.quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2)
        g = new THREE.ShapeGeometry(sh)
      }
      keep(g)
      const mat = keep(new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.45, side: THREE.DoubleSide }))
      const mesh = new THREE.Mesh(g, mat)
      mesh.rotation.x = -Math.PI / 2
      mesh.rotation.z = z.yaw
      mesh.position.set(z.x, 0.04, z.z)
      mesh.userData.zone = z.section
      scene.add(mesh)
      zoneMeshes.push(mesh)
    }

    // Section names floating above each block.
    for (const l of L.labels) {
      const sec = l.section
      const range = priceRange(sec, props.current.prices, props.current.rowPrices)
      const cur = props.current.currency
      const sub = [l.sub, range != null && cur ? (range[0] === range[1] ? money(range[0], cur) : `${money(range[0], cur)}–${money(range[1], cur)}`) : null].filter(Boolean).join(' · ') || undefined
      const { t, aspect } = textTexture(l.text, sub, l.color)
      keep(t)
      const sp = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true })))
      const h = Math.max(1.1, span * 0.045)
      sp.scale.set(h * aspect, h, 1)
      sp.position.set(l.x, l.y, l.z)
      sp.renderOrder = 10
      scene.add(sp)
    }

    // Camera + controls.
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, span * 10)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.maxPolarAngle = Math.PI * 0.47
    controls.minDistance = 2
    controls.maxDistance = span * 2.5
    controls.autoRotateSpeed = 0.8
    const home = { pos: new THREE.Vector3(cx, Math.max(span * 0.4, maxElev + 5), maxZ + span * 0.3), target: new THREE.Vector3(cx, 0, cz + span * 0.04) }
    camera.position.copy(home.pos)
    controls.target.copy(home.target)
    let fly: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; start: number } | null = null
    const flyTo = (pos: THREE.Vector3, target: THREE.Vector3) => { fly = { from: camera.position.clone(), to: pos, tFrom: controls.target.clone(), tTo: target, start: performance.now() } }

    const size = () => {
      const w = el.clientWidth || 600, h = el.clientHeight || 420
      renderer.setSize(w, h, false)
      renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%'
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)

    // Colours follow taken / mine / hover without rebuilding the scene.
    const index = new Map(L.seats.map((s, i) => [s.id, i]))
    let hover = -1
    const c = new THREE.Color()
    const paint = () => {
      const pr = props.current
      const takenSet = new Set(pr.taken ?? []), mine = new Set(pr.selected ?? [])
      L.seats.forEach((s, i) => {
        c.set(i === hover && !takenSet.has(s.id) ? COLORS.hover : mine.has(s.id) ? COLORS.mine : takenSet.has(s.id) ? COLORS.taken : (s.section.color || '#124e78'))
        cushion.setColorAt(i, c); back.setColorAt(i, c)
      })
      if (cushion.instanceColor) cushion.instanceColor.needsUpdate = true
      if (back.instanceColor) back.instanceColor.needsUpdate = true
    }
    paint()

    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2()
    const hit = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect()
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const h = ray.intersectObjects([cushion, back, ...zoneMeshes], false)[0]
      if (!h) return null
      if (h.object.userData.zone) return { zone: h.object.userData.zone as Sec, rx: e.clientX - r.left, ry: e.clientY - r.top }
      return h.instanceId != null ? { seat: h.instanceId, rx: e.clientX - r.left, ry: e.clientY - r.top } : null
    }
    let down: { x: number; y: number } | null = null
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; setSpinOff() }
    const onMove = (e: PointerEvent) => {
      if (e.buttons) return
      const h = hit(e)
      const before = hover
      hover = h && 'seat' in h ? h.seat! : -1
      if (hover !== before) paint()
      const pr = props.current
      if (!h) { setTip(null); renderer.domElement.style.cursor = 'grab'; return }
      if ('zone' in h && h.zone) {
        const left = pr.standingLeft?.[h.zone.id]
        const price = pr.prices?.[h.zone.id] ?? ('price' in h.zone ? h.zone.price : null)
        setTip({ x: h.rx, y: h.ry, text: `${h.zone.name} · standing`, sub: [price != null && pr.currency ? money(price, pr.currency) : null, left != null ? (left === 0 ? 'Sold out' : `${left} left`) : null, pr.preview ? null : 'Click to add a ticket'].filter(Boolean).join(' · ') })
      } else if ('seat' in h) {
        const s = L.seats[h.seat!]
        const taken = (pr.taken ?? []).includes(s.id), mine = (pr.selected ?? []).includes(s.id)
        const price = seatPrice(s.section, s.id, pr.prices, pr.rowPrices)
        setTip({ x: h.rx, y: h.ry, text: s.label, sub: taken ? 'Booked' : [price != null && pr.currency ? money(price, pr.currency) : null, pr.preview ? null : mine ? 'Your seat · click to remove' : 'Click to choose'].filter(Boolean).join(' · ') })
      }
      renderer.domElement.style.cursor = pr.preview ? 'grab' : 'pointer'
    }
    const onUp = (e: PointerEvent) => {
      const d = down; down = null
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return
      const pr = props.current
      if (pr.preview) return
      const h = hit(e)
      if (!h) return
      if ('zone' in h && h.zone) { pr.onZone?.(h.zone); return }
      if ('seat' in h) {
        const s = L.seats[h.seat!]
        if ((pr.taken ?? []).includes(s.id)) return
        focus.current = s.id
        pr.onSeat?.(s.id, s.section)
      }
    }
    const onLeave = () => { hover = -1; paint(); setTip(null) }
    const cv = renderer.domElement
    cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointermove', onMove); cv.addEventListener('pointerup', onUp); cv.addEventListener('pointerleave', onLeave)
    let spinning = false
    const setSpinOff = () => { if (spinning) { spinning = false; controls.autoRotate = false; setSpin(false) } }

    api.current = {
      paint,
      overview: () => { flyTo(home.pos.clone(), home.target.clone()); setView('overview') },
      fromSeat: (id) => {
        const i = index.get(id)
        if (i == null) return
        const s = L.seats[i]
        const eye = new THREE.Vector3(s.x, s.elev + 1.15 + s.size, s.z)
        const look = new THREE.Vector3(st.x, 1.2, st.z)
        // Step a little behind the seat so the chair in front frames the view.
        const dir = new THREE.Vector3().subVectors(look, eye).setY(0).normalize()
        flyTo(eye.clone().addScaledVector(dir, -0.35), look)
        setView('seat')
      },
      zoom: (k) => {
        const v = new THREE.Vector3().subVectors(camera.position, controls.target).multiplyScalar(k)
        const len = Math.min(controls.maxDistance, Math.max(controls.minDistance, v.length()))
        flyTo(controls.target.clone().add(v.setLength(len)), controls.target.clone())
      },
      spin: (on) => { spinning = on; controls.autoRotate = on },
    }

    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      if (fly) {
        const t = Math.min(1, (performance.now() - fly.start) / 900), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
        camera.position.lerpVectors(fly.from, fly.to, e)
        controls.target.lerpVectors(fly.tFrom, fly.tTo, e)
        if (t >= 1) fly = null
      }
      controls.update()
      renderer.render(scene, camera)
    }
    tick()
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      cv.removeEventListener('pointerdown', onDown); cv.removeEventListener('pointermove', onMove); cv.removeEventListener('pointerup', onUp); cv.removeEventListener('pointerleave', onLeave)
      controls.dispose()
      cushion.dispose(); back.dispose(); riser.dispose()
      disposables.forEach((d) => d.dispose())
      renderer.dispose()
      cv.remove()
      api.current = null
    }
  }, [shape]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { api.current?.paint() }, [p.taken, p.selected])
  useEffect(() => { api.current?.spin(spin) }, [spin])

  if (failed) return <p className="rounded-xl border border-line bg-paper p-4 text-sm text-muted">The 3D view can't start in this browser. Use the 2D map.</p>
  const sel = p.selected ?? []
  const seatToView = focus.current && sel.includes(focus.current) ? focus.current : sel[sel.length - 1]
  const btn = 'flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold hover:bg-paper disabled:opacity-40'
  const wholeTitle = 'Whole venue'
  return (
    <div className="relative" data-venue-3d>
      <div ref={box} className="w-full overflow-hidden rounded-xl border border-line" style={{ height: p.height ?? (p.preview ? 380 : window.innerWidth < 640 ? 360 : 460) }} />
      <div className="absolute left-2 top-2 flex overflow-hidden rounded-lg border border-line bg-white/95 shadow-sm" data-venue-3d-tools>
        <button type="button" className={btn} onClick={() => api.current?.overview()} title={wholeTitle} aria-label={wholeTitle} data-venue-overview><Maximize2 className="size-3.5" /><span className="hidden sm:inline">Whole venue</span></button>
        {!p.preview && (
          <button type="button" className={btn + ' border-l border-line'} disabled={!seatToView} onClick={() => seatToView && api.current?.fromSeat(seatToView)} data-venue-from-seat
            title={seatToView ? 'See the stage from your seat' : 'Choose a seat first'}><Eye className="size-3.5" /><span className="hidden sm:inline">View from my seat</span><span className="sm:hidden">My view</span></button>
        )}
        <button type="button" className={btn + ' border-l border-line'} onClick={() => api.current?.zoom(0.75)} aria-label="Zoom in"><ZoomIn className="size-3.5" /></button>
        <button type="button" className={btn + ' border-l border-line'} onClick={() => api.current?.zoom(1.33)} aria-label="Zoom out"><ZoomOut className="size-3.5" /></button>
        <button type="button" className={btn + ' border-l border-line' + (spin ? ' bg-paper' : '')} onClick={() => setSpin((s) => !s)} aria-label="Turn slowly"><RotateCw className="size-3.5" /></button>
      </div>
      {view === 'seat' && <span className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-ink/80 px-2.5 py-1 text-xs font-semibold text-white"><Armchair className="size-3.5" /><span className="hidden sm:inline">Your view of the stage</span><span className="sr-only sm:hidden">Your view of the stage</span></span>}
      {tip && (
        <div className="pointer-events-none absolute z-10 max-w-[240px] -translate-x-1/2 -translate-y-full rounded-lg bg-ink px-2.5 py-1.5 text-xs text-white shadow-lg" style={{ left: tip.x, top: tip.y - 10 }}>
          <p className="font-semibold">{tip.text}</p>
          {tip.sub && <p className="opacity-80">{tip.sub}</p>}
        </div>
      )}
      <p className="mt-1.5 text-center text-xs text-muted">Drag to turn · scroll or pinch to zoom{p.preview ? '' : ' · click a seat to choose it'}</p>
    </div>
  )
}
