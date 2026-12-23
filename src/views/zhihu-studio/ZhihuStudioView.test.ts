// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ZhihuStudioView from './ZhihuStudioView.vue'
import { useAuth } from '../../composables/useAuth'
import type { CreationHandoff } from '../../types/ai-creation'

/**
 * 知乎创作台视图级保护网（C7，对齐 XhsStudioView.test.ts 结构）：
 * 骨架（三栏+步骤条嵌顶栏槽+常驻工具栏+右栏卡脚）、四步显隐与生成跳步、
 * handoff 双形态（question 任务锁定 / topic 预填）、保存 toast、?draft= 恢复
 * 落 proof 双栏（hero 无卡脚）与 publish、稿纸单宽度基准 DOM（C4）、
 * 工具栏行为（C6）、顶栏形态 radiogroup。
 * happy-dom 不仿真 backdrop-filter/sticky——只断言类名与 DOM 结构，不断言视觉。
 */

const SKILLS_FIXTURE = {
  success: true,
  data: {
    skills: [
      { category: 'GENRE', code: 'tech', name: '科技数码', description: '', sortOrder: 1 },
      { category: 'STYLE', code: 'calm', name: '克制说理', description: '', sortOrder: 1 },
    ],
  },
}

function stubFetch(drafts: Record<string, Record<string, unknown>> = {}) {
  const mock = vi.fn(async (url: string) => {
    if (url === '/api/creation-style-skills') {
      return { ok: true, json: async () => SKILLS_FIXTURE } as Response
    }
    if (url === '/api/article-generation/titles') {
      return {
        ok: true,
        json: async () => ({ success: true, data: { titles: [{ title: '候选标题一', hook: '' }] } }),
      } as Response
    }
    const draftMatch = url.match(/^\/api\/creation-drafts\/([\w-]+)$/)
    if (draftMatch && drafts[draftMatch[1]]) {
      // creation-workspace 的本地 request 走 response.text()——必须给真 Response（仅 {json()} 的
      // 简化 stub 会让 text 缺失而抛错，恢复链路静默吞掉返回 null）。
      return new Response(JSON.stringify({ success: true, data: drafts[draftMatch[1]] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response('{}', { status: 503 })
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

/** 知乎 article 草稿夹具（applyProject 消费面：platform/contentMode/questionText 差异字段）。 */
function zhihuDraftFixture(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: 'AI 味回答草稿',
    capability: 'article',
    status: 'in_progress',
    version: 5,
    platform: 'zhihu',
    contentMode: 'answer',
    questionText: 'AI 写的文章为什么一眼就能被认出来？',
    questionRef: '',
    topic: '',
    articleTitle: '',
    outline: '一、先说结论\n二、三个特征',
    content: '先说结论：AI 味主要来自结构惯性。第一，模板化转折词密度过高。第二，举例缺少具体颗粒度。第三，情绪曲线过于均匀，没有真实写作的犹豫与取舍。',
    workspace: {
      schemaVersion: 1,
      capability: 'article',
      currentStep: 'check',
      inputs: { article: { completed: false } },
    },
    resultAssetIds: [],
    runIds: [],
    updatedAt: '2026-10-10T00:00:00Z',
    ...overrides,
  }
}

/** 任务态 handoff（回答形态）：taskContext.questionText → questionLocked + 预填问题。 */
function taskHandoff(questionText: string): CreationHandoff {
  return {
    revision: 1,
    platformId: 'zhihu',
    contentFormId: 'graphic',
    workflowId: 'longform',
    targetView: 'zhihu-studio',
    source: { type: 'task' },
    taskContext: {
      taskId: 'task-1',
      taskVersion: 1,
      title: '知乎回答任务',
      description: null,
      contentForm: 'longform',
      platform: 'zhihu',
      storeId: null,
      applicationId: 'app-1',
      recommenderAccountId: 'acc-1',
      bountyCents: 0,
      acceptedAt: '2026-10-10T00:00:00Z',
      requirements: {},
      questionText,
    },
  } as CreationHandoff
}

async function mountView(handoff?: CreationHandoff | null, path = '/zhihu-studio') {
  document.documentElement.dataset.app = 'ai'
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuth().currentUser.value = { id: 'u-1', email: 'creator@example.com', role: 'user', roles: [] }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/zhihu-studio', name: 'zhihu-studio', component: ZhihuStudioView },
      { path: '/ai-center', name: 'ai-center', component: { template: '<div />' } },
    ],
  })
  // ?draft= 恢复在 setup 期一次性读取 route.query——先完成导航再挂载。
  await router.push(path)
  return mount(ZhihuStudioView, {
    props: { creationHandoff: handoff ?? null },
    global: { plugins: [pinia, router] },
  })
}

/** Transition(out-in) 离场经 rAF 完成——happy-dom 无 CSS 时长，等帧后节点才真正移除。 */
async function flushFrames(): Promise<void> {
  await flushPromises()
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
  await flushPromises()
}

beforeEach(() => { stubFetch() })

afterEach(() => {
  vi.unstubAllGlobals()
  delete document.documentElement.dataset.app
})

describe('骨架结构', () => {
  test('三栏布局 + 顶栏 + 步骤条嵌顶栏 steps 槽（首步按回答形态=问题）+ 左栏目录真实渲染', async () => {
    const wrapper = await mountView()
    await flushPromises()

    expect(wrapper.find('.zhihu-layout').exists()).toBe(true)
    expect(wrapper.find('.zhihu-side').exists()).toBe(true)
    expect(wrapper.find('.zhihu-stage.glass-card').exists()).toBe(true)
    expect(wrapper.find('.zhihu-preview').exists()).toBe(true)
    // C6：步骤条移入顶栏具名槽位，仍在 DOM 且四步齐全。
    expect(wrapper.find('.zhihu-topbar .zhihu-steps-bar').exists()).toBe(true)
    expect(wrapper.findAll('.zhihu-step-dot')).toHaveLength(4)
    expect(wrapper.findAll('.zhihu-step-dot').map((el) => el.text())).toEqual(['1问题', '2创作', '3校对', '4发布'])
    // 品牌块（C2 方印+副标）与左栏两卡标题。
    expect(wrapper.find('.zhihu-topbar-seal').exists()).toBe(true)
    expect(wrapper.text()).toContain('知乎创作台')
    expect(wrapper.text()).toContain('AI Studio')
    expect(wrapper.text()).toContain('选题台')
    expect(wrapper.text()).toContain('平台规范')
    // 左栏目录真实拉取渲染（服务端目录驱动，不硬编码）。
    expect(wrapper.text()).toContain('科技数码')
    expect(wrapper.text()).toContain('克制说理')
  })

  test('pick 步渲染创作简报与我的文风（zhihu 支持），右栏稿纸预览挂载', async () => {
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.findComponent({ name: 'CreationBriefEditor' }).exists()).toBe(true)
    expect(wrapper.find('[data-testid="voice-profile-panel"]').exists()).toBe(true)
    // 右栏已由 ZhihuPaperPreview 接管（C5 根类 .zhihu-paper-preview）。
    expect(wrapper.find('.zhihu-preview .zhihu-paper-preview').exists()).toBe(true)
  })
})

describe('四步显隐与步骤条联动', () => {
  test('超出 reached 的步 disabled；生成（titles 成功）后自动进创作步，稿纸/候选挂载', async () => {
    // 任务 handoff 预填问题（回答形态生成按钮的可用条件），其余状态与直入一致。
    const wrapper = await mountView(taskHandoff('AI 写的文章为什么一眼能被认出来'))
    await flushPromises()
    const dots = wrapper.findAll('.zhihu-step-dot')
    // 初始 reached=pick：创作/校对/发布均不可进；选题步为 current。
    expect(dots[1].attributes('disabled')).toBeDefined()
    expect(dots[1].attributes('aria-disabled')).toBe('true')
    expect(dots[0].classes()).toContain('zhihu-step-active')

    // 左栏「AI 生成回答」→ fetchTitles 真实链 → titles 非空 → go('generate')。
    expect(wrapper.get('.zhihu-config-generate').attributes('disabled')).toBeUndefined()
    await wrapper.get('.zhihu-config-generate').trigger('click')
    await flushFrames()
    expect(wrapper.find('.zhihu-title-candidates').exists()).toBe(true)
    expect(wrapper.text()).toContain('候选标题一')
    expect(wrapper.find('#zhihu-paper-input').exists()).toBe(true)
    // 回答模式无话题标签编辑器。
    expect(wrapper.find('.zhihu-tags-editor').exists()).toBe(false)
    // 正文空 → inline 合规区块不挂载（挂载条件=safetyReport 且正文非空）。
    expect(wrapper.find('.zhihu-compliance').exists()).toBe(false)
    // reached 派生为 generate：选题步可点回看，校对仍 disabled。
    expect(wrapper.findAll('.zhihu-step-dot')[0].attributes('disabled')).toBeUndefined()
    expect(wrapper.findAll('.zhihu-step-dot')[2].attributes('disabled')).toBeDefined()
  })

  test('点击「发布」超深步不切面板（canGo 拒绝）', async () => {
    const wrapper = await mountView()
    await flushPromises()
    await wrapper.findAll('.zhihu-step-dot')[3].trigger('click')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'CreationBriefEditor' }).exists()).toBe(true)
  })
})

describe('handoff 进入（F1 适配层经视图整链，双形态）', () => {
  test('任务 handoff（回答形态）：taskContext.questionText 预填问题并锁定输入与形态切换', async () => {
    const wrapper = await mountView(taskHandoff('商家给定的问题原文'))
    await flushPromises()
    const input = wrapper.get('[data-test="zhihu-question-input"]').element as HTMLInputElement
    expect(input.value).toBe('商家给定的问题原文')
    expect(input.disabled).toBe(true)
    expect(wrapper.text()).toContain('任务指定问题，不可修改')
    // 形态锁定：radiogroup 两档禁用（任务指定回答形态）。
    expect(wrapper.get('[data-test="zhihu-mode-answer"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-test="zhihu-mode-article"]').attributes('disabled')).toBeDefined()
  })

  test('独立 handoff（文章形态通路）：prefill.topic 到达引擎，切文章后为选题方向输入', async () => {
    const handoff: CreationHandoff = {
      revision: 3,
      platformId: 'zhihu',
      contentFormId: 'graphic',
      workflowId: 'longform',
      targetView: 'zhihu-studio',
      source: { type: 'independent' },
      prefill: { topic: '职场效率工具横向评测' },
    }
    const wrapper = await mountView(handoff)
    await flushPromises()
    // 进入即默认写回答（知乎差异①）：topic 落在补充说明。
    expect((wrapper.get('[data-test="zhihu-supplement-input"]').element as HTMLTextAreaElement).value)
      .toBe('职场效率工具横向评测')
    // 顶栏切文章形态（无产物不 confirm）→ 首步文案变「选题」，topic 即选题方向。
    await wrapper.get('[data-test="zhihu-mode-article"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.zhihu-step-dot')[0].text()).toContain('选题')
    expect((wrapper.get('[data-test="zhihu-topic-input"]').element as HTMLInputElement).value)
      .toBe('职场效率工具横向评测')
    // 文章形态生成按钮可用（topic 非空）。
    expect(wrapper.get('.zhihu-config-generate').attributes('disabled')).toBeUndefined()
  })
})

describe('保存与 toast', () => {
  test('保存草稿按钮触发 flush 并出现 toast，1.9s 后清除', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = await mountView()
      await flushPromises()
      await wrapper.get('[data-test="zhihu-topbar-save"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('.zhihu-toast').exists()).toBe(true)
      vi.advanceTimersByTime(1900)
      await flushPromises()
      expect(wrapper.find('.zhihu-toast').exists()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('?draft= 恢复路径与 proof/publish 步装配（集成层）', () => {
  test('恢复 check 草稿：初始落校对步 proof 双栏（hero 左列无卡脚+清单右列），rail 预览常驻无 hero 类', async () => {
    stubFetch({ 'draft-zhihu-check': zhihuDraftFixture('draft-zhihu-check') })
    const wrapper = await mountView(null, '/zhihu-studio?draft=draft-zhihu-check')
    await flushPromises()

    expect(wrapper.find('.zhihu-proof-grid').exists()).toBe(true)
    const grid = wrapper.get('.zhihu-proof-grid')
    // 左列=hero 大预览（C5 变体类），右列=合规检查（check 模式）+校对清单。
    expect(grid.find('.zhihu-paper-hero').exists()).toBe(true)
    expect(grid.find('.zhihu-proof-side .zhihu-compliance[data-mode="check"]').exists()).toBe(true)
    expect(grid.find('.zhihu-proof-side .zhihu-proof-checklist').exists()).toBe(true)
    // hero 侧无卡脚动作组（避免与工具栏+rail 卡脚三组重复）。
    expect(grid.find('.zhihu-preview-actions').exists()).toBe(false)
    // 右栏 rail 预览仍是默认窄栏变体（无 hero 类），卡脚两枚真实动作在 rail aside。
    expect(wrapper.find('.zhihu-preview .zhihu-paper-hero').exists()).toBe(false)
    expect(wrapper.findAll('.zhihu-preview .zhihu-preview-actions .gl-btn-secondary')).toHaveLength(2)
    // 生成步组件不渲染；预览展示恢复出的真实问题与正文。
    expect(wrapper.find('.zhihu-title-candidates').exists()).toBe(false)
    expect(wrapper.text()).toContain('AI 写的文章为什么一眼就能被认出来')
    expect(wrapper.text()).toContain('先说结论：AI 味主要来自结构惯性')
  })

  test('恢复已完成草稿：初始落发布步，发布面板挂载（含 AI 声明平台约束）', async () => {
    stubFetch({
      'draft-zhihu-done': zhihuDraftFixture('draft-zhihu-done', {
        status: 'completed',
        workspace: { schemaVersion: 1, capability: 'article', currentStep: 'check', inputs: { article: { completed: true } } },
      }),
    })
    const wrapper = await mountView(null, '/zhihu-studio?draft=draft-zhihu-done')
    await flushPromises()

    expect(wrapper.find('.zhihu-publish').exists()).toBe(true)
    expect(wrapper.text()).toContain('知乎未开放第三方内容发布 API')
    expect(wrapper.find('.zhihu-proof-checklist').exists()).toBe(false)
  })

  test('恢复正文草稿（stage=content）：初始落创作步，稿纸挂载并回填正文', async () => {
    stubFetch({
      'draft-zhihu-content': zhihuDraftFixture('draft-zhihu-content', {
        workspace: { schemaVersion: 1, capability: 'article', currentStep: 'content', inputs: { article: { completed: false } } },
      }),
    })
    const wrapper = await mountView(null, '/zhihu-studio?draft=draft-zhihu-content')
    await flushPromises()

    expect(wrapper.find('#zhihu-paper-input').exists()).toBe(true)
    expect((wrapper.get('#zhihu-paper-input').element as HTMLTextAreaElement).value)
      .toContain('先说结论：AI 味主要来自结构惯性')
    expect(wrapper.find('.zhihu-proof-grid').exists()).toBe(false)
  })
})

describe('稿纸单宽度基准（C4 整纸容器 DOM 断言）', () => {
  test('回答态：问题卡与「我的回答」分割线均为 .zhihu-paper-sheet 后代', async () => {
    stubFetch({
      'draft-zhihu-paper': zhihuDraftFixture('draft-zhihu-paper', {
        workspace: { schemaVersion: 1, capability: 'article', currentStep: 'content', inputs: { article: { completed: false } } },
      }),
    })
    const wrapper = await mountView(null, '/zhihu-studio?draft=draft-zhihu-paper')
    await flushPromises()
    const sheet = wrapper.get('[data-test="zhihu-paper-sheet"]')
    expect(sheet.find('[data-test="zhihu-paper-qcard"]').exists()).toBe(true)
    expect(sheet.find('.zhihu-sheet-sep').text()).toBe('我的回答')
    expect(sheet.find('#zhihu-paper-input').exists()).toBe(true)
    // 区块头与动作组留纸外（应用侧随主题）。
    expect(sheet.find('.zhihu-block-head').exists()).toBe(false)
    expect(sheet.find('.zhihu-paper-actions').exists()).toBe(false)
  })

  test('文章态（大纲非空）：本文目录与 kicker+标题随迁入纸容器', async () => {
    stubFetch({
      'draft-zhihu-article': zhihuDraftFixture('draft-zhihu-article', {
        contentMode: 'article',
        questionText: '',
        topic: 'AI 写作',
        articleTitle: '为什么 AI 文章一眼假',
        workspace: { schemaVersion: 1, capability: 'article', currentStep: 'content', inputs: { article: { completed: false } } },
      }),
    })
    const wrapper = await mountView(null, '/zhihu-studio?draft=draft-zhihu-article')
    await flushPromises()
    const sheet = wrapper.get('[data-test="zhihu-paper-sheet"]')
    expect(sheet.find('details.zhihu-paper-toc summary').text()).toBe('本文目录')
    expect(sheet.find('.zhihu-paper-kicker').text()).toBe('文章')
    expect(sheet.find('.zhihu-paper-title').text()).toBe('为什么 AI 文章一眼假')
    // 文章态无问题卡与「我的回答」分割线。
    expect(sheet.find('[data-test="zhihu-paper-qcard"]').exists()).toBe(false)
    expect(sheet.find('.zhihu-sheet-sep').exists()).toBe(false)
  })
})

describe('【C6】常驻工具栏 + 右栏卡脚', () => {
  test('pick 步：动作条+摘要条常驻，无换一批/重新生成，空内容 copy 禁用；右栏两枚 ghost 钮', async () => {
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.find('.zhihu-stage-bar').exists()).toBe(true)
    expect(wrapper.get('[data-test="zhihu-strip"]').text()).toContain('规范建议')
    expect(wrapper.find('[data-test="zhihu-toolbar-refresh"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="zhihu-toolbar-regenerate"]').exists()).toBe(false)
    // 硬性规则 5：正文空 → 复制禁用（工具栏与右栏卡脚同判据）。
    expect(wrapper.get('[data-test="zhihu-toolbar-copy"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="zhihu-toolbar-save"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="zhihu-preview-copy"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="zhihu-preview-save"]').exists()).toBe(true)
    // Transition 单根：pick 分支为单根 .zhihu-view 容器（stage 直接子项=工具栏+步容器）。
    expect(wrapper.findAll('.zhihu-view')).toHaveLength(1)
    // 摘要条四态之 pick=neutral（平台规范句）。
    expect(wrapper.get('[data-test="zhihu-strip"]').attributes('data-tone')).toBe('neutral')
  })

  test('恢复内容后 copy 解禁（正文非空判据，工具栏与右栏卡脚一致）', async () => {
    stubFetch({
      'draft-zhihu-copy': zhihuDraftFixture('draft-zhihu-copy', {
        workspace: { schemaVersion: 1, capability: 'article', currentStep: 'content', inputs: { article: { completed: false } } },
      }),
    })
    const wrapper = await mountView(null, '/zhihu-studio?draft=draft-zhihu-copy')
    await flushPromises()
    expect(wrapper.get('[data-test="zhihu-toolbar-copy"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('[data-test="zhihu-preview-copy"]').attributes('disabled')).toBeUndefined()
  })

  test('generate 步「换一批标题」与内部入口同链：再调一次 titles 接口', async () => {
    const fetchMock = stubFetch()
    const wrapper = await mountView(taskHandoff('AI 写的文章为什么一眼能被认出来'))
    await flushPromises()
    await wrapper.get('.zhihu-config-generate').trigger('click')
    await flushFrames()
    const titlesCalls = () => fetchMock.mock.calls.filter(([url]) => url === '/api/article-generation/titles').length
    expect(titlesCalls()).toBe(1)
    expect(wrapper.find('[data-test="zhihu-toolbar-refresh"]').exists()).toBe(true)
    await wrapper.get('[data-test="zhihu-toolbar-refresh"]').trigger('click')
    await flushFrames()
    expect(titlesCalls()).toBe(2)
  })

  test('generate 步「重新生成」titles 失败：toast 提示引擎错误、不回选题步', async () => {
    let titlesCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/creation-style-skills') return { ok: true, json: async () => SKILLS_FIXTURE } as Response
      if (url === '/api/article-generation/titles') {
        titlesCalls += 1
        if (titlesCalls > 1) {
          return new Response(JSON.stringify({ success: false, error: '标题生成失败' }), {
            status: 200, headers: { 'Content-Type': 'application/json' },
          })
        }
        return { ok: true, json: async () => ({ success: true, data: { titles: [{ title: '候选标题一', hook: '' }] } }) } as Response
      }
      return new Response('{}', { status: 503 })
    }))
    const wrapper = await mountView(taskHandoff('AI 写的文章为什么一眼能被认出来'))
    await flushPromises()
    await wrapper.get('.zhihu-config-generate').trigger('click')
    await flushFrames()
    await wrapper.get('[data-test="zhihu-toolbar-regenerate"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.zhihu-toast').exists()).toBe(true)
    expect(wrapper.text()).toContain('标题生成失败')
    // 用户步不回退：仍在创作步，简报面板已离场。
    expect(wrapper.find('.zhihu-title-candidates').exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'CreationBriefEditor' }).exists()).toBe(false)
  })
})

describe('顶栏形态 radiogroup（C2 保持语义）', () => {
  test('radiogroup 存在，回答默认选中；切换文章后 aria-checked 跟随', async () => {
    const wrapper = await mountView()
    await flushPromises()
    const group = wrapper.get('[data-test="zhihu-mode-toggle"]')
    expect(group.attributes('role')).toBe('radiogroup')
    expect(wrapper.get('[data-test="zhihu-mode-answer"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('[data-test="zhihu-mode-article"]').attributes('aria-checked')).toBe('false')
    await wrapper.get('[data-test="zhihu-mode-article"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="zhihu-mode-article"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('[data-test="zhihu-mode-answer"]').attributes('aria-checked')).toBe('false')
  })
})
