# 知乎自动化写稿（只存草稿）· 调研报告

> 项目：AI Content Creation Hub / zhihu 平台接入
> 调研日期：2026-10-11
> 调研方式：源码审计 + 第三方实测记录交叉验证 + 无凭证路由探测 + **在真实账号上用 computer_use 驱动 Edge 实跑**
> 目标：自动化写入知乎「回答」和「文章」，**只落草稿箱，绝不发布**

---

## 0. 一句话结论

**能做，且不需要逆向任何反爬签名。** 知乎的写接口只认 `cookie` + `x-xsrftoken`；草稿接口原生存在；但**两个编辑器都没有「保存草稿」按钮**——正确姿势是「只管打字，别碰发布」，知乎会自己自动存草稿。

---

## 1. 核心结论

### 1.1 写接口不需要反爬签名

| Header | 必需 | 来源 |
|---|---|---|
| `cookie` | ✅ | `_xsrf` / `z_c0` / `d_c0` / `_zap` / `b-cs` |
| `x-xsrftoken` | ✅ | **直接从 cookie 里的 `_xsrf` 取** |
| `x-requested-with: fetch` | 建议 | 网页端自己就带 |
| `x-zse-96` / `x-zse-93` / `x-zst-81` | ❌ **不需要** | 实测去掉仍 200 |

证据：带假 ID 打真实写接口，得到的是 422/400/404 这类**业务错误**，而不是签名类 403。

> 反过来，**读接口带签名校验**。所以自动化只做「写 + 草稿回读」，别指望纯 HTTP 读文章/搜索/评论——那条路必须起浏览器。

### 1.2 草稿接口表

| 目标 | 接口 | 是否发布 | 本次实现 |
|---|---|---|---|
| 回答草稿 | `POST\|PUT /api/v4/questions/{qid}/draft` | 否 | ✅ |
| 文章草稿 | `POST /api/articles/drafts` → `PATCH /api/articles/{id}/draft` | 否 | ✅ |
| 草稿计数 | `GET /api/v4/answer-drafts/count` | — | ✅ |
| 草稿回读 | `GET /api/v4/questions/{qid}/draft?include=question,schedule` | — | ✅ |
| ~~发布回答~~ | `POST /api/v4/content/publish` | **是** | ❌ **故意不实现** |
| ~~发布文章~~ | `PUT /api/articles/{id}/publish` | **是** | ❌ **故意不实现** |

### 1.3 ⚠️ 一个必须知道的反面结论

网上流传最广的 `ldXiao/VSCode-Zhihu` MCP server，它的 `publish_answer` **调错了端点**。

它调的是：

```
POST /api/v4/questions/{qid}/answers      ← 它以为这是发布口
```

而实测记录明确写着：该路由**恒返回 422 UnprocessableError**，「路由存在但不是发布口」。真正的发布口是：

```
POST /api/v4/content/publish
  {"action": "answer",
   "data": {"hybrid": {"html": ...},
            "extra_info": {"question_id": ..., "pc_business_params": "<二次编码的 JSON>"}, ...}}
```

我读了该仓库 `src/core/api.ts` 源码确认（`publishAnswer()` → `${QuestionAPI}/${questionId}/answers`）。**它的 `publish_answer` 工具大概率从未成功过。**

它的**草稿**实现（`POST /api/articles/drafts` + `PATCH`）与我的实测一致，可以参考。

---

## 2. 证据链

### 2.1 路由存在性：无凭证探测法

用一个假 cookie 打过去，只看路由是否存在，**零写入**：

| 请求 | 结果 |
|---|---|
| `POST /api/v4/questions/123456789/draft` | **401** `AuthenticationInvalidRequest` / `ERR_TICKET_NOT_EXIST` |
| `GET /api/v4/answer-drafts/count` | **401** 同上 |
| `POST https://zhuanlan.zhihu.com/api/articles/drafts` | **401** 同上 |
| `POST /api/v4/__no_such_route__/draft`（对照组） | **404** `404: Not Found` |

真实路由全部撞上**鉴权墙**，对照组撞上**路由墙**，响应形态完全不同 → 路由确实存在，且只被登录态拦。

> **这个探测法可复用**：以后判断「文档/教程说的端点是不是真的」，比翻源码可靠。

### 2.2 请求体

**回答草稿**

```
POST|PUT  /api/v4/questions/{qid}/draft
         {"content": "<html>", "delta_time": 0, "draft_type": "normal"}
GET     /api/v4/questions/{qid}/draft?include=question,schedule
DELETE  /api/v4/questions/{qid}/draft          → {"success": true}，删后 GET 返回 {}
GET     /api/v4/answer-drafts/count            → {"count": N, "scheduled_count": M}
GET     /api/v4/draft-histories?object_type=question&object_id={qid}
```

**文章草稿**（两个独立来源一致）

```
POST   https://zhuanlan.zhihu.com/api/articles/drafts      {"title": "...", "delta_time": 0}
PATCH  https://zhuanlan.zhihu.com/api/articles/{id}/draft  {"title": "...", "content": "<html>"}
```

### 2.3 真实账号实跑结果

用 computer_use 在已登录 Edge（账号：小明哈哈哈）上跑通，两篇均已回读确认：

| 类型 | 标题 / 摘要 | 草稿箱回读 |
|---|---|---|
| 文章草稿 | 【测试草稿】知乎自动化写稿流程验证 | ✅ 编辑于 N 分钟前 |
| 回答草稿 | 挂在「目前的ai编程工具哪个效果好一些，cursor，claude，codex等?」 | ✅ 编辑于 N 分钟前 |

草稿箱计数 5 → 6（回答草稿 2、文章草稿 4）。**发布按钮全程零点击。**

---

## 3. 三条路线

| 路线 | 怎么做 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|
| **A. 驱动已登录浏览器** | 在登录态的 Edge 里开编辑器、打字、不点发布 | 零凭证处理；路径与真人完全一致；风控风险最低 | 一次一篇；字数多时打字慢 | ✅ **默认推荐** |
| **B. 纯 HTTP + Cookie** | F12 复制 Cookie 头，脚本直调草稿接口 | 不碰浏览器；Markdown 直接灌；可批量 | Cookie 过期要重贴（几周一次） | ✅ 推荐做批量 |
| **C. Playwright 独立 profile** | 另起浏览器目录，手机扫码登录一次 | 登录态独立、可长期保存、可无人值守 | 要重新扫码；等于多一个登录态 | 长期批量场景 |

---

## 4. 路线 A 详解：GUI 自动存草稿

### 4.1 核心机制：没有保存按钮，靠自动保存

**文章编辑器** `zhuanlan.zhihu.com/write`
- 底部：`发布设置 | 字数 | Markdown 语法输入 | 刚刚·草稿 | 预览 |` + **蓝色「发布」主按钮**
- **没有保存草稿按钮**
- 但**一敲字就自动存草稿**：标题一输入，URL 立刻从 `/write` 变成 `/p/{draft_id}/edit`，草稿 id 当场分配

**回答编辑器**（问题页点「写回答」）
- 底部只有「发布回答」，**同样没有保存草稿按钮**
- 靠自动保存，指示器显示 `刚刚 · 草稿 ✓`
- 写完后按钮变成「编辑回答」，说明草稿已存在

> ⚠️ 网上部分 skill 文档写「点保存草稿按钮」——**这个按钮不存在**，别去找。

### 4.2 正确操作序列

1. `zhuanlan.zhihu.com/write` → 填标题 → 填正文 → **停手**
2. 问题页 → 点「写回答」→ 填正文 → **停手**
3. 看到 `刚刚 · 草稿` 即完成
4. **永远不要点蓝色「发布」/「发布回答」**

### 4.3 草稿箱位置

```
https://www.zhihu.com/creator/manage/creation/draft
```

顶层 tab：`全部 | 回答 | 想法 | 提问 | 文章 | 视频 | 播客 | 专栏 | 草稿箱(N)`
草稿箱下再分：`回答草稿 / 文章草稿 / 想法草稿 / 视频草稿`

> 猜 `/creator/content/draft` 会 **404**。路径是 `/creator/manage/creation/draft`。

**列表呈现差异**：回答草稿条目显示的是**正文摘要**（回答没有独立标题），文章草稿显示「标题 + 摘要 + 编辑于 N 分钟前」。

### 4.4 computer_use 驱动 Edge 的实操坑

| 现象 | 原因 / 解法 |
|---|---|
| `Background input refused (same_pid_keyboard_ambiguity)` | Edge 同进程 10+ 窗口，进程级键盘无法定向。**所有输入必须 `delivery_mode:"foreground"`**，先 `computer_app_activate` |
| `computer_window_set_frame` 回执说没生效，但重新 list 就已变 | **回执延迟**，别重发。重新 `computer_window_list` 看真实 bounds |
| 点「写回答」跳新标签页并报「无法打开此页 / 错误代码 5」 | 知乎对导航时序敏感。点刷新恢复，**不要重复点击** |
| `Cmd+T` / 点地址栏 AXPress 无效 | 改用 `computer_app_launch` 带 URL 导航，最稳 |
| Edge 常驻 200×150 的 PWA 迷你窗口，拒绝 resize | 先 `computer_window_list` 按标题挑目标窗口，`set_frame` 拉大；**必须先 `computer_app_activate`**，否则会被自动折叠回去 |
| 创作中心首页有「知乎科技 AI研究者报到」弹窗挡路 | 先点右上角 × |
| `computer_app_state(query=...)` 常常零匹配 | Edge AX 树 ~1800 节点，2000 上限在语义过滤**之前**就触发。配合 `include_screenshot:true`，**别把零匹配当「不存在」** |

---

## 5. 路线 B 详解：Cookie 获取（最大的坑）

### 5.1 控制台捷径实测无效

控制台执行 `document.cookie.includes('z_c0=')` → 实测返回 **`false`**。

**`z_c0` 确实是 httpOnly，JS 永远读不到。** 所以 `copy(document.cookie)` 拿到的 Cookie 必然不完整 → 401。这条路彻底放弃。

### 5.2 必须从「请求标头」拿

**不是 `Set-Cookie`。** `Set-Cookie` 在「响应标头」里，是服务器发给你的；你要的是「请求标头」里的 `cookie:`。

位置：`F12 → Network → 点开请求 → Headers → **请求标头 / Request Headers** 区块`

### 5.3 ⚠️ 关键：不是每条请求都带 Cookie

这是最容易卡住的地方。实测在知乎专栏文章页上，351 条请求中：

| 请求类型 | 带登录 Cookie？ | 说明 |
|---|---|---|
| `blob:https://zhuanlan.zhihu.com/...` | ❌ | 显示「临时标题」，没有普通 URL，**不带 Cookie** |
| `zhihu-web-analytics.zhihu.com` | ❌ | 跨域埋点，只带 BEC |
| `www.zhihu.com/api/commercial_api/banners_v3` | ❌ | 广告/商业接口，知乎**故意剥掉 Cookie** |
| `https://118.89.x.x/resolv?...` | ❌ | 裸 IP 跨域 |
| **`zhuanlan.zhihu.com/api/v4/search/preset_words`** | ✅ | 真正的同域 v4 接口，**带全部 9 个 Cookie** |

**筛选条件**：在筛选器框输入

```
domain:zhihu.com
```

类型筛选选 **全部**（不要选「文档」——DevTools 打开前的主文档请求不在日志里，会筛出 0 条）。

### 5.4 拿到的 Cookie 内容

上面那条 `preset_words` 请求带了 9 个 Cookie：

| 名称 | 大小 | HttpOnly |
|---|---|---|
| `_zse_ck` | 269 | |
| `_xsrf` | 41（会话） | |
| `_zap` | 40 | |
| `BEC` | 35 | |
| `captcha_session_v2` | 216 | ✓ |
| `captcha_ticket_v2` | 855 | ✓ |
| `d_c0` | 51 | |
| `SESSIONID` | 52（会话） | |
| **`z_c0`** | **191** | **✓** |

验证标准：**必须同时有 `_xsrf=` 和 `z_c0=`**。缺任一 → 401。

### 5.5 复制方式

两种都可以：

- **明细视图**：右侧详情区 →「Cookie」标签页 → 列出这次请求带的所有 Cookie（含截断值，适合确认字段是否齐全）
- **整条字符串**：右侧「标头」标签页 → 滚到 `Cookie` 行 → 右键值 → **「复制值」**

### 5.6 落盘

```bash
umask 077 && printf '%s' "$(pbpaste)" > ~/.zhihu_cookie
python3 zhihu_draft.py --cookie-file ~/.zhihu_cookie whoami
```

`whoami` 输出自己的 id/name = Cookie 有效。

> **不要用 `--cookie` 命令行参数**，会进 shell history。

---

## 6. 工具：`zhihu_draft.py`

纯 Python 3 标准库，无第三方依赖。**源码中不存在任何发布端点**——不是靠开关关掉，是根本没有那段代码。

### 6.1 命令

```bash
# 渲染器自测，不联网
python3 zhihu_draft.py self-test

# 验证登录态
python3 zhihu_draft.py --cookie-file ~/.zhihu_cookie whoami

# Markdown → 回答草稿
python3 zhihu_draft.py --cookie-file ~/.zhihu_cookie --gap 60 \
        answer-draft https://www.zhihu.com/question/1234567890 answer.md

# Markdown → 文章草稿
python3 zhihu_draft.py --cookie-file ~/.zhihu_cookie --gap 60 \
        article-draft article.md

# 回答草稿计数
python3 zhihu_draft.py --cookie-file ~/.zhihu_cookie draft-count
```

`--mode`（仅回答草稿）：`auto`（默认，有草稿则更新、没有则新建）/ `create` / `update`
`--gap`：写操作前等待秒数，批量场景建议 60

### 6.2 输入格式

标题取自 frontmatter `title:` 或正文第一个 `# H1`：

```markdown
---
title: 我的文章标题
---

正文，**加粗**、`代码`、[链接](https://zhihu.com) 都支持。
```

支持：标题 1-6 级、加粗/斜体/删除线、行内代码块、围栏代码块（带语言）、有序/无序列表、引用、分割线、图片、链接。
**不支持表格**（会退化为普通段落）。

### 6.3 自带回读校验

- 回答草稿 → `GET /api/v4/questions/{qid}/draft` 打印 content 长度
- 文章草稿 → 打印 `draft_id` 和编辑页 URL

---

## 7. 合规边界

知乎《用户协议》「二、使用规则」第 9.a 条：

> 使用未经知乎授权或许可的任何插件、外挂、系统或第三方工具对知乎服务的正常运行进行干扰……**包括但不限于使用任何自动化程序、软件或类似工具接入知乎，收集或处理其中信息、内容**

限定语是「**除非法律允许或者经知乎事先书面许可**」——唯一合法出口是书面许可，所有开源发布工具均不在许可内。同条款另保留「不预先通知终止服务」与永久封禁权。

另一条：AI 生成的非真实信息，知乎要求「**应当以显著方式予以标识**」，否则可加标识、限流、封禁。

### 风险分级（低 → 高）

| 做法 | 档位 |
|---|---|
| 只生成 Markdown，人工复制粘贴到编辑器 | ✅ 不违规 |
| **脚本/自动化只写草稿，人工核对后自己点发布** | ⚠️ 边缘（**本方案所在档位**） |
| 脚本全自动发布 | ❌ 直接命中 9.a |
| 批量多号 / 无人值守定时刷 | ❌❌ 叠加封禁风险 |

### 硬约束

- 代码里没有任何发布函数
- 默认限频保守；批量场景 `--gap 60`，参考社区实测「每小时 ≤3 次写操作」
- 不做点赞/关注/刷量等社交写操作
- 测试正文用中性内容，别写「接口测试/稍后删除」，会被判违规或被举报
- **只写自己的账号、写自己的内容、人工过目后再发**；不采集他人信息、不做批量矩阵

---

## 8. 已知坑清单

1. **回答不能靠「先发后删」模拟草稿** —— 发布口一调出就是公开的，撤回还会给对方推送通知。必须走 `/questions/{qid}/draft`。
2. **同一问题只能回答一次** —— 已有草稿时 `--mode auto` 走 PUT 更新，不会建第二篇。
3. **知乎编辑器不认 Markdown** —— 直接粘 Markdown 会显示原始星号。本工具在服务端转 HTML；GUI 路线则可开编辑器的「Markdown 语法输入」开关。
4. **读接口带签名** —— 自动化只做写 + 草稿回读。
5. **Cookie 会过期** —— 报 `ERR_TICKET_NOT_EXIST` 或 `whoami` 返回 null 就是该重贴了。
6. **别在命令行传 `--cookie`** —— 进 shell history，用 `--cookie-file`。
7. **cookie 名不是 `z_c0` 而是 `_z_c0`** —— Cookie 列表里显示的键名带前导下划线，直接整条复制即可，不要手工拼。

---

## 9. 当前状态与待办

### 已验证 ✅

- [x] 三个草稿路由存在性（无凭证探测）
- [x] GUI 路线跑通文章草稿（真实账号，回读确认）
- [x] GUI 路线跑通回答草稿（真实账号，回读确认）
- [x] 草稿箱路径与列表结构
- [x] `z_c0` httpOnly 实证（控制台返回 false）
- [x] 哪些请求带 Cookie / 哪些不带（逐类实测）
- [x] Markdown 渲染器 12 项自测
- [x] 发布回答端点纠错（源码审计 + 实测记录交叉验证）

### 未验证 ⚠️

- [ ] **HTTP 工具未跑过真实 Cookie**：`whoami` / `answer-draft` / `article-draft` 三个命令均未用真实登录态执行过。当前仅完成离线自测 + 端点存在性探测。
      → 需要：贴好 `~/.zhihu_cookie` 后跑一次 `whoami` 验证。
- [ ] Cookie 有效期未测（社区经验 2-4 周，实际未知）
- [ ] `x-zse-96` 签名对**草稿回读** `GET /questions/{qid}/draft` 的影响未测（读接口理论上带签名校验，回读可能 403）

### 后续可选

- [ ] 回答草稿的图片上传（`POST /api/v4/images`）—— 本次未涉及
- [ ] 想法/提问/视频等其他内容类型的草稿
- [ ] 批量灌稿的调度与去重
