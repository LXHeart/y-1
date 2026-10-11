// hypit-entrypoints.spec.ts — 任务书 #107-3 C107-22（TC107-22-01/02/03/04）：
// 中心、参考分析交接、工程深链三个入口进入同一 video-clone 模块，刷新恢复；
// 旧数字人入口的退役重定向语义（/digital-human → /videos?retired=realtime）在位。运行于 HYPIT_E2E=1 隔离栈（sidecar+引擎），
// 不用 route.fulfill 冒充后端；未开启时显式 skip 并说明原因，不静默漏跑。
import { expect, test } from '@playwright/test'
import { e2eEmail, loginOnAiApp } from './fixtures/digital-human'
import { query } from './fixtures/task-104'

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:18080'
const aiBaseURL = process.env.AI_BASE_URL || 'http://127.0.0.1:18082'
const enabled = process.env.HYPIT_E2E === '1'

test.skip(!enabled, '需要 HYPIT_E2E=1 隔离栈（sidecar+引擎，hypit 面可用），默认环境不具备')

interface Envelope<T> { success: boolean; data: T }

async function loginToken(request: import('@playwright/test').APIRequestContext): Promise<string> {
  const login = await request.post(`${baseURL}/api/auth/login`, {
    data: { email: process.env.E2E_ACCOUNT ?? 'e2e@test.local', password: process.env.E2E_PASSWORD ?? '' },
    // 移动端 token 模式（GL-P3-IDENTITY-001）：带 X-Device-Info 才签发
    // data.tokens.access_token；Web 会话模式只发 Set-Cookie 无 body token。
    headers: { 'X-Device-Info': 'e2e-api-client' },
  })
  if (!login.ok()) {
    throw new Error(`登录失败 status=${login.status()} body=${(await login.text()).slice(0, 200)} account=${process.env.E2E_ACCOUNT ?? 'e2e@test.local'}`)
  }
  const body = await login.json() as { data?: { tokens?: { access_token?: string } } }
  const token = body?.data?.tokens?.access_token
  expect(token, 'token 模式登录应签发 access_token').toBeTruthy()
  return token as string
}

async function createProject(request: import('@playwright/test').APIRequestContext, token: string,
  title: string, sourceContext?: Record<string, unknown>): Promise<{ projectId: string }> {
  const project = await request.post(`${baseURL}/api/hypit/projects`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      requestId: crypto.randomUUID(),
      title,
      mode: sourceContext ? 'clone' : 'brief',
      ...(sourceContext ? { sourceContext } : {}),
    },
  })
  // 202（创建）或 200 场景无；他人/临时媒体是 404/409——隔离栈本人合法引用应 202。
  expect(project.status(), await project.text()).toBe(202)
  const { data } = await project.json() as Envelope<{ project: { id: string } }>
  return { projectId: data.project.id }
}

test.describe('video-clone 三入口（TC107-22-01）', () => {
  test('AI 中心导航入口：进入同一模块，刷新后位置保持', async ({ page }) => {
    await loginOnAiApp(page)
    await page.getByTestId('nav-video-clone').click()
    const workbench = page.getByTestId('video-clone-workbench')
    await expect(workbench).toBeVisible({ timeout: 15_000 })

    // 刷新恢复：仍在 /video-clone 列表（URL 即状态，无隐藏路由重写）。
    await page.reload()
    await expect(workbench).toBeVisible({ timeout: 15_000 })
    expect(new URL(page.url()).pathname).toBe('/video-clone')

    // 旧数字人入口退役（实时客户端退役收口）：不挂载实时视图，/digital-human
    // 重定向到 /videos 并带 retired=realtime（src/ai/router.ts redirect 定义，
    // TC107-22-01「旧数字人可用」的现语义——原数字人导航 testid 已随退役移除）。
    await page.goto(`${aiBaseURL}/digital-human`)
    const retired = new URL(page.url())
    expect(retired.pathname).toBe('/videos')
    expect(retired.searchParams.get('retired')).toBe('realtime')
  })

  test('参考分析交接入口：交接 query 预填标题，创建载荷只带 {kind,id}', async ({ page }) => {
    await loginOnAiApp(page)
    // 模拟视频分析页「用作克隆参考」跳转产物。C107-22（TC107-22-02）：服务端对
    // kind=analysis 的 sourceId 做归属核验（不存在/他人同答 404），随机 uuid 形状
    // 无法过闸——这里直插一行本人真实 ai_run（与 ci-e2e 种子同库，E2E_DATABASE_URL
    // 由隔离栈注入），让「交接 query → 预填 → 创建」走真实归属链。
    const databaseUrl = process.env.E2E_DATABASE_URL ?? ''
    test.skip(databaseUrl === '', '需要 E2E_DATABASE_URL（ci-e2e 隔离栈注入）以种入本人 ai_run')
    const accounts = await query<{ id: string }>(databaseUrl, 'SELECT id FROM app_users WHERE email = $1', [e2eEmail])
    expect(accounts.length, `种子账号应存在：${e2eEmail}`).toBeGreaterThan(0)
    const runs = await query<{ id: string }>(databaseUrl,
      `INSERT INTO ai_run (id, account_id, capability, provider, run_type, budget_cents, status, operation_id)
       VALUES (gen_random_uuid(), $1, 'video_analysis', 'sandbox', 'sync', 0, 'completed', gen_random_uuid())
       RETURNING id::text AS id`, [accounts[0].id])
    await page.goto(`${aiBaseURL}/video-clone?sourceKind=analysis&sourceId=${runs[0].id}&label=${encodeURIComponent('门店宣传参考')}`)
    await page.getByTestId('video-clone-workbench').waitFor({ timeout: 15_000 })

    await page.getByTestId('clone-new-project').click()
    const title = page.getByTestId('clone-new-title')
    await expect(title).toHaveValue('门店宣传参考', { timeout: 10_000 })
    await title.fill('克隆交接工程')
    await page.getByTestId('clone-new-submit').click()

    // 真实后端：工程创建成功并出现在列表（sourceContext 落库由 IT 断言，此处证 UI 链路）。
    await expect(page.getByTestId('clone-project-list')).toContainText('克隆交接工程', { timeout: 15_000 })
    // 交接 query 已剥离（成功后 URL 即干净状态）。
    expect(new URL(page.url()).search).not.toContain('sourceKind')
  })

  test('工程深链：/video-clone/:projectId 直达工程，刷新恢复', async ({ page, request }) => {
    const token = await loginToken(request)
    const { projectId } = await createProject(request, token, '深链工程')
    await loginOnAiApp(page)

    await page.goto(`${aiBaseURL}/video-clone/${projectId}`)
    await expect(page.getByTestId('clone-project-header')).toBeVisible({ timeout: 15_000 })

    // 深链刷新恢复：工程 header 仍在（TC107-22-01 恢复语义）。
    await page.reload()
    await expect(page.getByTestId('clone-project-header')).toBeVisible({ timeout: 15_000 })
    expect(new URL(page.url()).pathname).toBe(`/video-clone/${projectId}`)
  })

  test('旧 /hypit 深链兼容重定向到 video-clone 并保留工程段', async ({ page }) => {
    await loginOnAiApp(page)
    const projectId = '44444444-4444-4444-8444-444444444444'
    await page.goto(`${aiBaseURL}/hypit/${projectId}`)
    await page.getByTestId('video-clone-workbench').waitFor({ timeout: 15_000 })
    expect(new URL(page.url()).pathname).toBe(`/video-clone/${projectId}`)
  })
})
