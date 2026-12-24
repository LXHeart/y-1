import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // 编译 .vue SFC；部署与工具契约测试继续使用 Node 环境。
  plugins: [vue()],
  // 不依赖宿主机 localhost DNS/hosts；CI 与受限开发环境都直接绑定 IPv4 loopback。
  server: { host: '127.0.0.1' },
  test: {
    // 默认 node；需要 DOM 的组件测试在文件顶部单独声明 happy-dom。
    // 需要 DOM 的组件测试在文件顶部用 `// @vitest-environment happy-dom` 单独声明，
    // 避免给几百个纯逻辑测试无谓地套一层 DOM。
    environment: 'node',
    environmentOptions: { happyDOM: { url: 'http://127.0.0.1:3000' } },
    setupFiles: ['./tests/setup-env.ts'],
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary', 'json', 'html'],
      include: ['src/**/*.ts', 'src/**/*.vue'],
      exclude: ['**/*.test.ts'],
      thresholds: {
        // Node 后端退役后基线只统计前端源码；新增/修改代码仍要求 >=80%。
        // 2026-12-24 依赖安全升级：Vitest 5 / @vitest/coverage-v8 5 改用 AST 感知的
        // ast-v8-to-istanbul 映射，旧 v8-to-istanbul 口径的阈值不再可比。
        // 同基线（cb6483b0）实测：
        //   旧引擎 statements/branches/functions/lines = 86.27 / 80.96 / 68.82 / 86.27
        //   新引擎 statements/branches/functions/lines = 76.73 / 69.71 / 71.36 / 80.11
        // 按原约定留 2-3 点 CI 波动余量重校为 74 / 66 / 58 / 77（functions 沿用原阈值未下调）。
        statements: 74,
        branches: 66,
        functions: 58,
        lines: 77,
      },
    },
  },
})
