// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { useRoute, useRouter } from 'vue-router'
import AiCreationCenter from '../../views/ai-center/AiCreationCenter.vue'
import CreationAssistantPanel from '../../components/CreationAssistantPanel.vue'
import { parseCreationSourceQuery } from '../../ai/router'
import { useCreationWorkspace } from '../../lib/creation-workspace'
import type { CreationEntry } from '../../types/ai-creation'
import { CREATION_RECIPES } from '../../config/creation-recipes'

// 任务书 #92 C-01：AiCreationCenter 读 route.query 解析来源上下文——本文件统一 mock vue-router。
// mock 语义对齐真实路由：query 可变且响应式，replace 按 query 重写（触发组件重解析）。
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  const { reactive } = await import('vue')
  const route = reactive<{ query: Record<string, string> }>({ query: {} })
  const replace = vi.fn((to: { query?: Record<string, string> }) => {
    if (to && typeof to === 'object' && to.query) route.query = { ...to.query }
  })
  const push = vi.fn()
  return { ...actual, useRoute: vi.fn(() => route), useRouter: vi.fn(() => ({ replace, push })) }
})
const mockedUseRoute = vi.mocked(useRoute)
/** useRouter 每次返回新壳对象但 replace/push 是同一 vi.fn，取其句柄断言导航载荷。 */
function replaceMock(): ReturnType<typeof vi.fn> {
  return (useRouter() as unknown as { replace: ReturnType<typeof vi.fn> }).replace
}

function pushMock(): ReturnType<typeof vi.fn> {
  return (useRouter() as unknown as { push: ReturnType<typeof vi.fn> }).push
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  mockedUseRoute().query = {}
  replaceMock().mockClear()
  pushMock().mockClear()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/creation-studio/recipes')) return new Response(JSON.stringify({ success: true, data: { items: CREATION_RECIPES } }))
    // 任务书 #36：未登录渲染的游客体验面板会拉额度——默认 stub 给合法体（面板内部行为由其自身测试覆盖）。
    if (url === '/api/guest-trial/quota') {
      return new Response(JSON.stringify({ success: true, data: {
        capabilities: {
          'article-titles': { used: 0, limit: 3, remaining: 3 },
          'content-score': { used: 0, limit: 3, remaining: 3 },
          'image-review': { used: 0, limit: 3, remaining: 3 },
        },
        signupBonusCredits: 50,
      } }), { headers: { 'Content-Type': 'application/json' } })
    }
    const data = url === '/api/homepage/hot-items'
      ? { provider: '60s', items: [], groups: [], fetchedAt: '2026-08-13T00:00:00Z' }
      : []
    return new Response(JSON.stringify({ success: true, data }), {
      headers: { 'Content-Type': 'application/json' },
    })
  }))
})
afterEach(async () => {
  await flushPromises()
  vi.unstubAllGlobals()
})

function buttons(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll('button')
}

function button(wrapper: ReturnType<typeof mount>, label: string) {
  if (label === '开始创作') return wrapper.get('button.primary-command')
  return buttons(wrapper).find((item) => item.text().includes(label))!
}

/** 按标签取顶部分栏，不按下标 —— 新增分栏（如「创作助手」）会平移下标并让断言错位。 */
function sectionTab(wrapper: ReturnType<typeof mount>, label: string) {
  return wrapper.findAll('[role="tab"]').find((item) => item.text().trim() === label)!
}

function choiceButton(wrapper: ReturnType<typeof mount>, groupLabel: string, label: string) {
  return wrapper
    .get(`[aria-label="${groupLabel}"]`)
    .findAll('button')
    .find((item) => {
      const strong = item.find('strong')
      return strong.exists() ? strong.text().trim() === label : item.text().trim() === label
    })!
}

function sse(frames: Array<Record<string, unknown>>): Response {
  const lines = frames.flatMap((frame) => [`data: ${JSON.stringify(frame)}`, ''])
  lines.push('data: [DONE]', '')
  return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/event-stream' } })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => { resolve = next })
  return { promise, resolve }
}

function stubCreationContext(id = 'context-1') {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/creation-contexts') {
      return new Response(JSON.stringify({ success: true, data: { id } }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ success: true, data: [] }), {
      headers: { 'Content-Type': 'application/json' },
    })
  }))
}

describe('AI 内容创作中心', () => {
  test('未登录访问运行记录或模型密钥时请求登录，并停留在创作入口', async () => {
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: false, entry: null },
      global: {
        // 任务书 #36：未登录时创作区顶部挂游客体验面板；既有用例不测其内部（独立测试覆盖），以占位隔离。
        stubs: {
          GuestTrialPanel: { template: '<div data-testid="guest-trial-panel" />' },
          AiRunHistoryPanel: { template: '<div data-testid="run-history-panel" />' },
          SpeechTranscriptionPanel: { template: '<div data-testid="speech-panel" />' },
          AiProviderKeysPanel: { template: '<div data-testid="provider-keys-panel" />' },
        },
      },
    })
    const tabs = wrapper.findAll('[role="tab"]')

    expect(tabs.map((tab) => tab.text()))
      .toEqual(['开始创作', '最近项目', '创作助手', '语音转写', '图片编辑', '图片生成', '视频工坊', '运行记录', '素材库', 'AI 与治理'])

    // 除「开始创作」外每个分栏都要求登录（助手要按账号存草稿，同 runs/keys 口径）
    for (const label of ['最近项目', '创作助手', '语音转写', '图片编辑', '图片生成', '视频工坊', '运行记录', '素材库', 'AI 与治理']) {
      await sectionTab(wrapper, label).trigger('click')
    }

    expect(wrapper.emitted('request-login')).toHaveLength(9)
    expect(wrapper.findAll('[data-platform-id]')).toHaveLength(9)
    expect(wrapper.find('[data-testid="run-history-panel"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="provider-keys-panel"]').exists()).toBe(false)
    expect(tabs[0].attributes('aria-selected')).toBe('true')
  })

  test('登录后按 tab 懒挂载运行记录和 AI 与治理板块', async () => {
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry: null },
      global: {
        stubs: {
          AiRunHistoryPanel: { template: '<div data-testid="run-history-panel">运行记录面板</div>' },
          SpeechTranscriptionPanel: { template: '<div data-testid="speech-panel">语音转写面板</div>' },
          MediaLibraryPanel: { template: '<div data-testid="media-library-panel">素材库面板</div>' },
          // 任务书 #78 卡 C：keys 板块挂 AiGovernanceSection（板块组件）
          AiGovernanceSection: { template: '<div data-testid="provider-keys-panel">AI 与治理板块</div>' },
        },
      },
    })
    expect(wrapper.find('[data-testid="run-history-panel"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="provider-keys-panel"]').exists()).toBe(false)

    await sectionTab(wrapper, '运行记录').trigger('click')
    expect(wrapper.find('[data-testid="run-history-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="provider-keys-panel"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-platform-id]')).toHaveLength(0)

    await sectionTab(wrapper, 'AI 与治理').trigger('click')
    expect(wrapper.find('[data-testid="run-history-panel"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="speech-panel"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="provider-keys-panel"]').exists()).toBe(true)

    // 任务书 #33：语音转写分栏懒挂载独立面板。
    await sectionTab(wrapper, '语音转写').trigger('click')
    expect(wrapper.find('[data-testid="speech-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="provider-keys-panel"]').exists()).toBe(false)

    await wrapper.setProps({ authenticated: false })
    expect(wrapper.find('[data-testid="provider-keys-panel"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-platform-id]')).toHaveLength(9)

    await wrapper.setProps({ authenticated: true })
    await sectionTab(wrapper, '运行记录').trigger('click')
    await wrapper.setProps({
      entry: {
        revision: 12,
        platformId: 'zhihu',
        contentFormId: 'graphic',
        source: { type: 'independent' },
        prefill: { topic: '任务带入的新创作' },
      },
    })
    expect(wrapper.find('[data-testid="run-history-panel"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-platform-id]')).toHaveLength(9)
  })

  test('第一步只展示九个发布平台，不先展示独立工具', () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })

    expect(wrapper.findAll('[data-platform-id]')).toHaveLength(9)
    expect(wrapper.text()).toContain('选择发布平台')
    expect(wrapper.text()).not.toContain('爆款文章')
    expect(wrapper.text()).not.toContain('视频提取分析')
  })

  test('公众号图文独立创作发出文章工作流和完整 handoff', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })

    await wrapper.get('[data-platform-id="wechat-official"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('秋季新品发布')
    await button(wrapper, '开始创作').trigger('click')

    const handoff = wrapper.emitted('start-workflow')?.[0]?.[0] as unknown as Record<string, unknown>
    expect(handoff).toMatchObject({
      platformId: 'wechat-official', contentFormId: 'graphic', source: { type: 'independent' },
      workflowId: 'longform', targetView: 'article', prefill: { topic: '秋季新品发布' },
    })
    expect(typeof handoff.revision).toBe('number')
  })

  test('每次开始创作都签发新 revision，允许同一工作流接收新预填', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })
    await wrapper.get('[data-platform-id="wechat-official"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('第一版')
    await button(wrapper, '开始创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('第二版')
    await button(wrapper, '开始创作').trigger('click')

    const emitted = wrapper.emitted('start-workflow') as Array<[CreationEntry]>
    expect(emitted[1][0].revision).toBeGreaterThan(emitted[0][0].revision)
    expect(emitted[1][0].prefill?.topic).toBe('第二版')
  })

  test('platform 模式（草场内嵌创作面）只留 create+library 板块与任务来源（任务书 #76 卡 C/D）', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null, mode: 'platform' },
      global: { stubs: { GuestTrialPanel: { template: '<div />' } } } })

    // 板块导航只渲染 开始创作/素材库；个人能力板块不出现
    const tabs = wrapper.findAll('.center-tabs button').map((tab) => tab.text())
    expect(tabs).toEqual(['开始创作', '素材库'])
    expect(wrapper.text()).not.toContain('运行记录')
    expect(wrapper.text()).not.toContain('AI 与治理')

    await wrapper.get('[data-platform-id="xiaohongshu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    // 来源只有任务；独立创作等自由来源不出现（去 AI 应用）
    const sources = wrapper.findAll('.source-option').map((option) => option.text())
    expect(sources.join('|')).toContain('从任务创作')
    expect(sources.join('|')).not.toContain('独立创作')
  })

  test('未登录选择任务来源时请求登录；个人模式不露出任务与门店来源（任务书 #76）', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    // personal（AI 应用自由路径）：store/task 是草场侧概念，不渲染
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null, mode: 'personal' },
      global: { stubs: { GuestTrialPanel: { template: '<div />' } } } })
    await wrapper.get('[data-platform-id="xiaohongshu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    expect(wrapper.text()).not.toContain('从任务创作')
    expect(wrapper.text()).not.toContain('从门店创作')

    // platform（草场内嵌创作面）：任务来源未登录 → request-login，且不发业务请求
    const platform = mount(AiCreationCenter, { props: { authenticated: false, entry: null, mode: 'platform' },
      global: { stubs: { GuestTrialPanel: { template: '<div />' } } } })
    await platform.get('[data-platform-id="xiaohongshu"]').trigger('click')
    await choiceButton(platform, '内容形式', '图文').trigger('click')
    await choiceButton(platform, '创作来源', '从任务创作').trigger('click')

    expect(platform.emitted('request-login')).toHaveLength(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('抖音图文点亮后进入长图文工作流，不再提示尚未接入', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })

    await wrapper.get('[data-platform-id="douyin"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('门店探店')

    expect(wrapper.text()).not.toContain('该创作路径尚未接入')
    const start = button(wrapper, '开始创作')
    expect(start.attributes('disabled')).toBeUndefined()
    await start.trigger('click')

    const handoff = wrapper.emitted('start-workflow')?.[0]?.[0] as unknown as Record<string, unknown>
    expect(handoff).toMatchObject({
      platformId: 'douyin', contentFormId: 'graphic', source: { type: 'independent' },
      workflowId: 'longform', targetView: 'article',
    })
  })

  test('朋友圈图片+文字进入朋友圈工作流并 handoff 到朋友圈视图', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })

    await wrapper.get('[data-platform-id="moments"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图片 + 文字').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('门店探店')

    expect(wrapper.text()).not.toContain('该创作路径尚未接入')
    const start = button(wrapper, '开始创作')
    expect(start.attributes('disabled')).toBeUndefined()
    await start.trigger('click')

    const handoff = wrapper.emitted('start-workflow')?.[0]?.[0] as unknown as Record<string, unknown>
    expect(handoff).toMatchObject({
      platformId: 'moments', contentFormId: 'image-text', source: { type: 'independent' },
      workflowId: 'moments-image-text', targetView: 'moments',
    })
  })

  test('朋友圈视频+文字进入视频制作工作流', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })

    await wrapper.get('[data-platform-id="moments"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频 + 文字').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('门店探店')

    expect(wrapper.text()).not.toContain('该创作路径尚未接入')
    const start = button(wrapper, '开始创作')
    expect(start.attributes('disabled')).toBeUndefined()
    await start.trigger('click')

    const handoff = wrapper.emitted('start-workflow')?.[0]?.[0] as unknown as Record<string, unknown>
    expect(handoff).toMatchObject({
      platformId: 'moments', contentFormId: 'video-text', source: { type: 'independent' },
      workflowId: 'video-script', targetView: 'video-production',
    })
  })

  test('不支持的已规划组合显示尚未接入且不能开始', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })

    await wrapper.get('[data-platform-id="moments"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图片 + 文字').trigger('click')
    await choiceButton(wrapper, '创作来源', '参考素材').trigger('click')
    await wrapper.get('textarea[name="reference-url"]').setValue('https://example.com/share')

    expect(wrapper.text()).toContain('该创作路径尚未接入')
    expect(button(wrapper, '开始创作').attributes('disabled')).toBeDefined()
  })

  test('工作台传入任务入口后锁定任务平台和形式并带入引用', async () => {
    stubCreationContext('context-task-1')
    const entry: CreationEntry = {
      revision: 7,
      platformId: 'xiaohongshu',
      contentFormId: 'graphic',
      source: { type: 'task', taskId: 'task-1', applicationId: 'app-1', taskVersion: 3 },
      prefill: { topic: '新品探店', instructions: '突出招牌菜，不提竞品' },
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry } })
    await flushPromises()

    expect(wrapper.text()).toContain('新品探店')
    expect(wrapper.text()).toContain('任务版本 3')
    expect(wrapper.text()).toContain('突出招牌菜，不提竞品')
    expect(wrapper.get('[data-testid="selection-summary"]').text()).toContain('小红书')

    await button(wrapper, '开始创作').trigger('click')
    await flushPromises()
    const handoff = wrapper.emitted('start-workflow')?.[0]?.[0] as CreationEntry
    expect(handoff).toMatchObject({ ...entry, revision: expect.any(Number), contextSnapshotId: 'context-task-1' })
    expect(handoff.revision).toBeGreaterThan(entry.revision)
  })

  test('任务创作把已选素材 ID 一并冻结并保留到 handoff', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/creation-contexts') {
        expect(JSON.parse(String(init?.body))).toMatchObject({ materialIds: ['asset-1', 'asset-2'] })
        return new Response(JSON.stringify({ success: true, data: { id: 'context-materials' } }), {
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ success: true, data: [] }), {
        headers: { 'Content-Type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const entry: CreationEntry = {
      revision: 73,
      platformId: 'xiaohongshu',
      contentFormId: 'graphic',
      source: { type: 'task', taskId: 'task-73', applicationId: 'app-73', taskVersion: 5 },
      materialIds: ['asset-1', 'asset-2'],
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry } })
    await flushPromises()

    expect(wrapper.text()).toContain('已选择 2 项创作素材')
    await button(wrapper, '开始创作').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      contextSnapshotId: 'context-materials',
      materialIds: ['asset-1', 'asset-2'],
    })
  })

  test('展示接受时任务快照并原样传给工作流', async () => {
    stubCreationContext('context-task-71')
    const entry: CreationEntry = {
      revision: 71,
      platformId: 'xiaohongshu',
      contentFormId: 'graphic',
      source: { type: 'task', taskId: 'task-71', applicationId: 'app-71', taskVersion: 4 },
      prefill: { topic: '不会覆盖的标题', instructions: '旧描述' },
      taskContext: {
        taskId: 'task-71', taskVersion: 4, title: '接受时标题', description: '突出午市套餐',
        contentForm: 'graphic', platform: 'xiaohongshu', storeId: 'store-71',
        applicationId: 'app-71', recommenderAccountId: 'rec-71', bountyCents: 8800,
        acceptedAt: '2026-08-11T04:00:00Z', requirements: { mustInclude: ['招牌菜', '门店地址'] },
      },
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry } })
    await flushPromises()

    expect(wrapper.text()).toContain('接受时快照 · v4')
    expect(wrapper.text()).toContain('¥88.00')
    expect(wrapper.text()).toContain('招牌菜、门店地址')
    await button(wrapper, '开始创作').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({ taskContext: entry.taskContext })
  })

  test('创作助手收到完整任务来源和主题上下文', async () => {
    const entry: CreationEntry = {
      revision: 70,
      platformId: 'xiaohongshu',
      contentFormId: 'graphic',
      source: { type: 'task', taskId: 'task-70', applicationId: 'app-70', taskVersion: 6 },
      prefill: { topic: '新品探店', instructions: '必须出现门店名' },
    }
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry },
      global: {
        stubs: {
          CreationAssistantPanel: {
            props: ['source', 'topic', 'taskRequirements', 'platform', 'contentForm'],
            template: '<div data-testid="assistant-context" />',
          },
        },
      },
    })
    await flushPromises()
    await sectionTab(wrapper, '创作助手').trigger('click')

    const panel = wrapper.getComponent(CreationAssistantPanel)
    expect(panel.props('source')).toEqual(entry.source)
    expect(panel.props('topic')).toBe('新品探店')
    expect(panel.props('taskRequirements')).toBe('新品探店\n必须出现门店名')
  })

  test('创作助手分别保留原热点来源和结构化后的创作主题', async () => {
    const entry: CreationEntry = {
      revision: 71,
      platformId: 'douyin',
      contentFormId: 'video',
      source: { type: 'hot-topic', title: '城市夜经济升温', topicId: 'hot-71' },
      prefill: { topic: '夜经济里的小店经营机会' },
    }
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry },
      global: {
        stubs: {
          CreationAssistantPanel: {
            props: ['source', 'topic'],
            template: '<div data-testid="assistant-hot-context" />',
          },
        },
      },
    })
    await flushPromises()
    await sectionTab(wrapper, '创作助手').trigger('click')

    const panel = wrapper.getComponent(CreationAssistantPanel)
    expect(panel.props('source')).toEqual(entry.source)
    expect(panel.props('topic')).toBe('夜经济里的小店经营机会')
  })

  test('任务未提供内容形式时保留任务引用并要求用户显式选择', async () => {
    stubCreationContext('context-task-2')
    const entry: CreationEntry = {
      revision: 8,
      platformId: 'xiaohongshu',
      contentFormId: null,
      source: { type: 'task', taskId: 'task-2', applicationId: 'app-2', taskVersion: 1 },
      prefill: { topic: '新品试吃' },
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry } })
    await flushPromises()

    expect(wrapper.get('[data-platform-id="xiaohongshu"]').attributes('disabled')).toBeDefined()
    expect(choiceButton(wrapper, '内容形式', '视频').attributes('disabled')).toBeUndefined()
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await button(wrapper, '开始创作').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      platformId: 'xiaohongshu',
      contentFormId: 'video',
      source: { type: 'task', taskId: 'task-2', applicationId: 'app-2', taskVersion: 1 },
      targetView: 'video-production',
      contextSnapshotId: 'context-task-2',
    })
  })

  test('视频任务可显式选择风格化喜剧脚本，并把冻结快照交给喜剧页', async () => {
    stubCreationContext('context-comedy-task')
    const entry: CreationEntry = {
      revision: 81,
      platformId: 'douyin',
      contentFormId: 'video',
      source: { type: 'task', taskId: 'task-81', applicationId: 'app-81', taskVersion: 2 },
      prefill: { topic: '夜市摊主的一天' },
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry } })
    await choiceButton(wrapper, '视频创作类型', '风格化喜剧脚本').trigger('click')
    await button(wrapper, '开始创作').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      workflowId: 'comedy-script',
      targetView: 'comedy',
      platformId: 'douyin',
      contentFormId: 'video',
      source: entry.source,
      contextSnapshotId: 'context-comedy-task',
    })
  })

  test('视频任务可选择参考视频复刻，冻结后保留任务平台和参考来源平台', async () => {
    stubCreationContext('context-recreation-task')
    const entry: CreationEntry = {
      revision: 82,
      platformId: 'xiaohongshu',
      contentFormId: 'video',
      source: { type: 'task', taskId: 'task-82', applicationId: 'app-82', taskVersion: 5 },
      prefill: { topic: '新品短视频' },
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry } })
    await choiceButton(wrapper, '视频创作类型', '参考视频复刻').trigger('click')
    expect(button(wrapper, '开始创作').attributes('disabled')).toBeDefined()
    await choiceButton(wrapper, '参考视频来源平台', 'B 站').trigger('click')
    await wrapper.get('textarea[name="recreation-reference-url"]')
      .setValue('https://www.bilibili.com/video/BV1example')
    await button(wrapper, '开始创作').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      workflowId: 'video-recreation',
      targetView: 'video',
      platformId: 'xiaohongshu',
      source: entry.source,
      contextSnapshotId: 'context-recreation-task',
      prefill: {
        referencePlatform: 'bilibili',
        referenceUrl: 'https://www.bilibili.com/video/BV1example',
      },
    })
  })

  test('任务上下文冻结失败时不进入工作流并允许重试', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      success: false, error: '任务上下文服务不可用',
    }), { status: 502, headers: { 'Content-Type': 'application/json' } })))
    const entry: CreationEntry = {
      revision: 72,
      platformId: 'xiaohongshu',
      contentFormId: 'graphic',
      source: { type: 'task', taskId: 'task-72', applicationId: 'app-72', taskVersion: 2 },
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry } })
    await button(wrapper, '开始创作').trigger('click')
    expect(button(wrapper, '正在准备...').attributes('disabled')).toBeDefined()
    await flushPromises()

    expect(wrapper.emitted('start-workflow')).toBeUndefined()
    expect(wrapper.text()).toContain('任务上下文服务不可用')
    expect(button(wrapper, '开始创作').attributes('disabled')).toBeUndefined()
  })

  test('热点来源在补选平台和形式后仍保留热点上下文', async () => {
    const entry: CreationEntry = {
      revision: 9,
      platformId: null,
      contentFormId: null,
      source: { type: 'hot-topic', title: '城市夜经济升温', topicId: 'hot-1' },
      prefill: { topic: '城市夜经济升温' },
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry } })

    await wrapper.get('[data-platform-id="zhihu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await button(wrapper, '开始创作').trigger('click')

    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      platformId: 'zhihu',
      contentFormId: 'graphic',
      source: { type: 'hot-topic', title: '城市夜经济升温', topicId: 'hot-1' },
      prefill: { topic: '城市夜经济升温' },
    })
  })

  test('从热点创作可浏览热点、切换平台分组并选为选题', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/homepage/hot-items') {
        return new Response(JSON.stringify({
          success: true,
          data: {
            provider: '60s',
            items: [],
            fetchedAt: '2026-08-06T06:00:00.000Z',
            groups: [
              { platform: 'douyin', label: '抖音', items: [{ rank: 1, title: '城市夜经济升温', hotValue: '999' }] },
              { platform: 'weibo', label: '微博', items: [{ rank: 1, title: '微博热搜话题', hotValue: '500' }] },
            ],
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }))
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })
    await wrapper.get('[data-platform-id="xiaohongshu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')
    await flushPromises()

    expect(wrapper.get('.hot-picker-note').text()).toContain('来源 60s')
    expect(wrapper.get('.hot-picker-note').text()).toContain('抓取于')
    expect(wrapper.get('.hot-list').text()).toContain('城市夜经济升温')

    await wrapper.findAll('.hot-tabs button')[1].trigger('click')
    expect(wrapper.get('.hot-list').text()).toContain('微博热搜话题')
    await wrapper.findAll('.hot-tabs button')[0].trigger('click')

    await wrapper.get('button.hot-pick').trigger('click')
    expect((wrapper.get('textarea[name="creation-topic"]').element as HTMLTextAreaElement).value).toBe('城市夜经济升温')
    expect(wrapper.get('button.hot-pick').text()).toBe('已选')

    await button(wrapper, '开始创作').trigger('click')
    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      platformId: 'xiaohongshu',
      contentFormId: 'graphic',
      source: { type: 'hot-topic', title: '城市夜经济升温' },
      // xhs-studio 切流（§2.2 #1）：小红书图文（含热榜深链）由 resolveWorkflow 指向新创作台。
      targetView: 'xhs-studio',
    })
  })

  test('热点拆解迟到时不会覆盖后来选择的新热点', async () => {
    const topicResponse = deferred<Response>()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/topic-from-hot')) return topicResponse.promise
      return new Response(JSON.stringify({
        success: true,
        data: {
          provider: '60s',
          items: [
            { rank: 1, title: '热点甲' },
            { rank: 2, title: '热点乙' },
          ],
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null } })
    await wrapper.get('[data-platform-id="douyin"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')
    await flushPromises()
    await wrapper.findAll('button.hot-pick')[0].trigger('click')
    await button(wrapper, 'AI 拆解为结构化选题').trigger('click')
    await wrapper.findAll('button.hot-pick')[1].trigger('click')

    topicResponse.resolve(sse([{
      type: 'topic', topic: '热点甲的结构化选题', angle: '观察', thesis: '旧结果', audience: '用户',
    }]))
    await flushPromises()

    expect((wrapper.get('textarea[name="creation-topic"]').element as HTMLTextAreaElement).value)
      .toBe('热点乙')
  })

  test('热点拆解期间修改补充要求会使旧结果失效', async () => {
    const topicResponse = deferred<Response>()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/topic-from-hot')) return topicResponse.promise
      return new Response(JSON.stringify({
        success: true,
        data: { provider: '60s', items: [{ rank: 1, title: '城市夜经济' }] },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null } })
    await wrapper.get('[data-platform-id="douyin"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')
    await flushPromises()
    await wrapper.get('button.hot-pick').trigger('click')
    await wrapper.find('textarea[placeholder*="语气"]').setValue('原要求')
    await button(wrapper, 'AI 拆解为结构化选题').trigger('click')
    await wrapper.find('textarea[placeholder*="语气"]').setValue('新要求')

    topicResponse.resolve(sse([{
      type: 'topic', topic: '按原要求生成的旧选题', angle: '观察', thesis: '旧结果', audience: '用户',
    }]))
    await flushPromises()
    expect((wrapper.get('textarea[name="creation-topic"]').element as HTMLTextAreaElement).value)
      .toBe('城市夜经济')
  })

  test('离开热点来源会清理旧热点，迟到拆解也不会覆盖当前主题', async () => {
    const topicResponse = deferred<Response>()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/topic-from-hot')) return topicResponse.promise
      return new Response(JSON.stringify({
        success: true,
        data: { provider: '60s', items: [{ rank: 1, title: '旧热点' }] },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null } })
    await wrapper.get('[data-platform-id="douyin"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')
    await flushPromises()
    await wrapper.get('button.hot-pick').trigger('click')
    await button(wrapper, 'AI 拆解为结构化选题').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('用户的新主题')

    topicResponse.resolve(sse([{
      type: 'topic', topic: '旧热点的迟到结果', angle: '观察', thesis: '旧结果', audience: '用户',
    }]))
    await flushPromises()
    expect((wrapper.get('textarea[name="creation-topic"]').element as HTMLTextAreaElement).value)
      .toBe('用户的新主题')

    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')
    expect(wrapper.text()).not.toContain('AI 拆解为结构化选题')
    expect(button(wrapper, '开始创作').attributes('disabled')).toBeDefined()
  })

  test('切换平台会失效热点拆解并清理旧热点上下文', async () => {
    const topicResponse = deferred<Response>()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/topic-from-hot')) return topicResponse.promise
      return new Response(JSON.stringify({
        success: true,
        data: { provider: '60s', items: [{ rank: 1, title: '旧平台热点' }] },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null } })
    await wrapper.get('[data-platform-id="douyin"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')
    await flushPromises()
    await wrapper.get('button.hot-pick').trigger('click')
    await button(wrapper, 'AI 拆解为结构化选题').trigger('click')

    await wrapper.get('[data-platform-id="wechat-channels"]').trigger('click')
    topicResponse.resolve(sse([{
      type: 'topic', topic: '旧平台迟到结果', angle: '观察', thesis: '旧结果', audience: '用户',
    }]))
    await flushPromises()
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')

    expect(wrapper.text()).not.toContain('AI 拆解为结构化选题')
    expect(button(wrapper, '开始创作').attributes('disabled')).toBeDefined()
  })

  test('切换平台会重置内容形式与创作来源，并清空已填上下文（含历史上开始过创作的会话）', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null } })
    await wrapper.get('[data-platform-id="zhihu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('知乎主题XYZ')

    // 历史上点过「开始创作」后 entry 会常驻（DefaultLayout 直到登出才清），正是用户撞到的路径
    await wrapper.setProps({ entry: {
      revision: Date.now(),
      platformId: 'zhihu',
      contentFormId: 'graphic',
      source: { type: 'independent' },
      prefill: { topic: '知乎主题XYZ' },
    } as CreationEntry })
    await flushPromises()
    expect(wrapper.find('[data-testid="selection-summary"]').exists()).toBe(true)

    await wrapper.get('[data-platform-id="moments"]').trigger('click')

    // 内容形式与创作来源一并作废：底部摘要随来源清空而消失
    expect(wrapper.find('[data-testid="selection-summary"]').exists()).toBe(false)
    expect(wrapper.find('textarea[name="creation-topic"]').exists()).toBe(false)
  })

  test('切换平台清空的上下文不会在重新选择来源时回弹', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null } })
    await wrapper.get('[data-platform-id="zhihu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('知乎主题XYZ')

    await wrapper.get('[data-platform-id="moments"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图片 + 文字').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')

    expect((wrapper.get('textarea[name="creation-topic"]').element as HTMLTextAreaElement).value)
      .toBe('')
  })

  test('热点带入未定平台时首次选择平台保留预填，改选平台即放弃预填', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: {
      revision: Date.now(),
      platformId: null,
      contentFormId: null,
      source: { type: 'hot-topic', title: '带进来的热点' },
      prefill: { topic: '带进来的热点' },
    } as CreationEntry } })
    await flushPromises()

    // 首次点平台是完成热点配置而非放弃
    await wrapper.get('[data-platform-id="xiaohongshu"]').trigger('click')
    expect((wrapper.get('textarea[name="creation-topic"]').element as HTMLTextAreaElement).value)
      .toBe('带进来的热点')
    // 来源随注入已就位、形式未选：可继续配置但不能开始
    expect(wrapper.get('[data-testid="selection-summary"]').text()).toContain('小红书')

    // 之后改选任何平台＝主动重启创作链路，预填整体作废
    await wrapper.get('[data-platform-id="douyin"]').trigger('click')
    expect(wrapper.find('textarea[name="creation-topic"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="selection-summary"]').exists()).toBe(false)
  })

  test('参考素材要求输入链接，并把链接交给对应视频分析工作流', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })
    await wrapper.get('[data-platform-id="bilibili"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '参考素材').trigger('click')

    expect(button(wrapper, '开始创作').attributes('disabled')).toBeDefined()
    await wrapper.get('textarea[name="reference-url"]').setValue('https://www.bilibili.com/video/BV1example')
    await button(wrapper, '开始创作').trigger('click')

    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      platformId: 'bilibili',
      source: { type: 'reference', sourceUrl: 'https://www.bilibili.com/video/BV1example' },
      targetView: 'video',
    })
  })

  test('抖音视频参考素材发出 reference-analyze 工作流并落到视频提取分析视图', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })
    await wrapper.get('[data-platform-id="douyin"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '参考素材').trigger('click')
    await wrapper.get('textarea[name="reference-url"]').setValue('7.54 复制打开抖音 https://v.douyin.com/xxxx/')
    await button(wrapper, '开始创作').trigger('click')

    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      platformId: 'douyin',
      contentFormId: 'video',
      source: { type: 'reference', sourceUrl: '7.54 复制打开抖音 https://v.douyin.com/xxxx/' },
      workflowId: 'reference-analyze',
      targetView: 'video',
    })
  })

  test('图文平台的参考素材进入分析器并保留目标平台与参考来源', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })
    await wrapper.get('[data-platform-id="xiaohongshu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '参考素材').trigger('click')
    await choiceButton(wrapper, '参考链接来源', 'B 站').trigger('click')
    await wrapper.get('textarea[name="reference-url"]').setValue('https://example.com/share')

    await button(wrapper, '开始创作').trigger('click')
    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      platformId: 'xiaohongshu',
      contentFormId: 'graphic',
      workflowId: 'reference-analyze',
      targetView: 'video',
      prefill: { referencePlatform: 'bilibili' },
    })
  })

  test('大众点评图文进入点评文案工作流并落到图片评价文案视图', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })
    await wrapper.get('[data-platform-id="dianping"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('招牌牛肉面')
    await button(wrapper, '开始创作').trigger('click')

    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      platformId: 'dianping',
      contentFormId: 'graphic',
      source: { type: 'independent' },
      workflowId: 'review-copy',
      targetView: 'image',
      prefill: { topic: '招牌牛肉面' },
    })
  })

  test('快手与视频号视频进入视频脚本工作流并落到视频制作视图', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })
    await wrapper.get('[data-platform-id="kuaishou"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('后厨实拍')
    await button(wrapper, '开始创作').trigger('click')

    const emitted = wrapper.emitted('start-workflow') as unknown as Array<[Record<string, unknown>]>
    expect(emitted[0][0]).toMatchObject({
      platformId: 'kuaishou',
      contentFormId: 'video',
      workflowId: 'video-script',
      targetView: 'video-production',
    })

    await wrapper.get('[data-platform-id="wechat-channels"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('textarea[name="creation-topic"]').setValue('门店日常')
    await button(wrapper, '开始创作').trigger('click')
    expect(emitted[1][0]).toMatchObject({
      platformId: 'wechat-channels',
      contentFormId: 'video',
      workflowId: 'video-script',
      targetView: 'video-production',
    })
  })

  test('从热点创作选中的热点主题进入视频制作工作流', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      success: true,
      data: {
        provider: '60s',
        items: [],
        groups: [
          { platform: 'douyin', label: '抖音', items: [{ rank: 1, title: '城市夜经济升温', hotValue: '999' }] },
        ],
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })))
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })
    await wrapper.get('[data-platform-id="douyin"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')
    await flushPromises()

    expect(button(wrapper, '开始创作').attributes('disabled')).toBeDefined()
    await wrapper.get('button.hot-pick').trigger('click')
    await button(wrapper, '开始创作').trigger('click')

    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      platformId: 'douyin',
      contentFormId: 'video',
      workflowId: 'video-script',
      targetView: 'video-production',
      source: { type: 'hot-topic', title: '城市夜经济升温' },
      prefill: { topic: '城市夜经济升温' },
    })
  })

  test('热点加载失败时显示错误提示，重新选择来源会自动重试', async () => {
    let callCount = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      callCount += 1
      if (callCount === 1) {
        return new Response(JSON.stringify({ success: false, error: '热点服务暂不可用' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({
        success: true,
        data: { provider: '60s', items: [{ rank: 1, title: '重试后的热点' }] },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null },
      global: { stubs: { GuestTrialPanel: { template: '<div />' } } } })
    await wrapper.get('[data-platform-id="zhihu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('热点服务暂不可用')

    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await choiceButton(wrapper, '创作来源', '从热点创作').trigger('click')
    await flushPromises()

    expect(callCount).toBe(2)
    expect(wrapper.get('.hot-list').text()).toContain('重试后的热点')
  })

  test('门店深链锁定态：资料请求完成前禁止开始创作（任务书 #76 手动选择已下线）', async () => {
    let resolveProfile: ((value: Response) => void) | undefined
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      let data: unknown = null
      if (url === '/api/organizations') data = [{ id: 'org-1', name: '云朵餐饮' }]
      if (url === '/api/organizations/org-1/stores') data = [{ id: 'store-1', organizationId: 'org-1', name: '云朵面馆' }]
      if (url.endsWith('/profile')) {
        return new Promise<Response>((resolve) => { resolveProfile = resolve })
      }
      return new Response(JSON.stringify({ success: true, data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }))
    const wrapper = mount(AiCreationCenter, {
      props: {
        authenticated: true, mode: 'personal',
        entry: { revision: 1, platformId: 'xiaohongshu', contentFormId: 'video',
          source: { type: 'store', organizationId: 'org-1', storeId: 'store-1' } },
      },
    })
    await flushPromises()

    // 锁定态：无组织/门店选择器，门店资料未返回前不能开始
    expect(wrapper.find('select[name="organization"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('门店上下文 · 来自草场工作台')
    expect(button(wrapper, '开始创作').attributes('disabled')).toBeDefined()
    resolveProfile?.(new Response(JSON.stringify({
      success: true,
      data: { storeId: 'store-1', address: null, description: null },
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    await flushPromises()
    expect(button(wrapper, '开始创作').attributes('disabled')).toBeUndefined()
  })

  test('门店来源只加载当前账号组织和其门店，选择后读取门店资料', async () => {
    const calls: Array<[string, RequestInit | undefined]> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([url, init])
      let data: unknown = null
      if (url === '/api/organizations') data = [{ id: 'org-1', name: '云朵餐饮', ownerAccountId: 'acct-1', permissionTier: 'basic_publish', industry: 'catering', createdAt: null }]
      if (url === '/api/organizations/org-1/stores') data = [{ id: 'store-1', organizationId: 'org-1', name: '云朵面馆', status: 'active', createdAt: null }]
      if (url === '/api/organizations/org-1/stores/store-1/profile') data = { storeId: 'store-1', address: '{"address":"人民路 8 号"}', description: '手工面与现熬汤底', phone: null, businessHours: null, status: 'active', createdAt: null }
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ success: true, data }) }
    }))
    const wrapper = mount(AiCreationCenter, {
      props: {
        authenticated: true, mode: 'personal',
        entry: { revision: 1, platformId: 'xiaohongshu', contentFormId: 'video',
          source: { type: 'store', organizationId: 'org-1', storeId: 'store-1' } },
      },
    })
    await flushPromises()
    await button(wrapper, '开始创作').trigger('click')

    expect(calls.map(([url]) => url)).toEqual([
      '/api/organizations',
      '/api/organizations/org-1/stores',
      '/api/organizations/org-1/stores/store-1/profile',
    ])
    expect(calls.every(([, init]) => init?.credentials === 'include')).toBe(true)
    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      source: { type: 'store', organizationId: 'org-1', storeId: 'store-1' },
      targetView: 'video-production',
      prefill: { storeName: '云朵面馆', address: '人民路 8 号', storeDescription: '手工面与现熬汤底' },
    })
  })

  test('门店 handoff 自动恢复组织、门店和资料快照后允许继续创作', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      let data: unknown = null
      if (url === '/api/organizations') data = [{ id: 'org-1', name: '云朵餐饮' }]
      if (url === '/api/organizations/org-1/stores') {
        data = [{ id: 'store-1', organizationId: 'org-1', name: '云朵面馆' }]
      }
      if (url === '/api/organizations/org-1/stores/store-1/profile') {
        data = { storeId: 'store-1', address: '{"address":"人民路 8 号"}', description: '手工面' }
      }
      return new Response(JSON.stringify({ success: true, data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }))
    const wrapper = mount(AiCreationCenter, {
      props: {
        authenticated: true,
        mode: 'personal',
        entry: {
          revision: 42,
          platformId: 'xiaohongshu',
          contentFormId: 'video',
          source: { type: 'store', organizationId: 'org-1', storeId: 'store-1' },
          prefill: { topic: '门店夏日新品' },
        },
      },
    })
    await flushPromises()

    expect(calls).toEqual([
      '/api/organizations',
      '/api/organizations/org-1/stores',
      '/api/organizations/org-1/stores/store-1/profile',
    ])
    expect(wrapper.text()).toContain('云朵面馆')
    expect(wrapper.text()).toContain('门店上下文 · 来自草场工作台')
    expect(button(wrapper, '开始创作').attributes('disabled')).toBeUndefined()

    await button(wrapper, '开始创作').trigger('click')
    expect(wrapper.emitted('start-workflow')?.[0]?.[0]).toMatchObject({
      source: { type: 'store', organizationId: 'org-1', storeId: 'store-1' },
      prefill: { topic: '门店夏日新品', storeName: '云朵面馆', address: '人民路 8 号' },
    })
  })

  test('切换非门店入口或登出后清除旧账号门店上下文', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      let data: unknown = null
      if (url === '/api/organizations') data = [{ id: 'org-old', name: '旧组织' }]
      if (url === '/api/organizations/org-old/stores') data = [{ id: 'store-old', organizationId: 'org-old', name: '旧门店' }]
      if (url.endsWith('/profile')) data = { storeId: 'store-old', description: '旧账号资料' }
      return new Response(JSON.stringify({ success: true, data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }))
    const storeEntry: CreationEntry = {
      revision: 50,
      platformId: 'xiaohongshu',
      contentFormId: 'video',
      source: { type: 'store', organizationId: 'org-old', storeId: 'store-old' },
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, mode: 'personal', entry: storeEntry },
      global: { stubs: { GuestTrialPanel: { template: '<div />' } } } })
    await flushPromises()
    expect(wrapper.text()).toContain('旧门店')

    // 切到非门店来源：锁定门店上下文与资料一并清除
    await wrapper.setProps({
      entry: {
        revision: 51,
        platformId: 'xiaohongshu',
        contentFormId: 'video',
        source: { type: 'independent' },
      },
    })
    await flushPromises()
    expect(wrapper.text()).not.toContain('旧门店')
    expect(button(wrapper, '开始创作').attributes('disabled')).toBeDefined()

    // 登出清上下文；换账号后同一门店深链重新拉取（orgs+stores+profile 再来一轮）
    await wrapper.setProps({ authenticated: false })
    await wrapper.setProps({ authenticated: true, entry: storeEntry })
    await flushPromises()
    expect(wrapper.text()).toContain('旧门店')
    expect(fetch).toHaveBeenCalledTimes(6)
  })
})

describe('创作入口来源上下文（任务书 #92 C-01）', () => {
  const lightStubs = {
    GuestTrialPanel: { template: '<div data-testid="guest-trial-panel" />' },
    AiRunHistoryPanel: { template: '<div data-testid="run-history-panel" />' },
  }

  test('TC-C01-001 深链恢复：来源胶囊稳定显示，门店名走既有公开档案，切换板块保持，清除只移除来源', async () => {
    // 门店深链：名称取既有公开档案查询（§8.3）
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/stores/store-9/public-profile') {
        return new Response(JSON.stringify({ success: true, data: { storeId: 'store-9', storeName: '江畔门店' } }), {
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ success: true, data: [] }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }))
    const route = mockedUseRoute()
    route.query = { capability: 'video', storeId: 'store-9' }
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry: null },
      global: { stubs: lightStubs },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="capability-chip"]').text()).toBe('视频')
    expect(wrapper.get('[data-testid="source-pill"]').text()).toContain('门店：江畔门店')
    expect(replaceMock().mock.calls).toHaveLength(0)

    // 切换能力导航板块：胶囊与能力保持（页面级状态，不随板块卸载）
    await sectionTab(wrapper, '运行记录').trigger('click')
    expect(wrapper.get('[data-testid="capability-chip"]').text()).toBe('视频')
    expect(wrapper.get('[data-testid="source-pill"]').text()).toContain('门店：江畔门店')

    // 清除来源：只移除 storeId/taskId，能力与其它 query 保留，URL 不残留来源
    await wrapper.get('[data-testid="source-clear"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="source-pill"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="capability-chip"]').text()).toBe('视频')
    expect(replaceMock().mock.calls).toHaveLength(1)
    expect(replaceMock().mock.calls[0][0]).toEqual({ query: { capability: 'video' } })
    expect(route.query).toEqual({ capability: 'video' })
  })

  test('TC-C01-001b 任务深链恢复：无名称查询通道时回退 ID 截断态，刷新（重挂载）后能力与来源仍在', async () => {
    const route = mockedUseRoute()
    route.query = { capability: 'article', taskId: 'task-long-id-1234567890abc' }
    // 「刷新」＝全新挂载重读 query
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry: null },
      global: { stubs: lightStubs },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="capability-chip"]').text()).toBe('文章')
    expect(wrapper.get('[data-testid="source-pill"]').text()).toContain('任务：task-long-id…')
    // 同时带门店与任务：以任务为准（更具体的来源）
    route.query = { capability: 'article', storeId: 'store-9', taskId: 'task-7' }
    await flushPromises()
    expect(wrapper.get('[data-testid="source-pill"]').text()).toContain('任务：task-7')
  })

  test('TC-C01-002 非法或缺失 query：回退默认能力 article，空 query 显示普通入口，不读写敏感参数', async () => {
    // 归一函数：非法枚举回退、数组取首个、未知键忽略、ID trim
    expect(parseCreationSourceQuery({})).toEqual({ capability: 'article', storeId: '', taskId: '', label: '' })
    expect(parseCreationSourceQuery({ capability: 'pdf' }).capability).toBe('article')
    expect(parseCreationSourceQuery({ capability: null }).capability).toBe('article')
    expect(parseCreationSourceQuery({ capability: ['video'] }).capability).toBe('video')
    expect(parseCreationSourceQuery({ capability: 'moments', storeId: ' s1 ', xat: 'stale-token', token: 'secret' }))
      .toEqual({ capability: 'moments', storeId: 's1', taskId: '', label: '' })

    // 组件层：空 query 显示普通入口（无能力条、无胶囊、无导航副作用）
    const route = mockedUseRoute()
    route.query = {}
    const plain = mount(AiCreationCenter, {
      props: { authenticated: true, entry: null },
      global: { stubs: lightStubs },
    })
    expect(plain.find('[data-testid="capability-chip"]').exists()).toBe(false)
    expect(plain.find('[data-testid="source-pill"]').exists()).toBe(false)
    expect(replaceMock().mock.calls).toHaveLength(0)

    // 非法 capability：默认能力生效，URL 不产生敏感字段（不重写 query）
    route.query = { capability: 'pdf', storeId: 'store-x' }
    await flushPromises()
    expect(plain.get('[data-testid="capability-chip"]').text()).toBe('文章')
    expect(plain.get('[data-testid="source-pill"]').text()).toContain('门店：store-x')
    expect(replaceMock().mock.calls).toHaveLength(0)
  })

  test('TC-C01-003 快速切换：连续变更 query 只保留最后一次，迟到的门店名解析被丢弃', async () => {
    let resolveProfile!: (response: Response) => void
    vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>((resolve) => {
      if (url.includes('/public-profile')) {
        resolveProfile = resolve
        return
      }
      resolve(new Response(JSON.stringify({ success: true, data: [] }), {
        headers: { 'Content-Type': 'application/json' },
      }))
    })))
    const route = mockedUseRoute()
    route.query = { capability: 'article', storeId: 'store-slow' }
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry: null },
      global: { stubs: lightStubs },
    })
    await flushPromises()

    // 同批次连续切换能力与来源：以最后一次为准
    route.query = { capability: 'image', storeId: 'store-2' }
    route.query = { capability: 'moments', taskId: 't9' }
    await flushPromises()
    expect(wrapper.get('[data-testid="capability-chip"]').text()).toBe('朋友圈')
    expect(wrapper.get('[data-testid="source-pill"]').text()).toContain('任务：t9')

    // 门店 slow 的档案迟到返回：epoch 已过，不得污染当前任务的截断展示
    resolveProfile(new Response(JSON.stringify({ success: true, data: { storeId: 'store-slow', storeName: '迟到门店' } }), {
      headers: { 'Content-Type': 'application/json' },
    }))
    await flushPromises()
    expect(wrapper.get('[data-testid="source-pill"]').text()).toContain('任务：t9')
    expect(wrapper.get('[data-testid="source-pill"]').text()).not.toContain('迟到门店')
  })
})
describe('最近项目列表与继续创作（任务书 #92 C-03）', () => {
  const panelStubs = {
    GuestTrialPanel: { template: '<div data-testid="guest-trial-panel" />' },
    AiRunHistoryPanel: { template: '<div data-testid="run-history-panel" />' },
    VideoStudioView: { template: '<div data-testid="video-studio-stub" />' },
    ImageGenerationStudio: { template: '<div data-testid="image-gen-stub" />' },
  }

  function projectFixture(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id, title: `项目${id}`, capability: 'article', status: 'draft', version: 3,
      workspace: { currentStep: 'editor', sourceLabel: '江畔门店' },
      resultAssetIds: [], runIds: [], updatedAt: '2026-09-07T10:00:00Z',
      ...overrides,
    }
  }

  function stubProjectsApi(items: Array<Record<string, unknown>>, byId: Record<string, Record<string, unknown>> = {}) {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method || 'GET'
      if (url === '/api/creation-drafts?limit=20&status=active' && method === 'GET') {
        return jsonResponse({ success: true, data: { items } })
      }
      const detail = url.match(/^\/api\/creation-drafts\/([\w-]+)$/)
      if (detail && method === 'GET') {
        const item = byId[detail[1]]
        if (!item) return jsonResponse({ success: false, error: '草稿不存在' }, 404)
        return jsonResponse({ success: true, data: item })
      }
      return jsonResponse({ success: true, data: [] })
    }))
  }

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }

  async function openRecent(wrapper: ReturnType<typeof mount>) {
    await sectionTab(wrapper, '最近项目').trigger('click')
    await flushPromises()
  }

  beforeEach(() => {
    useCreationWorkspaceForTest().setPendingContinue(null)
  })

  /** 工程门：useCreationWorkspace 是模块单例（D-02 展示缓存），测试需要句柄重置交接态。 */
  function useCreationWorkspaceForTest() {
    return useCreationWorkspace()
  }

  test('TC-C03-001 列表按更新时间降序展示能力、来源、状态徽标与相对时间', async () => {
    const items = [
      projectFixture('newest', { capability: 'video', status: 'in_progress', updatedAt: '2026-09-07T12:00:00Z' }),
      projectFixture('middle', { capability: 'moments', status: 'completed', updatedAt: '2026-09-06T12:00:00Z' }),
      projectFixture('oldest', { title: '春季门店推文', updatedAt: '2026-08-30T12:00:00Z' }),
    ]
    stubProjectsApi(items)
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry: null },
      global: { stubs: panelStubs },
    })
    await openRecent(wrapper)

    const rows = wrapper.findAll('[data-project-id]')
    expect(rows.map((row) => row.attributes('data-project-id'))).toEqual(['newest', 'middle', 'oldest'])
    expect(rows[0].find('.project-capability').text()).toBe('视频')
    expect(rows[0].find('.project-status').text()).toBe('进行中')
    expect(rows[0].find('.project-meta').text()).toContain('江畔门店')
    expect(rows[1].find('.project-status').text()).toBe('已完成')
    expect(rows[2].find('.project-title').text()).toBe('春季门店推文')
  })

  test('TC-C03-002 继续创作：视频切工坊板块、文章走路由带 draft 参、404 移除列表项', async () => {
    stubProjectsApi(
      [projectFixture('draft-video', { capability: 'video' }), projectFixture('draft-article', { capability: 'article' })],
      {
        'draft-video': projectFixture('draft-video', { capability: 'video', status: 'in_progress' }),
        'draft-article': projectFixture('draft-article', { capability: 'article' }),
        'draft-gone': projectFixture('draft-gone'),
      },
    )
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry: null },
      global: { stubs: panelStubs },
    })
    await openRecent(wrapper)

    // 视频：板块内派发到视频工坊，并置入跨视图交接
    wrapper.findAll('[data-testid="recent-continue"]')[0].trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="video-studio-stub"]').exists()).toBe(true)
    expect(useCreationWorkspaceForTest().pendingContinue.value?.id).toBe('draft-video')

    // 回到最近项目继续文章：路由派发带 draft 参
    await sectionTab(wrapper, '最近项目').trigger('click')
    await flushPromises()
    wrapper.findAll('[data-testid="recent-continue"]')[1].trigger('click')
    await flushPromises()
    const pushCalls = pushMock().mock.calls
    expect(pushCalls[pushCalls.length - 1][0]).toEqual({ name: 'article', query: { draft: 'draft-article' } })

    // 404/无权：从列表移除，不泄露原因
    await sectionTab(wrapper, '最近项目').trigger('click')
    await flushPromises()
    stubProjectsApi([projectFixture('draft-gone')], { 'draft-gone': projectFixture('draft-gone') })
    await openRecent(wrapper)
    wrapper.get('[data-testid="recent-continue"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-project-id="draft-gone"]').exists()).toBe(false)
    expect(pushMock().mock.calls.length).toBe(1)
  })

  test('TC-C03-004 继续创作分流（xhs-studio 方案 §2.2 #5）：AI 应用内小红书 create 草稿进新视图，recipe 草稿与其它平台留旧视图', async () => {
    stubProjectsApi(
      [
        projectFixture('xhs-create', { platform: 'xiaohongshu' }),
        projectFixture('xhs-recipe', {
          platform: 'xiaohongshu',
          workspace: {
            currentStep: 'editor', sourceLabel: '江畔门店',
            inputs: { studio: { schemaVersion: 1, recipe: { id: 'social-card-series', version: '1.0.0' } } },
          },
        }),
        projectFixture('wechat-draft', { platform: 'wechat-official' }),
      ],
      {
        'xhs-create': projectFixture('xhs-create', { platform: 'xiaohongshu' }),
        'xhs-recipe': projectFixture('xhs-recipe', {
          platform: 'xiaohongshu',
          workspace: {
            currentStep: 'editor', sourceLabel: '江畔门店',
            inputs: { studio: { schemaVersion: 1, recipe: { id: 'social-card-series', version: '1.0.0' } } },
          },
        }),
        'wechat-draft': projectFixture('wechat-draft', { platform: 'wechat-official' }),
      },
    )
    document.documentElement.dataset.app = 'ai'
    try {
      const wrapper = mount(AiCreationCenter, {
        props: { authenticated: true, entry: null },
        global: { stubs: panelStubs },
      })
      await openRecent(wrapper)
      const rows = wrapper.findAll('[data-testid="recent-continue"]')

      // 小红书 create 草稿（inputs.studio.recipe 为空）→ 专属创作台
      await rows[0].trigger('click')
      await flushPromises()
      expect(pushMock().mock.calls[pushMock().mock.calls.length - 1][0])
        .toEqual({ name: 'xhs-studio', query: { draft: 'xhs-create' } })

      // 存量 recipe 草稿（inputs.studio.recipe 非空）→ 留旧视图（原稿导入/建议流全链）
      await rows[1].trigger('click')
      await flushPromises()
      expect(pushMock().mock.calls[pushMock().mock.calls.length - 1][0])
        .toEqual({ name: 'article', query: { draft: 'xhs-recipe' } })

      // 公众号草稿不受切流影响
      await rows[2].trigger('click')
      await flushPromises()
      expect(pushMock().mock.calls[pushMock().mock.calls.length - 1][0])
        .toEqual({ name: 'article', query: { draft: 'wechat-draft' } })
    } finally {
      delete document.documentElement.dataset.app
    }
  })

  test('TC-C03-005 草场侧（dataset.app 非 ai）小红书草稿不分流，仍走旧视图', async () => {
    stubProjectsApi(
      [projectFixture('xhs-grassland', { platform: 'xiaohongshu' })],
      { 'xhs-grassland': projectFixture('xhs-grassland', { platform: 'xiaohongshu' }) },
    )
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry: null },
      global: { stubs: panelStubs },
    })
    await openRecent(wrapper)
    await wrapper.get('[data-testid="recent-continue"]').trigger('click')
    await flushPromises()

    expect(pushMock().mock.calls[pushMock().mock.calls.length - 1][0])
      .toEqual({ name: 'article', query: { draft: 'xhs-grassland' } })
  })

  test('TC-C03-003 空态引导、归档二次确认、撤销恢复与他端已删刷新', async () => {
    // 空列表：引导文案
    stubProjectsApi([])
    const wrapper = mount(AiCreationCenter, {
      props: { authenticated: true, entry: null },
      global: { stubs: panelStubs },
    })
    await openRecent(wrapper)
    expect(wrapper.get('[data-testid="recent-empty"]').text()).toContain('还没有创作项目')

    // 归档流：二次确认 → POST archive → 列表移除 → 撤销（GET + PUT 回原状态）→ 列表恢复
    const item = projectFixture('draft-del', { status: 'in_progress' })
    let archived = false
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method || 'GET'
      if (url === '/api/creation-drafts?limit=20&status=active' && method === 'GET') {
        return jsonResponse({ success: true, data: { items: archived ? [] : [item] } })
      }
      if (url === '/api/creation-drafts/draft-del' && method === 'PUT' && JSON.parse(String(init?.body)).status === 'archived') {
        archived = true
        return jsonResponse({ success: true, data: { ...item, status: 'archived', version: 4 } })
      }
      if (url === '/api/creation-drafts/draft-del' && method === 'GET') {
        return jsonResponse({ success: true, data: { ...item, status: 'archived', version: 4 } })
      }
      if (url === '/api/creation-drafts/draft-del' && method === 'PUT') {
        const body = JSON.parse(String(init?.body))
        expect(body.expectedVersion).toBe(4)
        expect(body.status).toBe('in_progress')
        archived = false
        return jsonResponse({ success: true, data: item })
      }
      return jsonResponse({ success: true, data: [] })
    }))
    // 重挂面板以按新 stub 重载（activeSection 未变不会自动重拉）
    await sectionTab(wrapper, '运行记录').trigger('click')
    await flushPromises()
    await openRecent(wrapper)

    // 第一次点「删除」只武装确认，不直接归档
    wrapper.get('button[aria-label="删除项目 项目draft-del"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="recent-confirm-delete"]').exists()).toBe(true)
    expect(wrapper.find('[data-project-id="draft-del"]').exists()).toBe(true)

    wrapper.get('[data-testid="recent-confirm-delete"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-project-id="draft-del"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="recent-undo"]').text()).toContain('项目draft-del')

    wrapper.get('[data-testid="recent-undo-action"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="recent-undo"]').exists()).toBe(false)
    expect(wrapper.find('[data-project-id="draft-del"]').exists()).toBe(true)

    // 他端已归档（404）：归档调用返回 gone → 刷新列表对齐服务端（行消失且无撤销条）
    let goneArchived = false
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method || 'GET'
      if (url === '/api/creation-drafts?limit=20&status=active' && method === 'GET') {
        return jsonResponse({ success: true, data: { items: goneArchived ? [] : [item] } })
      }
      if (url === '/api/creation-drafts/draft-del' && method === 'PUT') {
        goneArchived = true
        return jsonResponse({ success: false, error: '草稿不存在' }, 404)
      }
      return jsonResponse({ success: true, data: [] })
    }))
    // 切走再切回，重挂面板触发按当前 stub 重载
    await sectionTab(wrapper, '运行记录').trigger('click')
    await flushPromises()
    await openRecent(wrapper)
    expect(wrapper.find('[data-project-id="draft-del"]').exists()).toBe(true)

    wrapper.get('button[aria-label="删除项目 项目draft-del"]').trigger('click')
    await flushPromises()
    wrapper.get('[data-testid="recent-confirm-delete"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-project-id="draft-del"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="recent-undo"]').exists()).toBe(false)
  })
})

describe('AI 内容创作中心 从已有内容开始（任务书 #101 C101-03）', () => {
  test('选择模板发出带 recipe+processingMode 的 handoff（无需主题）', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null } })
    await wrapper.get('[data-platform-id="xiaohongshu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')

    // 只有 social-card-series 已启用（C101-01 契约：其余模板由后续卡启用）
    await flushPromises()
    const entry = wrapper.get('[data-recipe-id="social-card-series"]')
    await entry.trigger('click')
    const handoff = wrapper.emitted('start-workflow')?.[0]?.[0] as unknown as Record<string, unknown>
    expect(handoff).toMatchObject({
      platformId: 'xiaohongshu', contentFormId: 'graphic',
      // 组件按 resolveWorkflow 原样 emit（'xhs-studio'）；recipe 会话留旧视图的 targetView
      // 改写由壳层 AiAppLayout 承担（§2.2 #6，AiAppLayout.test 覆盖）。
      workflowId: 'longform', targetView: 'xhs-studio',
      processingMode: 'adapt', recipe: { id: 'social-card-series', version: '1.0.0' },
    })
  })

  test('article-format 模板已启用（任务书 #101 C101-16/17）：可点击发起 handoff', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null } })
    await wrapper.get('[data-platform-id="wechat-official"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')

    // C101-16 起启用：不再禁用，点击正常发 handoff（禁用态展示逻辑保留给后续新模板）
    await flushPromises()
    const enabled = wrapper.get('[data-recipe-id="article-format"]')
    expect((enabled.element as HTMLButtonElement).disabled).toBe(false)
    expect(enabled.text()).not.toContain('暂未开放')
    await enabled.trigger('click')
    expect(wrapper.emitted('start-workflow')).toBeTruthy()
  })

  test('未登录选择模板引导登录而非发 handoff', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: false, entry: null } })
    await wrapper.get('[data-platform-id="xiaohongshu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '图文').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    await wrapper.get('[data-recipe-id="social-card-series"]').trigger('click')
    expect(wrapper.emitted('request-login')).toHaveLength(1)
    expect(wrapper.emitted('start-workflow')).toBeUndefined()
  })

  test('视频形式不显示从已有内容开始（模板不适用）', async () => {
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry: null } })
    await wrapper.get('[data-platform-id="xiaohongshu"]').trigger('click')
    await choiceButton(wrapper, '内容形式', '视频').trigger('click')
    await choiceButton(wrapper, '创作来源', '独立创作').trigger('click')
    expect(wrapper.find('[data-recipe-id]').exists()).toBe(false)
  })

  test('任务锁定：平台/形式由 entry 锁定，模板 handoff 不改平台（TC101-013）', async () => {
    const entry: CreationEntry = {
      revision: 1,
      platformId: 'douyin',
      contentFormId: 'graphic',
      source: { type: 'task', taskId: 'task-9', applicationId: 'app-9', taskVersion: 3 },
      taskContext: { taskId: 'task-9', applicationId: 'app-9', title: '任务标题', description: '',
        platform: 'douyin', contentForm: 'graphic', bountyCents: 1000, storeId: '',
        acceptedAt: '2026-09-01T00:00:00Z', taskVersion: 3, requirements: {}, recommenderAccountId: 'rec-9' },
    }
    const wrapper = mount(AiCreationCenter, { props: { authenticated: true, entry } })
    await flushPromises()
    // 平台锁定不可改选；来源选择也被 entry 锁定（disabled）
    const douyin = wrapper.get('[data-platform-id="douyin"]')
    expect((douyin.element as HTMLButtonElement).disabled).toBe(true)
    const sourceButtons = wrapper.get('[aria-label="创作来源"]').findAll('button')
    for (const option of sourceButtons) {
      expect((option.element as HTMLButtonElement).disabled).toBe(true)
    }
    expect(wrapper.emitted('start-workflow')).toBeUndefined()
  })
})
