# 草场 Grassland · 商家任务撮合 × AI 内容创作平台

[![CI](https://github.com/LXHeart/y-1/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/LXHeart/y-1/actions/workflows/ci.yml)

> 一句话：把「发任务 → 达人接单 → AI 生产内容 → 履约核验 → 双录账本结算」做成了一个可运行的多端系统。
> 3 个前端应用 · 6 个 Java 微服务 · 1,190+ 次提交 · 684 个 Java 测试类 · 334 个 Vitest 测试文件。

> **定位说明**：这是一个由个人开发者借助 AI 编程工具协助开发的**在建立项作品（半成品）**，用于展示真实工程实践与 AI 工程经验，不是生产上线产品。真实支付 / 存管 / 合规未接入，各项能力的验证边界见下方[能力状态矩阵](#能力状态矩阵)；文中所有数字均来自本仓库文件清点或已运行的检查。

<table>
<tr>
<td align="center" width="33%"><img src="docs/screenshots/home-dark.webp" alt="首页（暗色，历史截图）" width="100%"><br><sub>用户端首页（历史截图）</sub></td>
<td align="center" width="33%"><img src="docs/screenshots/ai-creation-dark.webp" alt="AI 文章创作（暗色，历史截图）" width="100%"><br><sub>AI 创作 · 文章（历史截图）</sub></td>
<td align="center" width="34%"><img src="docs/screenshots/image-creation-dark.webp" alt="AI 图片生成（暗色，历史截图）" width="100%"><br><sub>AI 创作 · 图片（历史截图）</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/screenshots/video-production-dark.webp" alt="视频制作（暗色，历史截图）" width="100%"><br><sub>视频制作（历史截图）</sub></td>
<td align="center"><img src="docs/screenshots/admin-dark.webp" alt="治理台管理后台（暗色，历史截图）" width="100%"><br><sub>治理台 · 管理后台（历史截图）</sub></td>
<td align="center"><img src="docs/screenshots/ops-console-dark.webp" alt="治理台运营处置（暗色，历史截图）" width="100%"><br><sub>治理台 · 运营处置（历史截图）</sub></td>
</tr>
</table>

<sub>截图来自原 `docs/测试/screenshots/` 历史归档（已压缩为 webp，原 165 张 PNG 已移出主干）；最新 `/xhs-studio`、`/zhihu-studio` 改版未重新截图，见 [截图说明](docs/screenshots/README.md)。</sub>

## 这个项目解决什么问题

商家需要找本地达人做推广，达人需要接单并交付内容，平台需要审核履约、记录资金并处理退款/申诉。草场把这条链路做成三个前端入口（用户端 `index.html`、AI 创作端 `ai.html`、治理台 `ops.html`）和六个 Java 服务；其中金额只走双录账本（已过账数据只追加冲正），AI 生成接入积分预留 / 结算 / 补偿与信封加密凭据管理。

## 最值得看的 4 件事

1. **Edge BFF 的 fail-closed 路由与 HMAC 身份断言**：未登记、方法不匹配或停用的路由由 Edge 直接 404；跨服务身份通过签名断言传递，浏览器不直连领域服务。入口：[UpstreamResolver.java](platform-java/services/edge-bff/src/main/java/com/grassland/edge/proxy/UpstreamResolver.java)、[PublicEdgeBoundaryFilter.java](platform-java/services/edge-bff/src/main/java/com/grassland/edge/security/PublicEdgeBoundaryFilter.java)、[IdentityAssertionSigner.java](platform-java/platform-identity-assertion/src/main/java/com/grassland/identity/assertion/IdentityAssertionSigner.java)。
2. **双录账本 + 幂等 + Temporal Saga 补偿**：金融写入只经 Finance Command；余额可由流水重建，任务预订/取消走工作流补偿。入口：[LedgerService.java](platform-java/services/finance-service/src/main/java/com/grassland/finance/ledger/LedgerService.java)、[ApplicationReservationWorkflowImpl.java](platform-java/services/marketplace-service/src/main/java/com/grassland/marketplace/workflow/saga/ApplicationReservationWorkflowImpl.java)。
3. **AI 执行环与凭据保护**：平台模型 / BYOK 凭据用信封加密保存，AI 调用关联积分预留、结算或补偿，并把执行过程通过 SSE 回传。入口：[AiExecutionService.java](platform-java/services/intelligence-service/src/main/java/com/grassland/intelligence/ai/run/AiExecutionService.java)、[BouncyCastleEnvelopeEncryption.java](platform-java/platform-crypto/src/main/java/com/grassland/crypto/BouncyCastleEnvelopeEncryption.java)。
4. **多平台创作台**：小红书（`/xhs-studio`）、知乎（`/zhihu-studio`）与通用文章（`/article`）共用创作链路，配套较完整的组件单测与契约测试；视频克隆业务线在代码里仍保留历史代号 `hypit`。入口：[XhsStudioView.vue](src/views/xhs-studio/XhsStudioView.vue)、[ZhihuStudioView.vue](src/views/zhihu-studio/ZhihuStudioView.vue)、[VideoCloneWorkbench.vue](src/views/video-clone/VideoCloneWorkbench.vue)。

## 架构

![草场系统架构图（C4 容器视角）](docs/架构/系统架构图.svg)

请求路径：浏览器 → Nginx（三入口静态托管 + `/api` 反代）→ Edge BFF（路由清单 / 身份断言 / 边界过滤）→ 领域服务（identity / marketplace / finance / intelligence / trust）→ PostgreSQL / Kafka / Temporal / MinIO；视频克隆的 Hypit 引擎通过独立 profile 接入。更多说明见 [项目架构详解](docs/架构/项目架构详解.md)。

**Edge 部署契约（fail-closed）**：Nginx 只把 `/api` 反代到 Edge BFF，部署时 `API_UPSTREAM` 保持为 `edge-bff:8080`；Edge 按路由清单转发，未登记、方法不匹配或开关关闭的请求直接返回 404，不回退到其他后端。部署与回滚命令见[生产发布与灾备运行手册](docs/运维/生产发布与灾备运行手册.md)。

## 能力状态矩阵

| 能力 | 状态 | 说明 |
|---|---|---|
| 任务 / 报名 / 履约 / 结算台账 | ✅ 本地可跑（需起 Compose 栈） | Sandbox PSP；双录账本、幂等与补偿有单测/契约测试；真实资金未接入 |
| AI 图文创作（文章 / 小红书 / 知乎） | ✅ 本地可跑（需配置模型） | 需在治理台「内容与 AI → AI 模型」配置平台模型或 BYOK；模型调用产生费用 |
| 图文工作台（公众号同步等） | ⚙️ 已实现，默认关闭 | 6 个开关默认关闭；真实公众号链路未验证 |
| 视频克隆（Hypit 引擎） | ⚙️ 契约 / 本地引擎路径已验证，live NOT_RUN | 默认 `--profile hypit` 关闭；第三方真实渲染未运行 |
| 实时数字人 | 🗑️ 已退役 | 服务端 410，仅保留历史规格与契约锁定 |
| 真实支付 / 存管 / 合规 | ❌ 不做（Sandbox 语义） | 受 D-01 门禁约束，仅为本地沙箱 |
| 本地可观测性 | ✅ Compose `observability` profile | Prometheus / Alertmanager / Grafana / Loki / Tempo；生产观测由外部平台承载 |
| 生产部署与灾备 | 📄 仅有手册与脚本，未演练 | 生产 overlay / 发布脚本在仓库，未做真实生产演练 |

## 3 分钟演示

演示入口与三条路径（AI 图文创作台 / 视频克隆 / 任务→资金闭环）见 **[DEMO.md](DEMO.md)**。

- 不装环境先看界面：直接打开静态设计原型 [AI Content Creation Hub](docs/原型/AI%20Content%20Creation%20Hub/index.html)（**设计原型，不是真实产品**）。
- 演示视频：**尚未录制**，本仓库不提供伪造链接。
- 本地完整栈需要 Docker Compose v2 + JDK 25；本次整理**未启动 Docker**，Docker 相关验证（Java IT / Testcontainers / E2E / Hypit live）记为 NOT_RUN。

## 快速开始

```bash
# 环境：Node.js 22.13+ 或 24 LTS、JDK 25、Docker Compose v2
npm ci
cp .env.example .env
cp .env.docker.example .env.docker   # 按模板补齐 SESSION_SECRET / IDENTITY_ASSERTION_KEY_* / CRYPTO_KEK_BASE64 等占位值
npm run typecheck && npm run lint && npm run test:unit   # 前端静态检查与单测（不需要 Docker）
npm run dev                                              # 纯前端预览；/api 代理到 localhost:8081，完整界面需后端
```

最小 Java 栈的构建、资源守卫、种子账号与排障步骤见 [本地启动与资源守卫](docs/架构/本地启动与资源守卫.md)。

## 工程数据

| 维度 | 实测清点 |
|---|---|
| 历史提交 | 1,190+ 次（保留演进历史；历史重写移除了 `.env.docker` 等敏感路径与历史大文件，重写前 1,219 次，剪掉 27 个只改动被移除路径的空提交，约 1,190 次） |
| Java 后端 | 6 个可部署服务 + 共享库；1,469 个 `src/main/java` 文件、180,069 行 |
| 前端 | 276 个 `.vue` + 250 个非测试 `.ts`，合计 104,626 行；3 个独立入口 |
| 测试 | Vitest 334 个测试文件、约 2,900 条用例；Java 684 个测试类（335 `*Test` + 349 `*IT`）；Playwright 27 个 spec × 3 引擎 |
| 门禁 | Vitest 覆盖率阈值 58%–76%；变更可执行行覆盖 ≥80%；Java JaCoCo 模块阈值 47%–91%；Spotless、`check-file-size`、契约检查、`docs:status`、`docs:links`、`security:secrets`、`npm audit` |
| CI | 8 个 job：node / java / e2e / image-security / hypit-contract / hypit-e2e / hypit-full-local / hypit-live |
| 数据库 | 单库 PostgreSQL，242 张表纳入数据库访问契约（`contracts/database-access.v1.csv`） |
| Edge 路由 | `edge-bff/application.yml` 约 226 个 `EDGE_ROUTE_*` 开关，`docker-compose.yml` 中 174 个旗标 |

## 文档地图

- [文档总索引](docs/README.md) — 产品、架构、ADR、运维、测试与审查入口
- [项目架构详解](docs/架构/项目架构详解.md) — 六服务、共享库、数据库例外、事件/工作流、认证和部署
- [工程自审一页纸](docs/架构/工程自审一页纸.md) — 141 条自审发现的收口情况、未做项与诚实边界
- [ADR 索引](docs/adr/README.md) — D-01–D-18 的关键取舍
- [设计规范](DESIGN.md) · [治理台设计规范](src/ops/DESIGN.md)
- [自动化测试说明](tests/README.md) — 测试分层、浏览器矩阵与运行前置条件

## License / 致谢

- 本项目自研代码与文档采用 [MIT License](LICENSE)。
- `platform-hypit/upstream/` 为冻结的第三方源码（Hypit，基于 Apache-2.0 的修改版许可，附附加条件），原始许可保留在 [platform-hypit/upstream/LICENSE](platform-hypit/upstream/LICENSE)，文件完整性由 `platform-hypit/upstream-manifest.json` 校验。
- 其余前端框架与依赖的许可证见各自包声明；AI 辅助开发过程材料（`CLAUDE.md`、`AGENTS.md`、审查记录）保留在仓库中供参考。
