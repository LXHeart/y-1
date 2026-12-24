# 演示指南（DEMO）

这份文档回答一个问题：**不读代码，怎样在 3 分钟内看到这个项目的价值与边界。** 三条演示路径都写明了"点哪里 / 看什么 / 讲什么"，以及哪些部分本轮没有实跑验证。

> 诚实声明：整理本仓库时**没有启动 Docker Desktop / Docker daemon 或后端服务**（Java IT、Testcontainers、Playwright E2E、Hypit live 均为 NOT_RUN）。下面涉及真实页面的步骤依据路由、组件与既有测试整理；你在本地按 [本地启动与资源守卫](docs/架构/本地启动与资源守卫.md) 启动最小栈后可照着走一遍。演示视频**尚未录制**。

## 0. 不装环境先看什么

| 看什么 | 路径 | 说明 |
|---|---|---|
| 静态设计原型 | [AI Content Creation Hub](docs/原型/AI%20Content%20Creation%20Hub/index.html) | 单文件 HTML，可直接双击打开；**只是设计原型，不是可交互的真实产品**；包含 9 个平台子页面入口 |
| 首页截图 | [docs/screenshots/](docs/screenshots/README.md) | 6 张历史界面截图（webp），来自已移出主干的 165 张旧归档，不代表最新 xhs/zhihu 创作台 |
| 架构图 | [docs/架构/系统架构图.svg](docs/架构/系统架构图.svg) | C4 容器视角：三入口 → Nginx → Edge BFF → 五领域服务 → PostgreSQL/Kafka/Temporal/MinIO |
| 工程自审 | [docs/架构/工程自审一页纸.md](docs/架构/工程自审一页纸.md) | 141 条自审发现、已关闭项、剩余债务与未验证边界 |

## 1. 路径一：AI 图文创作台（约 60 秒）

**入口**：`ai.html` 应用的 `/xhs-studio`（小红书）、`/zhihu-studio`（知乎）或 `/article`（通用文章）。对应源码：[XhsStudioView.vue](src/views/xhs-studio/XhsStudioView.vue)、[ZhihuStudioView.vue](src/views/zhihu-studio/ZhihuStudioView.vue)。

**操作步骤**

1. 在「AI 与治理」或治理台「内容与 AI → AI 模型」确认已配置平台模型或 BYOK（**不配置模型只能看界面，无法真实生成**）。
2. 进入 `/xhs-studio`：选平台与创作来源 → 填主题/素材 → 生成标题候选与正文 → 看右侧手机预览。
3. 进入 `/zhihu-studio`：同一条创作链路的不同平台壳，观察步骤条、侧栏配置与发布/导出面板的差异。
4. 指出合规检查（`XhsCompliancePanel`）、证明清单（`XhsProofChecklist`）、图片顺序、剪贴板等组件的单测覆盖。

**讲什么**

- 一个创作引擎、多个平台壳：路由层由 `src/ai/router.ts` 统一收口，旧 `/article?platform=…` 深链会重定向到新创作台。
- 状态分层：URL 同步 / 业务取数 composable / 子组件拆分；草稿恢复与自动保存在共享工作区能力里。
- 边界：图文工作台 #101 的公众号同步等 6 个开关**默认关闭**，真实公众号链路未验证；模型调用会产生费用。

## 2. 路径二：视频克隆工作台（约 45 秒）

**入口**：`ai.html` 应用的 `/video-clone`（旧 `/hypit` 深链兼容重定向）。对应源码：[VideoCloneWorkbench.vue](src/views/video-clone/VideoCloneWorkbench.vue) 与 `platform-hypit/`。

**操作步骤**

1. 打开 `/video-clone` 看项目列表与新建入口（列表/详情共用同一模块）。
2. 说明引擎结构：`platform-hypit/patches/` 保存补丁与 `manifest.json`，`platform-hypit/upstream/` 是冻结的上游源码（`upstream-manifest.json` 校验完整性），Node broker 负责工程/构建/变体任务编排。
3. 诚实说明：Hypit live 第三方渲染 **NOT_RUN**，默认 `--profile hypit` 关闭；没有本地引擎环境时只展示架构与契约测试，不假装能渲染。

**讲什么**

- 历史代号 `hypit` 与产品路由 `video-clone` 的对应关系（改名成本高，保留兼容别名）。
- 为什么 vendor 上游源码并冻结哈希：可复现构建 + 补丁可回放；代价是仓库体积增加（约 23.5 MB 跟踪文件）。

## 3. 路径三：任务 → 接单 / 履约 → 结算资金闭环（约 60 秒）

**入口**：用户端 `index.html`（`/grassland` 商家工作台） + 治理台 `ops.html`（`/admin` 财务对账 / 任务审核）。

**操作步骤**

1. 用商家账号在用户端发布推广任务（选择门店/品类/佣金/名额）。
2. 用推荐官账号浏览任务并报名/接单，商家确认后进入履约；提交内容后由平台审核。
3. 在治理台「财务对账」查看账本流水：任务预订冻结、结算入账、取消/退款冲正；说明所有金额写入都经 Finance Command，已过账数据只追加冲正，余额可由流水重建。
4. 对应源码：[LedgerService.java](platform-java/services/finance-service/src/main/java/com/grassland/finance/ledger/LedgerService.java)、[ApplicationReservationWorkflowImpl.java](platform-java/services/marketplace-service/src/main/java/com/grassland/marketplace/workflow/saga/ApplicationReservationWorkflowImpl.java)。

**种子账号**

- `scripts/e2e-seed.ts` 可幂等创建商家/客服/管理员/审判官与资金账户（默认口令 `test-password-2026`，**仅本地测试环境使用**）。需要本地数据库与后端栈已启动后执行：`npm run e2e:seed`（依赖 `DATABASE_URL`）。
- 提醒：真实支付/存管/合规**不做**，资金链为 Sandbox PSP 语义。

## 4. 3 分钟演示分镜（面试时照着讲）

| 时间 | 内容 | 关键一句 |
|---|---|---|
| 0:00–0:25 | 一句话定位 + 能力状态矩阵 | 「这是 AI 协助开发的在建立项作品，三入口、六服务；我先说清楚哪些已验证、哪些没验证。」 |
| 0:25–0:55 | 架构图 + 请求路径 | 「浏览器 → Nginx → Edge BFF；路由清单 fail-closed，跨服务走 HMAC 身份断言。」 |
| 0:55–1:45 | 路径一：AI 图文创作台 | 「一个创作链路支持小红书/知乎/文章，组件测试覆盖状态与交互。」 |
| 1:45–2:25 | 路径三：任务到资金闭环（或路径二视频克隆） | 「金额只走双录账本与 Temporal Saga，可回放、可冲正。」 |
| 2:25–2:55 | 工程数据与自审 | 「1,190+ 提交、684 个 Java 测试类、契约门禁；141 条自审问题怎样闭环与留下哪些债。」 |
| 2:55–3:00 | 边界与下一步 | 「真实支付、公众号、Hypit live 未验证；我不会把它们说成已上线。」 |

## 5. 面试前自检

- 启动最小栈并确认 8080 / 8081 / 8084 可访问；不要在屏幕共享时打开仓库根目录的 `.env*` 文件（历史泄露的密钥已从 Git 历史清理并需轮换）。
- 若现场网络或 Docker 不可用，直接展示 [静态原型](docs/原型/AI%20Content%20Creation%20Hub/index.html) + 截图 + 架构图 + 本页，不要临场声称「能跑」。
- 所有"已验证"的说法只引用本仓库中可复现的命令结果；Docker 相关项本轮标记为 NOT_RUN。
