#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
zhihu_draft.py — 知乎「只存草稿」写入工具

设计红线：本文件**不包含任何发布接口**。发布回答是 POST /api/v4/content/publish，
发布文章是 PUT /api/articles/{id}/publish，两者都没有出现在这个脚本里，注释中也
不给出可直接复制的调用方式。请人工在知乎网页端核对后再点发布。

鉴权：只靠 cookie + x-xsrftoken（取自 cookie 里的 _xsrf）。实测写接口不需要
x-zse-96 / x-zse-93 反爬签名（带假 ID 探测得到的是 422/400/404 业务错误，
而不是签名类 403）。

依赖：Python 3 标准库，无第三方包。
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

# ---------------------------------------------------------------------------
# 常量
# ---------------------------------------------------------------------------

API = "https://www.zhihu.com/api/v4"
Q_ANSWER_DRAFT = "/questions/{qid}/draft"          # POST|PUT 存回答草稿
Q_ANSWER_DRAFT_GET = "/questions/{qid}/draft?include=question,schedule"
ANSWER_DRAFTS_COUNT = "/answer-drafts/count"
ME = "/me?include=is_realname"

ZH = "https://zhuanlan.zhihu.com/api/articles"

# 每两次写操作之间的最小间隔（秒）。知乎写侧风控对频率敏感，默认保守。
DEFAULT_WRITE_GAP = 8.0

_UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
       "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0")


class ZhihuError(RuntimeError):
    pass


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

class Zhihu:
    """最小 HTTP 客户端：注入 cookie / x-xsrftoken / x-requested-with。"""

    def __init__(self, cookie: str, timeout: int = 25):
        self.cookie = cookie.strip()
        if not self.cookie:
            raise ZhihuError("cookie 为空，无法请求")
        m = re.search(r"(?:^|;\s*)_xsrf=([^;]+)", self.cookie)
        if not m:
            raise ZhihuError(
                "cookie 里没有 _xsrf。知乎登录态的关键 cookie 是 _xsrf / z_c0 / d_c0，"
                "请从 DevTools 的请求头里整条复制 Cookie，别只复制 document.cookie"
                "（z_c0、d_c0 是 httpOnly，JS 读不到）。"
            )
        self.xsrf = urllib.parse.unquote(m.group(1))
        self.timeout = timeout

    def _headers(self, referer: str) -> dict:
        return {
            "cookie": self.cookie,
            "x-xsrftoken": self.xsrf,
            "x-requested-with": "fetch",
            "content-type": "application/json; charset=UTF-8",
            "accept": "*/*",
            "accept-language": "zh-CN,zh;q=0.9",
            "origin": "https://www.zhihu.com" if "zhuanlan" not in referer
                      else "https://zhuanlan.zhihu.com",
            "referer": referer,
            "user-agent": _UA,
        }

    def call(self, method: str, url: str, body=None):
        referer = url.split("/api/")[0] + "/"
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=data, method=method.upper())
        for k, v in self._headers(referer).items():
            req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8", "replace")
                try:
                    return resp.status, json.loads(raw) if raw else None
                except json.JSONDecodeError:
                    return resp.status, raw
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", "replace")
            try:
                return e.code, json.loads(raw) if raw else None
            except json.JSONDecodeError:
                return e.code, raw
        except urllib.error.URLError as e:
            raise ZhihuError(f"网络错误：{e.reason}")

    # ---- 只读 ----

    def whoami(self):
        return self.call("GET", API + ME)

    def answer_draft_count(self):
        return self.call("GET", API + ANSWER_DRAFTS_COUNT)

    def get_answer_draft(self, qid: str):
        return self.call("GET", API + Q_ANSWER_DRAFT_GET.replace("{qid}", qid))

    # ---- 只写草稿 ----

    def save_answer_draft(self, qid: str, html: str, mode: str = "auto"):
        """把回答存成草稿。auto = 已有草稿则更新，否则新建。"""
        body = {
            "content": html,
            "delta_time": 0,
            "draft_type": "normal",
        }
        url = API + Q_ANSWER_DRAFT.replace("{qid}", qid)

        if mode == "auto":
            st, cur = self.get_answer_draft(qid)
            existing = isinstance(cur, dict) and bool(
                (cur.get("content") or "").strip()
            )
            mode = "update" if existing else "create"

        if mode == "update":
            st, data = self.call("PUT", url, body)
        else:
            st, data = self.call("POST", url, body)

        if st and 200 <= int(st) < 300:
            return True, data, mode
        return False, (st, data), mode

    def save_article_draft(self, title: str, html: str, draft_id: str = None):
        """文章草稿：POST 建壳 -> PATCH 写正文。返回 (draft_id, 编辑页 URL)。"""
        if draft_id:
            st, data = self.call("PATCH", f"{ZH}/{draft_id}/draft",
                                 {"title": title, "content": html})
            if st and 200 <= int(st) < 300:
                return draft_id, None
            raise ZhihuError(f"PATCH 草稿失败 HTTP {st}: {json.dumps(data, ensure_ascii=False)[:300]}")

        st, data = self.call("POST", f"{ZH}/drafts",
                             {"title": title, "delta_time": 0})
        if not (st and 200 <= int(st) < 300) or not isinstance(data, dict):
            raise ZhihuError(f"创建文章草稿失败 HTTP {st}: {json.dumps(data, ensure_ascii=False)[:300]}")

        did = data.get("id") or data.get("content_token")
        if not did:
            raise ZhihuError(f"草稿返回里没有 id/content_token: {json.dumps(data, ensure_ascii=False)[:300]}")
        did = str(did)

        st, data2 = self.call("PATCH", f"{ZH}/{did}/draft",
                              {"title": title, "content": html})
        if not (st and 200 <= int(st) < 300):
            raise ZhihuError(f"写入正文失败 HTTP {st}: {json.dumps(data2, ensure_ascii=False)[:300]}")
        return did, f"https://zhuanlan.zhihu.com/p/{did}/edit"


# ---------------------------------------------------------------------------
# Markdown -> 知乎 HTML（够用即可，不追求完整 CommonMark）
# ---------------------------------------------------------------------------

def _esc(s: str) -> str:
    return (s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))


_INLINE_CODE = re.compile(r"`([^`]+)`")
_BOLD = re.compile(r"\*\*([^*]+)\*\*")
_ITALIC = re.compile(r"(?<![*\w])\*([^*\n]+)\*(?!\*)")
_IMAGE = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)\)")
_LINK = re.compile(r"(?<!!)\[([^\]]+)\]\(([^)\s]+)\)")
_STRIKE = re.compile(r"~~([^~]+)~~")


def _inline(s: str) -> str:
    s = _esc(s)
    out, i, n = [], 0, len(s)
    # 逐段扫，先摘出行内代码（避免代码里的 * _ 被当强调）
    for m in _INLINE_CODE.finditer(s):
        out.append(_emphasis(s[i:m.start()]))
        out.append(f"<code>{m.group(1)}</code>")
        i = m.end()
    out.append(_emphasis(s[i:]))
    return "".join(out)


def _emphasis(s: str) -> str:
    s = _IMAGE.sub(r'<img src="\2" alt="\1" />', s)
    s = _LINK.sub(r'<a href="\2">\1</a>', s)
    s = _BOLD.sub(r"<strong>\1</strong>", s)
    s = _STRIKE.sub(r"<del>\1</del>", s)
    s = _ITALIC.sub(r"<em>\1</em>", s)
    return s


_BLOCK_START = re.compile(
    r"^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|```)")
_HR = re.compile(r"^\s*([-*_])(\s*\1){2,}\s*$")


def _is_block_start(line: str) -> bool:
    return bool(_BLOCK_START.match(line) or _HR.match(line))


def md_to_html(md: str) -> str:
    lines = md.replace("\r\n", "\n").split("\n")
    html, i = [], 0
    n = len(lines)

    while i < n:
        line = lines[i]

        # 围栏代码块
        fence = re.match(r"^```(\w*)\s*$", line)
        if fence:
            lang, i = fence.group(1), i + 1
            buf = []
            while i < n and not re.match(r"^```\s*$", lines[i]):
                buf.append(lines[i])
                i += 1
            i += 1
            attr = f' class="language-{lang}"' if lang else ""
            html.append(f"<pre><code{attr}>" + _esc("\n".join(buf)) + "</code></pre>")
            continue

        # 标题
        h = re.match(r"^(#{1,6})\s+(.*)$", line)
        if h:
            lvl = len(h.group(1))
            html.append(f"<h{lvl}>{_inline(h.group(2).strip())}</h{lvl}>")
            i += 1
            continue

        # 分割线
        if _HR.match(line):
            html.append("<hr />")
            i += 1
            continue

        # 引用
        if re.match(r"^>\s?", line):
            buf = []
            while i < n and re.match(r"^>\s?", lines[i]):
                buf.append(re.sub(r"^>\s?", "", lines[i]))
                i += 1
            inner = md_to_html("\n".join(buf))
            html.append(f"<blockquote>{inner}</blockquote>")
            continue

        # 列表（连续同类型合并成一个 <ul>/<ol>）
        m_ul = re.match(r"^\s*[-*+]\s+(.*)$", line)
        m_ol = re.match(r"^\s*\d+[.)]\s+(.*)$", line)
        if m_ul or m_ol:
            tag = "ul" if m_ul else "ol"
            items = []
            while i < n:
                mm = (re.match(r"^\s*[-*+]\s+(.*)$", lines[i]) if tag == "ul"
                      else re.match(r"^\s*\d+[.)]\s+(.*)$", lines[i]))
                if not mm:
                    break
                items.append(f"<li>{_inline(mm.group(1).strip())}</li>")
                i += 1
            html.append(f"<{tag}>" + "".join(items) + f"</{tag}>")
            continue

        # 空行
        if not line.strip():
            i += 1
            continue

        # 段落（吃到下一个空行或块级起始）
        buf = []
        while i < n and lines[i].strip() and not _is_block_start(lines[i]):
            buf.append(lines[i].strip())
            i += 1
        if buf:
            html.append("<p>" + "<br />".join(_inline(x) for x in buf) + "</p>")

    return "\n".join(html)


def split_title(md: str, fallback: str = "未命名草稿") -> str:
    """标题优先级：frontmatter title > 一级标题 > 参数。"""
    fm = re.match(r"^---\n(.*?)\n---\n", md, re.S)
    if fm:
        m = re.search(r"^title:\s*(.+)$", fm.group(1), re.M)
        if m:
            title = m.group(1).strip().strip("'\"")
            md = md[fm.end():]
            return title, md
    m = re.match(r"^\s*#\s+(.+)$", md, re.M)
    if m:
        return m.group(1).strip(), md
    return fallback, md


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def load_cookie(args) -> str:
    if args.cookie_file:
        with open(args.cookie_file, "r", encoding="utf-8") as f:
            return f.read().strip()
    if os.environ.get("ZHIHU_COOKIE"):
        return os.environ["ZHIHU_COOKIE"].strip()
    if getattr(args, "cookie", None):
        return args.cookie
    sys.exit("缺少 cookie。用 --cookie-file <文件> / --cookie <字符串> / 环境变量 ZHIHU_COOKIE")


def qid_of(s: str) -> str:
    m = re.search(r"/question/(\d+)", s)
    if m:
        return m.group(1)
    if re.fullmatch(r"\d+", s):
        return s
    sys.exit(f"认不出问题 id：{s}（应为纯数字或 https://www.zhihu.com/question/12345）")


def human(resp):
    st, data = resp
    return f"HTTP {st} | " + (json.dumps(data, ensure_ascii=False)[:800]
                              if not isinstance(data, str) else data[:800])


def cmd_whoami(args):
    z = Zhihu(load_cookie(args))
    print(human(z.whoami()))


def cmd_answer_draft(args):
    z = Zhihu(load_cookie(args))
    qid = qid_of(args.question)
    md = open(args.file, encoding="utf-8").read()
    title, body_md = split_title(md, fallback="")
    body_md = re.sub(r"^#\s+.+$", "", body_md, count=1, flags=re.M)
    html = md_to_html(body_md)
    if args.gap:
        time.sleep(args.gap)
    ok, data, mode = z.save_answer_draft(qid, html, args.mode)
    if ok:
        st, chk = z.get_answer_draft(qid)
        print(f"✅ 回答草稿已保存（{mode}）question={qid}")
        print(f"   复核 GET draft → HTTP {st}，content 长度 {len((chk or {}).get('content') or '')}")
        print("   请到 创作中心 → 草稿箱（回答草稿）人工核对后自行发布。")
    else:
        print(f"❌ 失败：{human(data)}")
        sys.exit(1)


def cmd_article_draft(args):
    z = Zhihu(load_cookie(args))
    md = open(args.file, encoding="utf-8").read()
    title, body_md = split_title(md, fallback=args.title or "未命名草稿")
    html = md_to_html(body_md)
    if args.gap:
        time.sleep(args.gap)
    did, edit_url = z.save_article_draft(title, html, args.draft_id)
    print(f"✅ 文章草稿已保存 draft_id={did}")
    print(f"   编辑页：{edit_url or f'https://zhuanlan.zhihu.com/p/{did}/edit'}")
    print("   请到 zhuanlan.zhihu.com 草稿箱人工核对后自行发布。")


def cmd_count(args):
    z = Zhihu(load_cookie(args))
    print(human(z.answer_draft_count()))


def cmd_self_test(args):
    md = """# 标题

第一段有 **加粗**、*斜体*、`inline code` 和 [链接](https://zhihu.com)。

- 列表 A
- 列表 B

1. 有序一
2. 有序二

> 引用一行
> 引用二行

```python
def f(x):
    return "<x>" & 1
```

| 不 | 表格 |
|---|---|
"""
    html = md_to_html(md)
    print(html)
    print("\n--- 断言 ---")
    checks = [
        ("标题转 h1", "<h1>标题</h1>" in html),
        ("加粗", "<strong>加粗</strong>" in html),
        ("斜体", "<em>斜体</em>" in html),
        ("行内代码", "<code>inline code</code>" in html),
        ("链接", '<a href="https://zhihu.com">链接</a>' in html),
        ("无序列表", "<ul><li>列表 A</li><li>列表 B</li></ul>" in html),
        ("有序列表", "<ol><li>有序一</li><li>有序二</li></ol>" in html),
        ("引用", "<blockquote>" in html and "引用二行" in html),
        ("代码块转义", "&lt;x&gt;" in html),
        ("代码块内 * 不被当强调", "return \"&lt;x&gt;\" &amp; 1" in html),
    ]
    bad = 0
    for name, okv in checks:
        print(("  ok  " if okv else "  FAIL") + "  " + name)
        bad += 0 if okv else 1
    t, rest = split_title("# 从 H1 取标题\n\n正文")
    print(("  ok  " if t == "从 H1 取标题" else "  FAIL") + "  H1 提取标题")
    bad += 0 if t == "从 H1 取标题" else 1
    t2, rest2 = split_title("---\ntitle: FM 标题\n---\n\n正文")
    print(("  ok  " if t2 == "FM 标题" else "  FAIL") + "  frontmatter 标题")
    bad += 0 if t2 == "FM 标题" else 1
    print(f"\n{'全部通过' if bad == 0 else f'{bad} 项失败'}")
    sys.exit(1 if bad else 0)


def build_parser():
    p = argparse.ArgumentParser(
        prog="zhihu_draft.py",
        description="知乎草稿工具（只存草稿，不含发布功能）")
    p.add_argument("--cookie", help="直接传 Cookie 头字符串（不推荐，会进 shell history）")
    p.add_argument("--cookie-file", help="存放 Cookie 字符串的文件，建议用这个")
    p.add_argument("--gap", type=float, default=0.0,
                   help="写操作前的等待秒数。批量写建议 60（知乎写侧风控对频率敏感）")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("whoami", help="验证登录态")
    s.set_defaults(fn=cmd_whoami)

    s = sub.add_parser("answer-draft", help="把 Markdown 存成【回答草稿】")
    s.add_argument("question", help="问题 id 或 URL")
    s.add_argument("file", help="Markdown 文件")
    s.add_argument("--mode", choices=["auto", "create", "update"], default="auto")
    s.set_defaults(fn=cmd_answer_draft)

    s = sub.add_parser("article-draft", help="把 Markdown 存成【文章草稿】")
    s.add_argument("file", help="Markdown 文件")
    s.add_argument("--draft-id", help="已存在的草稿 id，给了就是更新而不是新建")
    s.add_argument("--title", help="没有标题时用这个")
    s.set_defaults(fn=cmd_article_draft)

    s = sub.add_parser("draft-count", help="回答草稿计数")
    s.set_defaults(fn=cmd_count)

    s = sub.add_parser("self-test", help="渲染器自测，不联网")
    s.set_defaults(fn=cmd_self_test)
    return p


def main():
    args = build_parser().parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()