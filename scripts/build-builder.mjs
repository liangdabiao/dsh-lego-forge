// builder 打包：builder/src/builder.js → builder/dist/builder.js（IIFE 单文件，three 内联）。
// 在线：view 同款，builder.html 通过 /lego-forge/builder.js 加载这份；
// 离线：exporter.js 构建产物时把这个文件内嵌进 play.html（同 set.html 的套路）。
// 改动 builder 源码后必须重跑本脚本；产物 play.html 的集合要在 play 内嵌时重建（export 时现场内嵌，无需重建集合）。
import { build } from 'esbuild'
import { readFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

mkdirSync(join(root, 'builder/dist'), { recursive: true })
await build({
  entryPoints: [join(root, 'builder/src/builder.js')],
  outfile: join(root, 'builder/dist/builder.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome120',
  minify: !process.argv.includes('--dev'),
  sourcemap: false,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
})

const kb = (Buffer.byteLength(readFileSync(join(root, 'builder/dist/builder.js'))) / 1024).toFixed(1)
console.log(`[build-builder] builder/dist/builder.js ${kb} KB`)
