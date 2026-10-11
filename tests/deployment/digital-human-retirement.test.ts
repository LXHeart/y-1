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
  it('保留面登记：digital-human|digitalhuman（忽略大小写）恰为 35 处白名单，下划线迁移单独登记为 Flyway 保留史', () => {
    // 机器校验口径定案（收口审计 2026-10-11）：忽略大小写的 digital-human|digitalhuman 不匹配下划线
    // 命名，命中集恰为下列 35 处有意保留 = 任务书 34 处保留面 + PersonalDataErasureDigitalHumanIT
    // （e315e8ad 新增的销户链擦除 IT，验证的是保留下来的 V88/V89 表数据可擦除）。
    // ls-files -z 输出字面路径，规避 core.quotepath 对 docs/原型 的八进制转义。
    const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
    const retained = [
      // 退役契约锁定与示例夹具
      'contracts/digital-human.v1.json',
      'contracts/digital-human.v1.examples.json',
      // 渲染对比原型小样（2026-10-05，自包含素材与双字体许可）
      'docs/原型/digital-human-render-comparison.html',
      'docs/原型/digital-human-render-comparison/README.md',
      'docs/原型/digital-human-render-comparison/app.js',
      'docs/原型/digital-human-render-comparison/index.html',
      'docs/原型/digital-human-render-comparison/style.css',
      'docs/原型/digital-human-render-comparison/timing.js',
      'docs/原型/digital-human-render-comparison/assets/DISPLAY-LICENSE.txt',
      'docs/原型/digital-human-render-comparison/assets/INTER-LICENSE.txt',
      'docs/原型/digital-human-render-comparison/assets/display.woff2',
      'docs/原型/digital-human-render-comparison/assets/inter.woff2',
      'docs/原型/digital-human-render-comparison/assets/nailong.png',
      'docs/原型/digital-human-render-comparison/assets/portrait.webm',
      'docs/原型/digital-human-render-comparison/assets/source.json',
      'docs/原型/digital-human-render-comparison/assets/speech-zh.wav',
      // Java 侧保留测试：edge 路由封锁/SSE 透传、迁移升级兼容、销户链擦除
      'platform-java/services/edge-bff/src/test/java/com/grassland/edge/proxy/DigitalHumanRoutesTest.java',
      'platform-java/services/edge-bff/src/test/java/com/grassland/edge/proxy/DigitalHumanSseProxyIT.java',
      'platform-java/services/release-migrator/src/test/java/com/grassland/releasemigrator/DigitalHumanUpgradeIT.java',
      'platform-java/services/intelligence-service/src/test/java/com/grassland/intelligence/compliance/PersonalDataErasureDigitalHumanIT.java',
      // 契约机检门禁与治理台页签族（前端域未列入本次清理范围）
      'scripts/quality/check-digital-human-contracts.ts',
      'src/ops/admin/components/DigitalHumanConfigForm.vue',
      'src/ops/admin/components/DigitalHumanReconcilePanel.vue',
      'src/ops/admin/components/DigitalHumanSessionTable.vue',
      'src/ops/admin/composables/useDigitalHumanAdmin.test.ts',
      'src/ops/admin/composables/useDigitalHumanAdmin.ts',
      'src/ops/admin/tabs/AdminDigitalHumanPanel.test.ts',
      'src/ops/admin/tabs/AdminDigitalHumanPanel.vue',
      // 契约不变量测试、退役门禁本体、e2e 登录 helper、验收夹具
      'tests/contracts/digital-human.contract.test.ts',
      'tests/deployment/digital-human-retirement.test.ts',
      'tests/e2e/fixtures/digital-human.ts',
      'tests/fixtures/digital-human/performance-cases.json',
      'tests/fixtures/digital-human/privacy-manifest.json',
      'tests/fixtures/digital-human/release-evidence.schema.json',
      'tests/fixtures/digital-human/upgrade-cases.json',
    ]
    const matched = tracked.filter(file => /digital-human|digitalhuman/i.test(file))
    expect([...matched].sort()).toEqual([...retained].sort())
    // 下划线命名（digital_human）不纳入上述口径：V88/V89 是 Flyway 迁移史基线，
    // 供 DigitalHumanUpgradeIT 升级兼容与存量库校验和，登记为有意保留、禁止删除。
    expect(tracked.filter(file => /digital_human/.test(file))).toEqual([
      'platform-java/services/intelligence-service/src/main/resources/db/migration/V88__digital_human_core.sql',
      'platform-java/services/intelligence-service/src/main/resources/db/migration/V89__digital_human_media.sql',
    ])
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
