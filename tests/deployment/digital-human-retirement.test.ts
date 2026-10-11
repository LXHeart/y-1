import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('实时数字人客户端退役', () => {
  it('移除浏览器采集、连接和录制专用实现，保留服务端收尾契约', () => {
    expect(existsSync('src/views/digital-human')).toBe(false)
    expect(existsSync('src/composables/useDigitalHumanApi.ts')).toBe(false)
    expect(existsSync('contracts/digital-human.v1.json')).toBe(true)
  })
  it.each(['ci-e2e-105-all.sh', 'ci-e2e-105-s1.sh', 'verify-105-fix-2.sh'])('旧入口 %s 明确失败，不再自动起栈', name => {
    try { execFileSync('bash', [`scripts/acceptance/${name}`], { stdio: 'pipe' }); throw new Error('unexpected success') }
    catch (error) {
      expect((error as { status: number }).status).toBe(2)
      expect(String((error as { stderr: Buffer }).stderr)).toContain('已退役')
    }
  })
  it('清理登记：已收口各域的退役路径不再被 git 跟踪', () => {
    const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)
    const retired = [
      // 部署物料与 Python 服务域（8e95d148）：deploy/digital-human/ 与 platform-realtime/digital-human/ 整目录删除
      'deploy/digital-human/',
      'platform-realtime/digital-human/',
      // Java 包域（c9f59217）：intelligence digitalhuman 主包/测试包，及随唯一生产调用方退役的实时账本测试
      'platform-java/services/intelligence-service/src/main/java/com/grassland/intelligence/digitalhuman/',
      'platform-java/services/intelligence-service/src/test/java/com/grassland/intelligence/digitalhuman/',
      'platform-java/services/intelligence-service/src/test/java/com/grassland/intelligence/ai/run/AiRealtimePreparationTest.java',
      // e2e 域（53f19bb1）：生命周期/治理 spec 与 fix2 会话夹具
      'tests/e2e/digital-human-lifecycle.spec.ts',
      'tests/e2e/digital-human-governance.spec.ts',
      'tests/e2e/fixtures/digital-human-fix2.compose.yml',
      'tests/e2e/fixtures/digital-human-session-recovery.ts',
    ]
    const leaked = tracked.filter(file => retired.some(prefix => file === prefix || file.startsWith(prefix)))
    expect(leaked).toEqual([])
  })
  it('e2e 保留面登记：登录 helper 保留，退役语义断言与死导出不回潮', () => {
    // 保留面（53f19bb1 定论 + 审计修补）：digital-human.ts 仅作 AI 应用登录/探测 helper 保留；
    // openWorkbench 依赖已删除的 nav-digital-human/.dh-page，属死导出已移除。
    const helper = readFileSync('tests/e2e/fixtures/digital-human.ts', 'utf8')
    expect(helper).toContain('export async function loginOnAiApp')
    expect(helper).not.toContain('openWorkbench')
    expect(helper).not.toContain('nav-digital-human')
    // 共享入口 spec 断言退役重定向语义，不再引用已消失的 nav-digital-human testid。
    expect(readFileSync('tests/e2e/hypit-entrypoints.spec.ts', 'utf8')).not.toContain('nav-digital-human')
  })
  it('CI 不再调度被删除的实时客户端验收', () => {
    const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')
    expect(workflow).not.toContain('ci-e2e-105-all.sh')
    expect(workflow).not.toContain('dh-fake:')
  })
  it.each(['dh-runtime', 'dh-turn', 'dh-redis'])('资源入口拒绝启动退役服务 %s，且不触碰 Docker', service => {
    try {
      execFileSync(process.execPath, ['scripts/local-stack.mjs', 'compose', '-p', 'retired-probe', '-f', 'docker-compose.yml', '--', 'up', service], { stdio: 'pipe' })
      throw new Error('unexpected success')
    } catch (error) {
      expect(String((error as { stderr: Buffer }).stderr)).toContain('实时数字人已退役')
    }
  })

})
