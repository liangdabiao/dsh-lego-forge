import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSteps, groupStepDock } from '../builder/src/stepper.js'
import { buildPlayHtml } from '../lib/exporter.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('stepper: layer 模式按高度自底向上拆步且不丢件', () => {
  const items = [
    { i: 0, id: '3001', hex: '#ff0000', tag: 'roof', minY: 4.8, footprint: 8 },
    { i: 1, id: '3024', hex: '#ffffff', tag: 'base', minY: 0.0, footprint: 1 },
    { i: 2, id: '3001', hex: '#ffffff', tag: 'base', minY: 0.0, footprint: 8 },
    { i: 3, id: '3003', hex: '#00ff00', tag: 'wall', minY: 1.2, footprint: 4 },
    { i: 4, id: '3003', hex: '#00ff00', tag: 'wall', minY: 2.4, footprint: 4 },
  ]
  const steps = buildSteps(items, { mode: 'layer', targetPerStep: 4 })
  assert.ok(steps.length >= 1)
  const flat = steps.flatMap((s) => s.itemIndices)
  assert.equal(flat.length, items.length)
  assert.equal(new Set(flat).size, items.length)
  // 第一个拼的必须是底层大件（i=2, minY=0, footprint=8）
  assert.equal(flat[0], 2)
  // 最后拼的必须是顶层（i=0, minY=4.8）
  assert.equal(flat[flat.length - 1], 0)
})

test('stepper: section 模式按分区最低高度排序', () => {
  const items = [
    { i: 0, id: '3001', hex: '#ff0000', tag: 'roof', minY: 4.0, footprint: 8 },
    { i: 1, id: '3001', hex: '#ffffff', tag: 'base', minY: 0.0, footprint: 8 },
    { i: 2, id: '3003', hex: '#00ff00', tag: 'wall', minY: 1.2, footprint: 4 },
  ]
  const steps = buildSteps(items, { mode: 'section', targetPerStep: 10 })
  assert.deepEqual(steps.map((s) => s.tag), ['base', 'wall', 'roof'])
})

test('stepper: groupStepDock 按 partId+hex 聚合并排除已拼零件', () => {
  const items = [
    { i: 0, id: '3001', hex: '#FF0000', alpha: 1, minY: 0, footprint: 8 },
    { i: 1, id: '3001', hex: '#ff0000', alpha: 1, minY: 0, footprint: 8 },
    { i: 2, id: '3024', hex: '#0000ff', alpha: 1, minY: 0.4, footprint: 1 },
  ]
  const placed = new Set([0])
  const dock = groupStepDock(items, [0, 1, 2], placed)
  assert.equal(dock.length, 2)
  assert.equal(dock[0].key, '3001|#ff0000')
  assert.deepEqual(dock[0].indices, [1])
  assert.equal(dock[1].key, '3024|#0000ff')
})

test('builder: 打包产物与模板存在且可从示例 set.html 生成离线 play.html', () => {
  const bundlePath = join(ROOT, 'builder/dist/builder.js')
  assert.ok(existsSync(bundlePath), 'builder/dist/builder.js 必须存在')
  const js = readFileSync(bundlePath, 'utf8')
  assert.ok(js.length > 100_000, 'builder.js 应内联 Three.js')

  const sampleSetHtml = join(ROOT, 'examples/cottage/out/set.html')
  assert.ok(existsSync(sampleSetHtml), 'examples/cottage/out/set.html 存在')
  const playHtml = buildPlayHtml(sampleSetHtml)
  assert.ok(playHtml && playHtml.includes('<!doctype html>'))
  assert.ok(!playHtml.includes('/*SET*/null'), 'SET 占位符应已替换')
  assert.ok(!playHtml.includes('/*BUILDER*/'), 'BUILDER 占位符应已替换')
  assert.ok(playHtml.includes('window.SET={'), '应内联真实 SET 数据')
})

test('builder: builder.html 与 template.html 结构完整', () => {
  const html = readFileSync(join(ROOT, 'builder/builder.html'), 'utf8')
  assert.ok(html.includes('/lego-forge/builder.js'))
  assert.ok(html.includes('/lego-forge/api/build-progress'))
  assert.ok(html.includes('id="dock-list"'))
  assert.ok(html.includes('id="btn-hint"'))
  assert.ok(html.includes('id="btn-mode"'))
  assert.ok(html.includes('id="btn-holo"'))
})
