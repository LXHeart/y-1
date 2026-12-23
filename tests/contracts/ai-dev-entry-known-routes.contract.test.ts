import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * dev 入口契约：vite.config.ts 的 ai-dev-entry 用 known 白名单决定哪些路径
 * 回退到 ai.html；新增 AI 路由忘记登记时，直接访问深链在 dev 会 404。
 */
const ROOT = resolve(import.meta.dirname, '../..')
const viteSource = readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8')
const routerSource = readFileSync(resolve(ROOT, 'src/ai/router.ts'), 'utf8')

function knownPaths(): string[] {
  const match = /const known = \[([^\]]*)\]/.exec(viteSource)
  if (!match) throw new Error('vite.config.ts 未找到 ai-dev-entry 的 known 路径列表')
  return [...match[1].matchAll(/'([^']*)'/g)].map((m) => m[1])
}

function routerTopLevelPaths(): string[] {
  const paths = [...routerSource.matchAll(/\bpath:\s*'([^']*)'/g)].map((m) => m[1])
  const normalized = new Set<string>()
  for (const raw of paths) {
    if (!raw) { normalized.add('/'); continue }
    if (raw.startsWith('/')) { normalized.add(raw); continue }
    const first = raw.split('/')[0]
    if (first.startsWith(':')) continue
    normalized.add(`/${first}`)
  }
  return [...normalized].sort()
}

describe('AI 应用 dev 入口 known 路径契约', () => {
  it('vite known 列表覆盖 src/ai/router.ts 的全部一级路由', () => {
    const known = new Set(knownPaths())
    for (const route of routerTopLevelPaths()) {
      expect(known.has(route), `vite.config.ts known 缺少 AI 路由 ${route}`).toBe(true)
    }
  })

  it('known 列表无重复并保留关键入口', () => {
    const known = knownPaths()
    expect(new Set(known).size).toBe(known.length)
    for (const entry of ['/', '/xhs-studio', '/zhihu-studio', '/video-clone', '/hypit', '/digital-human']) {
      expect(known).toContain(entry)
    }
  })
})
