// 积木工坊 · 3D 引导拼搭引擎（Standalone / Panel Embed / Offline play.html 通用）
// 消费与 viewer.js 完全同构的 window.SET = { meta, geo, inst }，零额外模型格式。
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { buildSteps, groupStepDock } from './stepper.js'
import { BrickSound } from './sound.js'
import { ThumbRenderer } from './thumb.js'

const SET = window.SET
if (!SET || !Array.isArray(SET.inst) || !SET.inst.length) {
  const err = document.getElementById('err')
  if (err) { err.hidden = false; err.textContent = '模型数据为空，请先构建模型' }
  throw new Error('window.SET is empty')
}

const API_CFG = window.BUILDER_API || null
const STORAGE_KEY = `dsh_lego_builder_v1_${(API_CFG?.setName || SET.meta?.title || 'set')}_${API_CFG?.version || 'latest'}`

// ---- 渲染器、场景、光照 -------------------------------------------------------------------
const canvas = document.getElementById('c')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
renderer.setPixelRatio(Math.min(2, devicePixelRatio))
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.NeutralToneMapping
renderer.toneMappingExposure = 1.0
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap

const scene = new THREE.Scene()
const pmrem = new THREE.PMREMGenerator(renderer)
const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
scene.environment = envTex

scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b2a6, 0.6))
const sun = new THREE.DirectionalLight(0xffffff, 1.55)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.bias = -0.0004
sun.shadow.normalBias = 0.02
scene.add(sun, sun.target)
const underLight = new THREE.DirectionalLight(0xdbe8ff, 0.35)
underLight.position.set(-10, -12, -8)
scene.add(underLight)

const perspCam = new THREE.PerspectiveCamera(32, 1, 0.1, 2000)
const orthoCam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 2000)
let activeCam = perspCam
let isOrtho = false

// ---- 量化几何解码（与 viewer.js 完全一致） ------------------------------------------------
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
function decode(g) {
  if (!g) return null
  const P = new Int16Array(bytes(g.pos).buffer)
  const N = new Int8Array(bytes(g.nrm).buffer)
  const ib = bytes(g.idx)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(P, (v) => v / g.q), 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(N, (v) => v / 127), 3))
  if (g.col) geo.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(bytes(g.col), (v) => v / 255), 3))
  geo.setIndex(new THREE.BufferAttribute(g.i32 ? new Uint32Array(ib.buffer) : new Uint16Array(ib.buffer), 1))
  return geo
}
function seam(geos) {
  const b = new THREE.Box3()
  for (const g of geos) if (g) { g.computeBoundingBox(); b.union(g.boundingBox) }
  if (b.isEmpty()) return
  const c = b.getCenter(new THREE.Vector3())
  const s = b.getSize(new THREE.Vector3())
  const k = [s.x, s.y, s.z].map((v) => (v > 0.1 ? (v - 0.018) / v : 1))
  for (const g of geos) if (g) {
    const P = g.attributes.position.array
    for (let i = 0; i < P.length; i += 3) {
      P[i] = c.x + (P[i] - c.x) * k[0]
      P[i + 1] = c.y + (P[i + 1] - c.y) * k[1]
      P[i + 2] = c.z + (P[i + 2] - c.z) * k[2]
    }
    g.computeBoundingBox()
  }
}

const GEO = {}
for (const [id, g] of Object.entries(SET.geo)) {
  GEO[id] = { main: decode(g.main), deco: decode(g.deco), glass: decode(g.glass), ds: g.ds }
  seam([GEO[id].main, GEO[id].deco, GEO[id].glass])
}

// ---- 共享状态材质 -------------------------------------------------------------------------
const matHighlight = new THREE.MeshStandardMaterial({
  color: 0xff5a7a, emissive: 0xff3b6b, emissiveIntensity: 0.45,
  roughness: 0.25, transparent: true, opacity: 0.56, depthWrite: false, side: THREE.DoubleSide,
})
const matDim = new THREE.MeshStandardMaterial({
  color: 0x9aa4b2, roughness: 0.6, transparent: true, opacity: 0.16, depthWrite: false,
})
const matSnap = new THREE.MeshStandardMaterial({
  color: 0x00e5ff, emissive: 0x00c8e0, emissiveIntensity: 0.72,
  roughness: 0.2, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide,
})
const matHologram = new THREE.MeshBasicMaterial({
  color: 0x4da6ff, transparent: true, opacity: 0.10, depthWrite: false,
})
const matGlassSolid = new THREE.MeshPhysicalMaterial({
  roughness: 0.05, metalness: 0, transparent: true, opacity: 0.52, vertexColors: true, envMapIntensity: 1.3, depthWrite: false,
})
const matDecoSolid = new THREE.MeshStandardMaterial({
  roughness: 0.35, metalness: 0, vertexColors: true, envMapIntensity: 0.75, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
})

const solidMatCache = new Map()
function getSolidMainMat(hex, alpha, ds) {
  const k = `${hex}|${alpha < 1 ? 't' : 'o'}|${ds ? 'd' : 's'}`
  let m = solidMatCache.get(k)
  if (m) return m
  m = alpha < 1
    ? new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.58, envMapIntensity: 1.3, depthWrite: false })
    : new THREE.MeshStandardMaterial({ color: hex, roughness: 0.32, metalness: 0, envMapIntensity: 0.75, side: ds ? THREE.DoubleSide : THREE.FrontSide })
  solidMatCache.set(k, m)
  return m
}

// ---- 构建零件对象并居中 -------------------------------------------------------------------
const modelRoot = new THREE.Group()
scene.add(modelRoot)

const items = SET.inst.map((r, i) => {
  const m = new THREE.Matrix4().set(r[6], r[7], r[8], 0, r[9], r[10], r[11], 0, r[12], r[13], r[14], 0, 0, 0, 0, 1)
  const pos = new THREE.Vector3(r[3], r[4], r[5])
  const quat = new THREE.Quaternion().setFromRotationMatrix(m)
  return { i, id: r[0], hex: r[1], alpha: r[2], tag: r[15] || '', homePos: pos, homeQuat: quat, key: `${r[0]}|${r[1].toLowerCase()}` }
})

const modelBox = new THREE.Box3()
{
  const tmp = new THREE.Box3()
  const M = new THREE.Matrix4()
  for (const it of items) {
    const g = GEO[it.id]?.main ?? GEO[it.id]?.deco ?? GEO[it.id]?.glass
    if (!g) continue
    g.computeBoundingBox()
    M.compose(it.homePos, it.homeQuat, new THREE.Vector3(1, 1, 1))
    tmp.copy(g.boundingBox).applyMatrix4(M)
    modelBox.union(tmp)
  }
}
const center = modelBox.getCenter(new THREE.Vector3())
const size = modelBox.getSize(new THREE.Vector3())
const radius = Math.max(2, size.length() / 2)
const offset = new THREE.Vector3(center.x, modelBox.min.y, center.z)

const tmpBox = new THREE.Box3()
const tmpM = new THREE.Matrix4()
for (const it of items) {
  it.homePos.sub(offset)
  const gDef = GEO[it.id]
  const grp = new THREE.Group()
  grp.position.copy(it.homePos)
  grp.quaternion.copy(it.homeQuat)
  grp.userData.idx = it.i

  const subMeshes = []
  if (gDef?.main) {
    const mesh = new THREE.Mesh(gDef.main, getSolidMainMat(it.hex, it.alpha, gDef.ds))
    mesh.castShadow = it.alpha >= 1
    mesh.receiveShadow = true
    mesh.userData = { idx: it.i, role: 'main', solidMat: mesh.material }
    grp.add(mesh)
    subMeshes.push(mesh)
  }
  if (gDef?.glass) {
    const mesh = new THREE.Mesh(gDef.glass, matGlassSolid)
    mesh.renderOrder = 2
    mesh.userData = { idx: it.i, role: 'glass', solidMat: matGlassSolid }
    grp.add(mesh)
    subMeshes.push(mesh)
  }
  if (gDef?.deco) {
    const mesh = new THREE.Mesh(gDef.deco, matDecoSolid)
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.userData = { idx: it.i, role: 'deco', solidMat: matDecoSolid }
    grp.add(mesh)
    subMeshes.push(mesh)
  }

  // 计算精确世界包围盒（用于拆步排序、磁吸中心）
  const gRef = gDef?.main ?? gDef?.deco ?? gDef?.glass
  if (gRef) {
    tmpM.compose(it.homePos, it.homeQuat, new THREE.Vector3(1, 1, 1))
    tmpBox.copy(gRef.boundingBox).applyMatrix4(tmpM)
    it.minY = tmpBox.min.y
    it.worldCenter = tmpBox.getCenter(new THREE.Vector3())
    const s = tmpBox.getSize(new THREE.Vector3())
    it.footprint = s.x * s.z
  } else {
    it.minY = it.homePos.y
    it.worldCenter = it.homePos.clone()
    it.footprint = 1
  }

  it.group = grp
  it.subMeshes = subMeshes
  it.state = 'hidden'
  modelRoot.add(grp)
}

// 地面阴影接收 + 细网格辅助线
const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.16 }))
ground.rotation.x = -Math.PI / 2
ground.scale.setScalar(radius * 8)
ground.receiveShadow = true
scene.add(ground)

const gridSize = Math.max(12, Math.ceil(Math.max(size.x, size.z) * 1.6 / 2) * 2)
const gridHelper = new THREE.GridHelper(gridSize, gridSize, 0xcbd2da, 0xe2e6eb)
gridHelper.position.y = -0.01
scene.add(gridHelper)

sun.position.set(radius * 1.2, radius * 2.2, radius * 1.6)
sun.target.position.set(0, size.y * 0.35, 0)
const sc = sun.shadow.camera
sc.left = sc.bottom = -radius * 1.8
sc.right = sc.top = radius * 1.8
sc.near = 0.1
sc.far = radius * 8
sc.updateProjectionMatrix()

// ---- 相机与 OrbitControls -----------------------------------------------------------------
const target = new THREE.Vector3(0, size.y * 0.38, 0)
let controls = null
function attachControls(cam) {
  if (controls) controls.dispose()
  controls = new OrbitControls(cam, canvas)
  controls.target.copy(target)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.minDistance = radius * 0.45
  controls.maxDistance = radius * 6
  controls.maxPolarAngle = Math.PI * 0.495
  controls.update()
}

function fitDist(fov, aspect) {
  const vf = THREE.MathUtils.degToRad(fov) / 2
  const hf = Math.atan(Math.tan(vf) * aspect)
  return (radius * 1.05) / Math.sin(Math.min(vf, hf))
}

function setCameraView(az, el, k = 1) {
  const aspect = Math.max(0.4, innerWidth / Math.max(1, innerHeight))
  const d = fitDist(perspCam.fov, aspect) * k
  const pos = new THREE.Vector3(
    target.x + Math.sin(az) * Math.cos(el) * d,
    target.y + Math.sin(el) * d,
    target.z + Math.cos(az) * Math.cos(el) * d,
  )
  perspCam.position.copy(pos)
  perspCam.lookAt(target)
  orthoCam.position.copy(pos)
  orthoCam.lookAt(target)
  updateOrthoFrustum()
  if (controls) { controls.target.copy(target); controls.update() }
}

function updateOrthoFrustum() {
  const aspect = Math.max(0.4, innerWidth / Math.max(1, innerHeight))
  const halfH = radius * 1.25
  orthoCam.left = -halfH * aspect
  orthoCam.right = halfH * aspect
  orthoCam.top = halfH
  orthoCam.bottom = -halfH
  orthoCam.updateProjectionMatrix()
}

function resize() {
  const w = innerWidth, h = Math.max(1, innerHeight)
  renderer.setSize(w, h, false)
  perspCam.aspect = w / h
  perspCam.updateProjectionMatrix()
  updateOrthoFrustum()
}
addEventListener('resize', resize)
resize()
attachControls(perspCam)
setCameraView(0.62, 0.44, 1.05)

// ---- 拼搭状态机 ---------------------------------------------------------------------------
const sound = new BrickSound()
const thumbs = new ThumbRenderer(renderer, envTex)

let stepMode = 'layer' // 'layer' | 'section'
let steps = buildSteps(items, { mode: stepMode })
let placedSet = new Set()
let currentStep = 0
let selectedKey = null
let showHologram = true
let hoveredIdx = -1
let snapIdx = -1
let completed = false
let startedAt = Date.now()
const dropAnims = [] // { it, t, dur, fromY, toY }

function setItemVisual(it, state) {
  if (it.state === state) return
  it.state = state
  if (state === 'hidden') {
    it.group.visible = false
    return
  }
  it.group.visible = true
  for (const m of it.subMeshes) {
    if (state === 'solid') {
      m.material = m.userData.solidMat
      m.castShadow = m.userData.role !== 'glass' && it.alpha >= 1
      m.renderOrder = m.userData.role === 'glass' ? 2 : 0
    } else if (state === 'highlight') {
      m.material = matHighlight
      m.castShadow = false
      m.renderOrder = 3
    } else if (state === 'snap') {
      m.material = matSnap
      m.castShadow = false
      m.renderOrder = 4
    } else if (state === 'dim') {
      m.material = matDim
      m.castShadow = false
      m.renderOrder = 1
    } else if (state === 'hologram') {
      m.material = matHologram
      m.castShadow = false
      m.renderOrder = 0
    }
  }
}

function syncVisuals() {
  const curStepObj = steps[currentStep]
  const curSet = new Set(curStepObj ? curStepObj.itemIndices : [])
  for (const it of items) {
    if (placedSet.has(it.i)) {
      setItemVisual(it, 'solid')
    } else if (curSet.has(it.i)) {
      if (it.i === snapIdx || it.i === hoveredIdx) setItemVisual(it, 'snap')
      else if (!selectedKey || it.key === selectedKey) setItemVisual(it, 'highlight')
      else setItemVisual(it, 'dim')
    } else {
      setItemVisual(it, showHologram ? 'hologram' : 'hidden')
    }
  }
}

function advanceToFirstIncompleteStep() {
  for (let s = 0; s < steps.length; s++) {
    if (steps[s].itemIndices.some((idx) => !placedSet.has(idx))) {
      currentStep = s
      completed = false
      return
    }
  }
  currentStep = Math.max(0, steps.length - 1)
  completed = placedSet.size >= items.length
}

function ensureSelectedKey() {
  const cur = steps[currentStep]
  if (!cur) { selectedKey = null; return }
  const dock = groupStepDock(items, cur.itemIndices, placedSet)
  if (!dock.length) { selectedKey = null; return }
  if (!selectedKey || !dock.some((g) => g.key === selectedKey)) {
    selectedKey = dock[0].key
  }
}

function placeItem(idx, { silent = false } = {}) {
  if (idx < 0 || idx >= items.length || placedSet.has(idx)) return false
  const it = items[idx]
  placedSet.add(idx)
  hoveredIdx = -1
  snapIdx = -1

  // 下落落位动画
  const dropH = Math.max(1.2, Math.min(3.5, radius * 0.18))
  it.group.position.set(it.homePos.x, it.homePos.y + dropH, it.homePos.z)
  dropAnims.push({ it, t: 0, dur: 0.18, fromY: it.homePos.y + dropH, toY: it.homePos.y })

  if (!silent) sound.playSnap()

  // 检查当前步是否全部完成
  const cur = steps[currentStep]
  const stepDone = cur && cur.itemIndices.every((i) => placedSet.has(i))
  if (stepDone) {
    if (placedSet.size >= items.length) {
      completed = true
      if (!silent) sound.playComplete()
      showCompleteModal()
    } else {
      if (!silent) sound.playStepDone()
      showToast(`✓ ${cur.title} 完成！`)
      setTimeout(() => {
        advanceToFirstIncompleteStep()
        ensureSelectedKey()
        syncVisuals()
        renderUI()
      }, 240)
    }
  }

  ensureSelectedKey()
  syncVisuals()
  renderUI()
  saveProgress()
  return true
}

// ---- 进度持久化（在线 API + localStorage 兜底） --------------------------------------------
let saveTimer = null
function saveProgress() {
  const payload = { stepMode, placed: [...placedSet], updatedAt: Date.now() }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(payload)) } catch {}
  if (API_CFG?.progressUrl) {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      fetch(API_CFG.progressUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {})
    }, 350)
  }
}

async function loadProgress() {
  let saved = null
  if (API_CFG?.progressUrl) {
    try {
      const r = await fetch(API_CFG.progressUrl)
      if (r.ok) saved = await r.json()
    } catch {}
  }
  if (!saved || !Array.isArray(saved.placed)) {
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') } catch {}
  }
  if (saved && Array.isArray(saved.placed)) {
    if (saved.stepMode === 'section' || saved.stepMode === 'layer') {
      stepMode = saved.stepMode
      steps = buildSteps(items, { mode: stepMode })
    }
    placedSet = new Set(saved.placed.filter((i) => Number.isInteger(i) && i >= 0 && i < items.length))
  }
  advanceToFirstIncompleteStep()
  ensureSelectedKey()
  syncVisuals()
  renderUI()
}

// ---- 射线拾取 + 屏幕空间磁吸 ---------------------------------------------------------------
const raycaster = new THREE.Raycaster()
const pointerNdc = new THREE.Vector2()
const projVec = new THREE.Vector3()

function findTargetGhost(clientX, clientY, keyFilter, snapPx = 56) {
  const cur = steps[currentStep]
  if (!cur) return -1
  const candidates = cur.itemIndices.filter((idx) => {
    if (placedSet.has(idx)) return false
    if (keyFilter && items[idx].key !== keyFilter) return false
    return true
  })
  if (!candidates.length) return -1

  const rect = canvas.getBoundingClientRect()
  pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1
  pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1
  raycaster.setFromCamera(pointerNdc, activeCam)

  // 1. 精确射线命中候选幽灵
  const meshes = []
  for (const idx of candidates) meshes.push(...items[idx].subMeshes)
  const hits = raycaster.intersectObjects(meshes, false)
  if (hits.length) return hits[0].object.userData.idx

  // 2. 屏幕空间磁吸容差
  if (snapPx > 0) {
    let bestIdx = -1
    let bestDist = snapPx
    for (const idx of candidates) {
      projVec.copy(items[idx].worldCenter).project(activeCam)
      if (projVec.z > 1) continue
      const sx = rect.left + (projVec.x * 0.5 + 0.5) * rect.width
      const sy = rect.top + (-projVec.y * 0.5 + 0.5) * rect.height
      const d = Math.hypot(sx - clientX, sy - clientY)
      if (d < bestDist) { bestDist = d; bestIdx = idx }
    }
    return bestIdx
  }
  return -1
}

// ---- 交互事件（悬停 + 点击/E 速拼 + 底部托盘拖拽磁吸） --------------------------------------
const $ = (id) => document.getElementById(id)
const aimTip = $('aim-tip')
const dragGhost = $('drag-ghost')

let pointerDownPos = null
canvas.addEventListener('pointerdown', (e) => {
  if (e.button === 0) pointerDownPos = { x: e.clientX, y: e.clientY }
})
canvas.addEventListener('pointermove', (e) => {
  if (draggingKey || completed) return
  const idx = findTargetGhost(e.clientX, e.clientY, selectedKey, 28)
  if (idx !== hoveredIdx) {
    hoveredIdx = idx
    syncVisuals()
  }
  if (idx >= 0 && aimTip) {
    aimTip.hidden = false
    aimTip.style.left = `${e.clientX + 14}px`
    aimTip.style.top = `${e.clientY - 12}px`
  } else if (aimTip) {
    aimTip.hidden = true
  }
})
canvas.addEventListener('pointerup', (e) => {
  if (e.button !== 0 || !pointerDownPos || draggingKey || completed) return
  const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y)
  pointerDownPos = null
  if (moved > 6) return // 是在旋转视角，不是点击拼搭
  const idx = findTargetGhost(e.clientX, e.clientY, selectedKey, 36)
  if (idx >= 0) placeItem(idx)
})

// 托盘卡片拖拽
let draggingKey = null
let dragStart = null
let dragActive = false

function attachCardEvents(card, group) {
  card.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    dragStart = { x: e.clientX, y: e.clientY, key: group.key, thumb: card.dataset.thumb || '' }
    dragActive = false
    selectedKey = group.key
    syncVisuals()
    renderDockSelection()
  })
}

window.addEventListener('pointermove', (e) => {
  if (!dragStart) return
  const dx = e.clientX - dragStart.x
  const dy = e.clientY - dragStart.y
  if (!dragActive) {
    // 向上或明显拖动时进入 3D 拖拽吸附态
    if (Math.hypot(dx, dy) > 10 && dy < 16) {
      dragActive = true
      draggingKey = dragStart.key
      if (controls) controls.enabled = false
      if (dragGhost) {
        dragGhost.hidden = false
        dragGhost.innerHTML = dragStart.thumb ? `<img src="${dragStart.thumb}" alt="">` : ''
      }
    } else return
  }
  if (dragGhost) {
    dragGhost.style.left = `${e.clientX}px`
    dragGhost.style.top = `${e.clientY}px`
  }
  const idx = findTargetGhost(e.clientX, e.clientY, draggingKey, 64)
  if (idx !== snapIdx) {
    snapIdx = idx
    syncVisuals()
  }
})

window.addEventListener('pointerup', (e) => {
  if (!dragStart) return
  const wasActive = dragActive
  const key = draggingKey
  const targetIdx = snapIdx
  dragStart = null
  dragActive = false
  draggingKey = null
  snapIdx = -1
  if (controls) controls.enabled = true
  if (dragGhost) dragGhost.hidden = true
  if (wasActive && key) {
    const finalIdx = targetIdx >= 0 ? targetIdx : findTargetGhost(e.clientX, e.clientY, key, 64)
    if (finalIdx >= 0) placeItem(finalIdx)
    else syncVisuals()
  }
})

// 键盘快捷键
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return
  const k = e.key.toLowerCase()
  if (k === 'e' && !completed) {
    if (hoveredIdx >= 0) placeItem(hoveredIdx)
    else {
      // 没悬停时自动拼一颗当前选中零件
      const cur = steps[currentStep]
      const next = cur?.itemIndices.find((i) => !placedSet.has(i) && (!selectedKey || items[i].key === selectedKey))
      if (next !== undefined) placeItem(next)
    }
  } else if (k === '1') setCameraView(e.ctrlKey ? Math.PI : 0, 0.12)
  else if (k === '3') setCameraView(e.ctrlKey ? -Math.PI / 2 : Math.PI / 2, 0.12)
  else if (k === '7') setCameraView(0.0001, e.ctrlKey ? -1.48 : 1.48)
  else if (k === '5') toggleOrtho()
  else if (k === 'f' || k === '.') setCameraView(0.62, 0.44, 1.05)
})

function toggleOrtho() {
  isOrtho = !isOrtho
  const prev = activeCam
  activeCam = isOrtho ? orthoCam : perspCam
  activeCam.position.copy(prev.position)
  activeCam.lookAt(target)
  updateOrthoFrustum()
  attachControls(activeCam)
  const btn = $('cam-ortho')
  if (btn) btn.textContent = isOrtho ? '正交' : '透视'
}

// ---- UI 渲染与按钮绑定 --------------------------------------------------------------------
let toastTimer = null
function showToast(msg) {
  const el = $('toast')
  if (!el) return
  el.textContent = msg
  el.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { el.hidden = true }, 1800)
}

function showCompleteModal() {
  const m = $('complete-modal')
  if (!m) return
  const sec = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
  const mm = Math.floor(sec / 60), ss = sec % 60
  $('complete-stats').textContent = `共拼搭 ${items.length} 颗积木 · 用时 ${mm > 0 ? `${mm} 分 ` : ''}${ss} 秒`
  m.hidden = false
}

function renderDockSelection() {
  document.querySelectorAll('.part-card').forEach((el) => {
    el.classList.toggle('active', el.dataset.key === selectedKey)
  })
}

function renderUI() {
  const total = items.length
  const done = placedSet.size
  const pct = total ? Math.round((done / total) * 100) : 0
  const cur = steps[currentStep]

  $('set-title').textContent = SET.meta?.title || 'LEGO 模型'
  $('progress-text').textContent = `${done} / ${total} 颗 (${pct}%)`
  $('progress-fill').style.width = `${pct}%`
  $('step-badge').textContent = cur
    ? `步骤 ${currentStep + 1} / ${steps.length} · ${cur.title}`
    : `全部完成`

  $('btn-mode').textContent = stepMode === 'layer' ? '按层拆步' : '按分区拆步'
  $('btn-holo').classList.toggle('on', showHologram)
  $('btn-mute').textContent = sound.muted ? '🔇 静音' : '🔊 音效'

  // 渲染底部零件托盘
  const dockEl = $('dock-list')
  dockEl.innerHTML = ''
  if (!cur || completed) {
    dockEl.innerHTML = '<div class="dock-empty">🎉 全部零件已拼搭完成！</div>'
    return
  }
  const groups = groupStepDock(items, cur.itemIndices, placedSet)
  for (const g of groups) {
    const thumb = thumbs.renderPart(g.key, GEO[g.id], g.hex, g.alpha)
    const card = document.createElement('div')
    card.className = 'part-card' + (g.key === selectedKey ? ' active' : '')
    card.dataset.key = g.key
    card.dataset.thumb = thumb
    card.title = `零件 ${g.id} · 拖到 3D 场景吸附，或点选后按 E / 点击目标位`
    card.innerHTML = `
      <span class="part-badge">×${g.indices.length}</span>
      <span class="part-swatch" style="background:${g.hex}"></span>
      ${thumb ? `<img src="${thumb}" alt="${g.id}" draggable="false">` : `<div class="part-fallback">${g.id}</div>`}
      <div class="part-id">${g.id}</div>
    `
    attachCardEvents(card, g)
    dockEl.appendChild(card)
  }
}

$('btn-hint').onclick = () => {
  if (completed) return
  const cur = steps[currentStep]
  const next = cur?.itemIndices.find((i) => !placedSet.has(i) && (!selectedKey || items[i].key === selectedKey))
    ?? cur?.itemIndices.find((i) => !placedSet.has(i))
  if (next !== undefined) placeItem(next)
}

$('btn-step-done').onclick = () => {
  if (completed) return
  const cur = steps[currentStep]
  if (!cur) return
  const rest = cur.itemIndices.filter((i) => !placedSet.has(i))
  rest.forEach((idx, k) => {
    setTimeout(() => placeItem(idx, { silent: k > 0 && k < rest.length - 1 }), Math.min(k * 35, 350))
  })
}

$('btn-holo').onclick = () => {
  showHologram = !showHologram
  syncVisuals()
  renderUI()
}

$('btn-mode').onclick = () => {
  stepMode = stepMode === 'layer' ? 'section' : 'layer'
  steps = buildSteps(items, { mode: stepMode })
  advanceToFirstIncompleteStep()
  ensureSelectedKey()
  syncVisuals()
  renderUI()
  saveProgress()
  showToast(stepMode === 'layer' ? '已切换：自底向上按层拆步' : '已切换：按结构分区拆步')
}

$('btn-mute').onclick = () => {
  sound.muted = !sound.muted
  renderUI()
}

$('btn-reset').onclick = () => {
  if (placedSet.size > 0 && !confirm('确定清空当前拼搭进度，从头开始拼吗？')) return
  placedSet.clear()
  completed = false
  startedAt = Date.now()
  $('complete-modal').hidden = true
  advanceToFirstIncompleteStep()
  ensureSelectedKey()
  syncVisuals()
  renderUI()
  saveProgress()
}

$('btn-complete-close').onclick = () => { $('complete-modal').hidden = true }
$('btn-complete-replay').onclick = () => { $('btn-reset').click() }

$('cam-front').onclick = () => setCameraView(0, 0.12)
$('cam-right').onclick = () => setCameraView(Math.PI / 2, 0.12)
$('cam-top').onclick = () => setCameraView(0.0001, 1.48)
$('cam-ortho').onclick = () => toggleOrtho()
$('cam-focus').onclick = () => setCameraView(0.62, 0.44, 1.05)

// ---- 动画主循环 ---------------------------------------------------------------------------
const clock = new THREE.Clock()
function animate() {
  requestAnimationFrame(animate)
  const dt = Math.min(0.05, clock.getDelta())
  const t = clock.elapsedTime

  // 当前步高亮幽灵脉动呼吸
  matHighlight.opacity = 0.44 + 0.16 * Math.sin(t * 4.8)

  // 落位下落动画
  for (let i = dropAnims.length - 1; i >= 0; i--) {
    const a = dropAnims[i]
    a.t += dt
    const p = Math.min(1, a.t / a.dur)
    const ease = 1 - Math.pow(1 - p, 3)
    a.it.group.position.y = a.fromY + (a.toY - a.fromY) * ease
    if (p >= 1) {
      a.it.group.position.copy(a.it.homePos)
      dropAnims.splice(i, 1)
    }
  }

  if (controls) controls.update()
  renderer.render(scene, activeCam)
}

loadProgress()
animate()
