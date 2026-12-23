<template>
  <aside class="zhihu-paper-preview" :class="sizeClass" :aria-label="isHero ? '知乎页面大预览' : '知乎页面预览'">
    <div class="zhihu-preview-head">
      <h2>{{ isHero ? '页面大预览' : '页面预览' }}</h2>
      <p class="zhihu-preview-hint">按知乎页面版式渲染当前草稿。</p>
    </div>

    <!-- 纸面预览：固定浅色（--zhihu-paper-*，亮暗同值不随主题）；只渲染真实字段 -->
    <div class="zhihu-preview-sheet" data-test="zhihu-preview-sheet">
      <p v-if="answerMode" class="zhihu-preview-kicker" data-test="zhihu-preview-mode">回答</p>
      <p v-else class="zhihu-preview-kicker" data-test="zhihu-preview-mode">文章</p>

      <h3 v-if="answerMode && question" class="zhihu-preview-q" data-test="zhihu-preview-question">{{ question }}</h3>
      <h3 v-else-if="selectedTitle" class="zhihu-preview-title" data-test="zhihu-preview-title">{{ selectedTitle }}</h3>

      <div v-if="empty" class="zhihu-preview-empty" data-test="zhihu-preview-empty">
        {{ answerMode ? '填写目标问题并生成回答后，这里按知乎页面版式实时预览。' : '填写选题并生成文章后，这里按知乎页面版式实时预览。' }}
      </div>
      <template v-else>
        <div class="zhihu-preview-body" data-test="zhihu-preview-body">{{ bodyPreview }}</div>
        <p v-if="!answerMode && topics.length" class="zhihu-preview-topics" data-test="zhihu-preview-topics">
          <span v-for="topic in topics" :key="topic" class="zhihu-preview-topic">{{ topic }}</span>
        </p>
        <p class="zhihu-preview-foot" data-test="zhihu-preview-foot">
          {{ footStats }}
        </p>
      </template>
    </div>

    <!-- 规范体检：formatIssues 实时（真实规则结果；预估赞同/涨粉等无模型不渲染） -->
    <div class="zhihu-preview-checks" aria-label="规范体检">
      <h3>规范体检</h3>
      <p v-if="checkCount === 0" class="zhihu-preview-checks-ok" data-test="zhihu-checks-ok">当前无规范提醒。</p>
      <ul v-else class="zhihu-preview-checks-list" data-test="zhihu-checks-list">
        <li v-for="(issue, index) in formatIssues" :key="index">{{ issue }}</li>
      </ul>
    </div>
  </aside>
</template>

<script setup lang="ts">
/**
 * 右栏知乎页面预览 + 规范体检（原型右栏「稿纸预览/体检」的真身）：
 * - 预览只渲染真实草稿字段（回答=问题+正文；文章=标题+正文+话题）；互动数、
 *   徽章、赞同/评论等演示字段零渲染（宁缺毋假）。
 * - 纸面走 --zhihu-paper-* 固定浅色 token（媒体画布不随主题，与 --xhs-phone-* 同策略）。
 * - 规范体检=useArticleFormatRule 的 formatIssues 实时结果（字数/标题/必须词）；
 *   预估赞同数/读完率/涨粉等无预测模型，不渲染（defer）。
 * C5（2026-10-12）：① size 变体 prop（rail 默认/hero=proof 步大预览，对齐 XhsPhonePreview
 * 先例）——仅样式层派生：hero 正文全文不截断、max-height 放开、字号沿 type scale 升一级。
 * ② 本件纯展示零动作：不渲染任何卡脚动作组、不新增 copy/save emit——卡脚归视图层右栏
 * aside（.zhihu-preview-actions，C6 接线；xhs 先例卡脚在视图层），proof 步 hero 变体无卡脚。
 * ③ 根类 .zhihu-preview→.zhihu-paper-preview（消除与视图外层 aside 同类双嵌套；
 * sticky 布局职责留视图层 .zhihu-preview，C6 同步），子类维持原名。
 */
import { computed } from 'vue'
import { useZhihuStudioContext } from '../composables/useZhihuStudioContext'

const props = defineProps<{
  /**
   * C5 预览变体：'rail'=右栏窄栏（默认，零影响）；'hero'=proof 步大预览——
   * 正文全文渲染（rail 600 字截断）+max-height 放开，字号沿 type scale 升一级。
   */
  size?: 'rail' | 'hero'
}>()

const ctx = useZhihuStudioContext()

/** size 缺省回落 'rail'（对齐 XhsPhonePreview 先例：可选 prop 未传为 undefined，显式归一保类名稳定）。 */
const isHero = computed(() => props.size === 'hero')
const sizeClass = computed(() => `zhihu-paper-${props.size ?? 'rail'}`)

const answerMode = computed(() => ctx.engine.contentMode.value === 'answer')
const question = computed(() => ctx.engine.question.value.trim())
const selectedTitle = computed(() => ctx.engine.selectedTitle.value.trim())
const content = computed(() => ctx.engine.content.value)
const topics = computed(() => ctx.autosave.deliveryValue.value.topics ?? [])
const formatIssues = computed(() => ctx.format.formatIssues.value)

const empty = computed(() => content.value.trim() === '')

/** 预览正文截断：rail 600 字（预览画布有限）；hero 全文（proof 步完整校对阅读，与稿纸编辑器同源）。 */
const bodyPreview = computed(() => {
  const text = content.value.trim()
  if (isHero.value) return text
  return text.length > 600 ? `${text.slice(0, 600)}…` : text
})

const charCount = computed(() => content.value.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim().length)
const footStats = computed(() => {
  const read = charCount.value === 0 ? 0 : Math.max(1, Math.ceil(charCount.value / 300))
  return `${charCount.value} 字 · 约 ${read} 分钟`
})

const checkCount = computed(() => formatIssues.value.length)
</script>

<style scoped>
/* 根类（③改名）：仅布局栅格；sticky/让位职责在视图层 .zhihu-preview（C6 同步）。 */
.zhihu-paper-preview {
  display: grid;
  gap: var(--space-sm);
}

.zhihu-preview-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-sm);
}

.zhihu-preview-head h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--type-card-title);
  font-weight: var(--weight-heading);
  line-height: var(--leading-card-title);
}

.zhihu-preview-hint {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--type-caption);
}

/* 纸面预览壳系：固定浅色（预览媒体画布不随主题），token 见 --zhihu-paper-*。 */
.zhihu-preview-sheet {
  display: grid;
  gap: var(--space-sm);
  padding: var(--space-lg) var(--space-md) var(--space-md);
  border-radius: var(--radius-md);
  background: var(--zhihu-paper-bg);
  border: 1px solid var(--zhihu-paper-border);
  box-shadow: var(--shadow-card);
}

.zhihu-preview-kicker {
  margin: 0;
  color: var(--zhihu-paper-accent);
  font-size: var(--type-caption);
  font-weight: var(--weight-heading);
  letter-spacing: 0.08em;
}

.zhihu-preview-q,
.zhihu-preview-title {
  margin: 0;
  font-family: var(--font-display);
  font-weight: var(--weight-heading);
  color: var(--zhihu-paper-text);
  line-height: 1.5;
}

.zhihu-preview-q { font-size: var(--type-section-title); }
.zhihu-preview-title { font-size: var(--type-section-title); }

.zhihu-preview-body {
  color: var(--zhihu-paper-text-secondary);
  font-size: var(--type-body-sm);
  line-height: 1.85;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 420px;
  overflow-y: auto;
}

.zhihu-preview-topics {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
}

.zhihu-preview-topic {
  color: var(--zhihu-paper-accent);
  font-size: var(--type-caption);
}

.zhihu-preview-foot {
  margin: 0;
  padding-top: var(--space-xs);
  border-top: 1px solid var(--zhihu-paper-border);
  color: var(--zhihu-paper-muted);
  font-size: var(--type-caption);
  font-variant-numeric: tabular-nums;
}

.zhihu-preview-empty {
  display: grid;
  place-items: center;
  min-height: 160px;
  background: var(--zhihu-paper-surface);
  border: 1px dashed var(--zhihu-paper-border);
  border-radius: var(--radius-sm);
  color: var(--zhihu-paper-muted);
  font-size: var(--type-caption);
  padding: var(--space-md);
  text-align: center;
}

.zhihu-preview-checks {
  display: grid;
  gap: var(--space-xs);
  padding: var(--space-sm) var(--space-md);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--surface-card);
}

.zhihu-preview-checks h3 {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--type-body-sm);
  font-weight: var(--weight-heading);
  color: var(--color-text);
}

.zhihu-preview-checks-ok {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--type-caption);
}

.zhihu-preview-checks-list {
  margin: 0;
  padding-left: 1.2em;
  display: grid;
  gap: var(--space-xxs);
}

.zhihu-preview-checks-list li {
  color: var(--color-text-secondary);
  font-size: var(--type-caption);
  line-height: var(--leading-caption);
}

/* C5 hero 变体（proof 步大预览）：正文全文渲染、max-height 放开、字号沿 type scale
   各升一级（q/title 与稿纸纸头同档 --type-page-title）；仍全程 --zhihu-paper-*
   固定浅色 token（亮暗同值）；静态非 sticky，高度策略 C7 截图复核。 */
.zhihu-paper-hero .zhihu-preview-q,
.zhihu-paper-hero .zhihu-preview-title {
  font-size: var(--type-page-title);
}

.zhihu-paper-hero .zhihu-preview-body {
  font-size: var(--type-body);
  max-height: none;
  overflow-y: visible;
}

.zhihu-paper-hero .zhihu-preview-topic,
.zhihu-paper-hero .zhihu-preview-foot,
.zhihu-paper-hero .zhihu-preview-empty {
  font-size: var(--type-body-sm);
}
</style>
