// 自动拆步器：将 SET.inst 拆分为自底向上、每步适中数量的可拼搭步骤。
// 纯函数模块，无 Three.js 依赖，便于 Node 单元测试与浏览器复用。

/**
 * 计算每个实例的排序键与分组，输出步骤数组：
 * steps = [{ index, title, tag, itemIndices: number[] }]
 *
 * @param {Array<{ i: number, id: string, hex: string, tag: string, minY: number, footprint: number }>} items
 * @param {{ mode?: 'layer' | 'section', targetPerStep?: number }} [opts]
 */
export function buildSteps(items, opts = {}) {
  const mode = opts.mode === 'section' ? 'section' : 'layer'
  const targetPerStep = Math.max(4, Math.min(40, Number(opts.targetPerStep) || 14))
  if (!Array.isArray(items) || !items.length) return []

  if (mode === 'section') {
    // 按 tag 分区：先按每个分区的最低 minY 排序（底座先拼，屋顶后拼），分区内再按层拆步
    const byTag = new Map()
    for (const it of items) {
      const tag = it.tag || '主体'
      if (!byTag.has(tag)) byTag.set(tag, [])
      byTag.get(tag).push(it)
    }
    const orderedTags = [...byTag.entries()]
      .map(([tag, list]) => ({ tag, list, minY: Math.min(...list.map((x) => x.minY)) }))
      .sort((a, b) => a.minY - b.minY || b.list.length - a.list.length)

    const steps = []
    for (const { tag, list } of orderedTags) {
      const sub = chunkByLayer(list, targetPerStep)
      sub.forEach((chunk, k) => {
        steps.push({
          index: steps.length,
          title: sub.length > 1 ? `${tag} (${k + 1}/${sub.length})` : tag,
          tag,
          itemIndices: chunk.map((x) => x.i),
        })
      })
    }
    return steps
  }

  // 默认模式：全局自底向上按高度层分步
  const chunks = chunkByLayer(items, targetPerStep)
  return chunks.map((chunk, idx) => ({
    index: idx,
    title: `第 ${idx + 1} 步`,
    tag: dominantTag(chunk),
    itemIndices: chunk.map((x) => x.i),
  }))
}

/**
 * 将一组零件按 minY（量化到 0.4 stud = 1 plate）升序分桶，
 * 相邻很小的层合并到 targetPerStep 左右，超大单层按空间/尺寸平滑切分。
 */
function chunkByLayer(list, targetPerStep) {
  const sorted = [...list].sort((a, b) => {
    const ya = Math.round(a.minY / 0.4)
    const yb = Math.round(b.minY / 0.4)
    if (ya !== yb) return ya - yb
    // 同层：大件先拼，方便定位
    if (Math.abs(b.footprint - a.footprint) > 0.05) return b.footprint - a.footprint
    return a.i - b.i
  })

  // 先按 plate 层聚桶
  const layers = []
  let curY = null
  let curBucket = null
  for (const it of sorted) {
    const py = Math.round(it.minY / 0.4)
    if (py !== curY) {
      curY = py
      curBucket = []
      layers.push(curBucket)
    }
    curBucket.push(it)
  }

  const chunks = []
  let acc = []
  for (const layer of layers) {
    // 如果当前累积 + 本层不超限，直接合并
    if (acc.length > 0 && acc.length + layer.length <= targetPerStep) {
      acc.push(...layer)
      continue
    }
    // 先把已有累积落袋
    if (acc.length > 0) {
      chunks.push(acc)
      acc = []
    }
    // 本层本身很大时，均匀切分
    if (layer.length > targetPerStep * 1.4) {
      const parts = Math.ceil(layer.length / targetPerStep)
      const size = Math.ceil(layer.length / parts)
      for (let i = 0; i < layer.length; i += size) {
        chunks.push(layer.slice(i, i + size))
      }
    } else {
      acc = [...layer]
    }
  }
  if (acc.length > 0) chunks.push(acc)
  return chunks
}

function dominantTag(chunk) {
  const counts = new Map()
  for (const it of chunk) {
    const t = it.tag || ''
    if (!t) continue
    counts.set(t, (counts.get(t) || 0) + 1)
  }
  let best = ''
  let bestN = 0
  for (const [t, n] of counts) {
    if (n > bestN) { best = t; bestN = n }
  }
  return best
}

/**
 * 将当前步未拼零件按 `partId|hex` 聚合成底部托盘卡片列表，
 * 按最低 minY 升序、大件优先排序。
 */
export function groupStepDock(items, stepIndices, placedSet) {
  const map = new Map()
  for (const idx of stepIndices) {
    if (placedSet.has(idx)) continue
    const it = items[idx]
    if (!it) continue
    const key = `${it.id}|${it.hex.toLowerCase()}`
    let g = map.get(key)
    if (!g) {
      g = { key, id: it.id, hex: it.hex, alpha: it.alpha, indices: [], minY: it.minY, footprint: it.footprint }
      map.set(key, g)
    }
    g.indices.push(idx)
    if (it.minY < g.minY) g.minY = it.minY
    if (it.footprint > g.footprint) g.footprint = it.footprint
  }
  return [...map.values()].sort((a, b) => a.minY - b.minY || b.footprint - a.footprint || b.indices.length - a.indices.length)
}
