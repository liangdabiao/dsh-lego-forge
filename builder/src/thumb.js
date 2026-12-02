// 离屏 3D 零件缩略图渲染器：直接用 dsh-lego-forge 的真实 LDraw 量化网格生成 96×72 PNG 缩略图。
import * as THREE from 'three'

const W = 192
const H = 144

// 线性到 sRGB 快速查找表
const SRGB_LUT = new Uint8Array(256)
for (let i = 0; i < 256; i++) {
  const c = i / 255
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  SRGB_LUT[i] = Math.max(0, Math.min(255, Math.round(s * 255)))
}

export class ThumbRenderer {
  constructor(renderer, envTexture) {
    this.renderer = renderer
    this.cache = new Map()
    this.rt = new THREE.WebGLRenderTarget(W, H, { samples: 2 })
    this.scene = new THREE.Scene()
    if (envTexture) this.scene.environment = envTexture
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b2a6, 0.85))
    const key = new THREE.DirectionalLight(0xffffff, 1.5)
    key.position.set(4, 7, 5)
    this.scene.add(key)
    const rim = new THREE.DirectionalLight(0xffffff, 0.5)
    rim.position.set(-5, 3, -4)
    this.scene.add(rim)
    this.camera = new THREE.PerspectiveCamera(28, W / H, 0.05, 200)
    this.pixels = new Uint8Array(W * H * 4)
    this.canvasHi = document.createElement('canvas')
    this.canvasHi.width = W
    this.canvasHi.height = H
    this.ctxHi = this.canvasHi.getContext('2d')
    this.canvasOut = document.createElement('canvas')
    this.canvasOut.width = 96
    this.canvasOut.height = 72
    this.ctxOut = this.canvasOut.getContext('2d')
  }

  renderPart(key, geoDef, hex, alpha) {
    if (this.cache.has(key)) return this.cache.get(key)
    if (!geoDef) return ''

    const group = new THREE.Group()
    const isTrans = alpha < 1
    if (geoDef.main) {
      const mat = isTrans
        ? new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.08, transparent: true, opacity: 0.62, depthWrite: false })
        : new THREE.MeshStandardMaterial({ color: hex, roughness: 0.32, metalness: 0.02, side: geoDef.ds ? THREE.DoubleSide : THREE.FrontSide })
      group.add(new THREE.Mesh(geoDef.main, mat))
    }
    if (geoDef.glass) {
      const mat = new THREE.MeshPhysicalMaterial({ roughness: 0.08, transparent: true, opacity: 0.52, vertexColors: true, depthWrite: false })
      group.add(new THREE.Mesh(geoDef.glass, mat))
    }
    if (geoDef.deco) {
      const mat = new THREE.MeshStandardMaterial({ roughness: 0.35, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1 })
      group.add(new THREE.Mesh(geoDef.deco, mat))
    }

    const box = new THREE.Box3().setFromObject(group)
    if (box.isEmpty()) return ''
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const radius = Math.max(0.4, size.length() / 2)
    group.position.sub(center)
    this.scene.add(group)

    const dist = radius * 3.1
    this.camera.position.set(dist * 0.72, dist * 0.62, dist * 0.85)
    this.camera.lookAt(0, 0, 0)

    const prevTarget = this.renderer.getRenderTarget()
    const prevClearAlpha = this.renderer.getClearAlpha()
    this.renderer.setRenderTarget(this.rt)
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.clear()
    this.renderer.render(this.scene, this.camera)
    this.renderer.readRenderTargetPixels(this.rt, 0, 0, W, H, this.pixels)
    this.renderer.setRenderTarget(prevTarget)
    this.renderer.setClearAlpha(prevClearAlpha)

    this.scene.remove(group)
    group.traverse((o) => { if (o.isMesh && o.material) o.material.dispose() })

    const img = this.ctxHi.createImageData(W, H)
    const dst = img.data
    for (let y = 0; y < H; y++) {
      const srcRow = (H - 1 - y) * W * 4
      const dstRow = y * W * 4
      for (let x = 0; x < W * 4; x += 4) {
        dst[dstRow + x] = SRGB_LUT[this.pixels[srcRow + x]]
        dst[dstRow + x + 1] = SRGB_LUT[this.pixels[srcRow + x + 1]]
        dst[dstRow + x + 2] = SRGB_LUT[this.pixels[srcRow + x + 2]]
        dst[dstRow + x + 3] = this.pixels[srcRow + x + 3]
      }
    }
    this.ctxHi.putImageData(img, 0, 0)
    this.ctxOut.clearRect(0, 0, 96, 72)
    this.ctxOut.drawImage(this.canvasHi, 0, 0, 96, 72)

    const url = this.canvasOut.toDataURL('image/png')
    this.cache.set(key, url)
    return url
  }
}
