// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CreationHome from './CreationHome.vue'

async function openHome(authenticated = false) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', name: 'create', component: { template: '<div />' } },
    ...['projects', 'assets', 'tools', 'settings', 'images', 'article', 'moments', 'video-clone'].map(name => ({
      path: `/${name}`, name, component: { template: '<div />' },
    })),
  ] })
  await router.push('/')
  const wrapper = mount(CreationHome, {
    props: { authenticated },
    global: { plugins: [router, createPinia()] },
  })
  await flushPromises()
  return { wrapper, router }
}

function hotPayload(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data }))
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => hotPayload({ provider: '60s', items: [{ rank: 1, title: '周末城市漫步' }] })))
})
afterEach(() => vi.unstubAllGlobals())

describe('创作首页（现代卡片版）：决策标题与平台目录', () => {
  it('H1 承载决策句，九个平台平级成 3×3 目录，卡片标注支持形式', async () => {
    const { wrapper } = await openHome()
    expect(wrapper.get('.workspace-hero-title').text()).toBe('从哪个平台开始')
    const cards = wrapper.findAll('.workspace-pcard')
    expect(cards).toHaveLength(9)
    expect(cards.map(card => card.get('.workspace-pcard-name').text())).toEqual(
      ['小红书创作台', '抖音创作台', '大众点评创作台', '快手创作台', '视频号创作台', 'Bilibili创作台', '公众号创作台', '知乎创作台', '朋友圈创作台'],
    )
    expect(cards[0].get('.workspace-pcard-forms').text()).toBe('图文 · 视频')
    expect(wrapper.text()).not.toContain('待详细设计')
    wrapper.unmount()
  })
  it('点平台卡按平台首个形式组装 handoff 直达创作大页', async () => {
    const { wrapper } = await openHome()
    const expected: Array<[string, string, string]> = [
      ['xiaohongshu', 'graphic', 'xhs-studio'],
      ['zhihu', 'graphic', 'zhihu-studio'],
      ['wechat-official', 'graphic', 'article'],
      ['kuaishou', 'video', 'video-production'],
    ]
    const byName = (name: string) => wrapper.findAll('.workspace-pcard').filter(card => card.get('.workspace-pcard-name').text() === `${name}创作台`)[0]
    for (const [platform, form, targetView] of expected) {
      await byName(platform === 'xiaohongshu' ? '小红书' : platform === 'zhihu' ? '知乎' : platform === 'wechat-official' ? '公众号' : '快手').trigger('click')
      const events = wrapper.emitted('start-workflow')
      expect(events![events!.length - 1][0]).toMatchObject({ platformId: platform, contentFormId: form, targetView, source: { type: 'independent' } })
    }
    wrapper.unmount()
  })
})

describe('创作首页（现代卡片版）：热点灵感带选题直达', () => {
  const groups = [
    { platform: 'zhihu', label: '知乎', items: Array.from({ length: 6 }, (_, i) => ({ rank: i + 1, title: `知乎热点 ${i + 1}` })) },
    { platform: 'douyin', label: '抖音', items: [{ rank: 1, title: '抖音热点 1' }] },
    { platform: 'weibo', label: '微博', items: [{ rank: 1, title: '微博热点 1' }] },
  ]
  it('默认落在有创作台的榜单：知乎 tab 的热点带选题直达知乎创作台', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => hotPayload({ provider: 'alapi', items: [], groups })))
    const { wrapper } = await openHome()
    expect(wrapper.get('#home-hot-tab-zhihu').attributes('aria-selected')).toBe('true')
    const cards = wrapper.findAll('.workspace-hcard')
    expect(cards).toHaveLength(6)
    await cards[0].get('.workspace-hcard-foot button').trigger('click')
    const events = wrapper.emitted('start-workflow')
    expect(events).toBeTruthy()
    expect(events![events!.length - 1][0]).toMatchObject({
      platformId: 'zhihu', contentFormId: 'graphic', targetView: 'zhihu-studio',
      source: { type: 'independent' }, prefill: { topic: '知乎热点 1' },
    })
    wrapper.unmount()
  })
  it('无创作台的榜单显式说明只是灵感来源，不给死区动作', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => hotPayload({ provider: 'alapi', items: [], groups })))
    const { wrapper } = await openHome()
    await wrapper.get('#home-hot-tab-weibo').trigger('click')
    expect(wrapper.text()).toContain('微博只是灵感来源，没有创作台')
    expect(wrapper.find('.workspace-hcard-foot').exists()).toBe(false)
    wrapper.unmount()
  })
  it('首个榜单无创作台时默认切到有创作台的榜单（audit 3.1）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => hotPayload({ provider: 'alapi', items: [], groups: [groups[2], groups[0]] })))
    const { wrapper } = await openHome()
    expect(wrapper.get('#home-hot-tab-zhihu').attributes('aria-selected')).toBe('true')
    wrapper.unmount()
  })
  it('无平台归属的全网榜保留 entry=hot 深链，由创作面选平台预填选题', async () => {
    const { wrapper, router } = await openHome()
    await wrapper.get('.workspace-hcard a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ entry: 'hot', title: '周末城市漫步' })
    wrapper.unmount()
  })
})

describe('创作首页（现代卡片版）：继续创作', () => {
  it('匿名不显示继续创作区块，登录引导由顶栏承担', async () => {
    const { wrapper } = await openHome(false)
    expect(wrapper.text()).not.toContain('继续创作')
    wrapper.unmount()
  })
  it('登录后按行式展示最近项目，点击继续按草稿能力路由恢复现场', async () => {
    const project = {
      id: 'p-1', title: '知乎复盘', capability: 'article', platform: 'zhihu', status: 'draft',
      version: 1, workspace: {}, resultAssetIds: [], runIds: [], updatedAt: new Date().toISOString(),
    }
    const envelope = (data: unknown) => new Response(JSON.stringify({ success: true, data }))
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      return envelope(url.includes('/api/creation-drafts/p-1') ? project : { items: [project], nextCursor: null })
    }))
    const { wrapper, router } = await openHome(true)
    const row = wrapper.get('.workspace-row')
    expect(row.get('.workspace-row-mark').text()).toBe('知乎 · 草稿')
    expect(row.get('.workspace-row-title').text()).toBe('知乎复盘')
    await row.get('.workspace-row-go').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('article')
    expect(router.currentRoute.value.query).toEqual({ draft: 'p-1' })
    wrapper.unmount()
  })
})
