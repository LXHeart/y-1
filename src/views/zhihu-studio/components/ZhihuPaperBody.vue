<template>
  <section class="zhihu-paper-body" :class="{ 'zhihu-paper-streaming': loading }" aria-label="稿纸编辑">
    <header class="zhihu-block-head">
      <div>
        <h2>{{ answerMode ? '回答稿纸' : '文章稿纸' }}</h2>
        <p class="gl-hint">{{ effectiveSummary }}</p>
      </div>
      <p class="zhihu-paper-stats" data-test="zhihu-paper-stats">
        <span class="gl-num">{{ charCount }}</span> 字 ·
        <span class="gl-num">{{ paragraphCount }}</span> 段
        <span v-if="readMinutes" class="zhihu-paper-read">约 {{ readMinutes }} 分钟读完</span>
      </p>
    </header>

    <!-- 阶段进度行（④：纯展示 status 节点；大纲流阶段补反馈，正文阶段保留可取消提示） -->
    <p v-if="stageLoading" class="zhihu-paper-loading-note" role="status">
      <span>{{ stageLoadingText }}</span>
      <span class="zhihu-skel zhihu-paper-track" aria-hidden="true"></span>
    </p>

    <!-- 整纸容器（①：暗房里一张打光的纸——问题卡/我的回答/文章头/本文目录/正文共享 748px 单宽度基准） -->
    <article class="zhihu-paper-sheet" data-test="zhihu-paper-sheet">
      <!-- 回答：问题卡（原型的真身——题干来自左栏输入/任务下发，questionId 仅本地溯源） -->
      <div v-if="answerMode && question" class="zhihu-paper-qcard" data-test="zhihu-paper-qcard">
        <h3 class="zhihu-paper-qtitle">{{ question }}</h3>
        <p v-if="questionRef" class="zhihu-paper-qref">questionId {{ questionRef }} · 本地溯源</p>
      </div>

      <!-- 回答且有问题：「我的回答」分割线 -->
      <p v-if="answerMode && question" class="zhihu-sheet-sep">我的回答</p>

      <!-- 文章：纸头 kicker+标题（⑤）；封面/摘要/署名无生成通路 defer（宁缺毋假） -->
      <div v-if="!answerMode && articleHeadTitle" class="zhihu-paper-ahead">
        <p class="zhihu-paper-kicker">文章</p>
        <h3 class="zhihu-paper-title">{{ articleHeadTitle }}</h3>
      </div>

      <!-- 本文目录（③：原大纲折叠随迁入纸；:open=loading 绑定不动见⑥） -->
      <details v-if="outline" class="zhihu-paper-toc" :open="loading">
        <summary>本文目录</summary>
        <p class="zhihu-paper-outline-text">{{ outline }}</p>
      </details>

      <label class="zhihu-paper-label" for="zhihu-paper-input">
        {{ answerMode ? '回答正文（可编辑，流式生成中也可润色）' : `文章正文（${minChars}-${maxChars} 字建议内直接编辑）` }}
      </label>
      <textarea
        id="zhihu-paper-input"
        v-model="contentModel"
        class="zhihu-paper-input"
        rows="18"
        :readonly="disabled"
        :placeholder="answerMode ? '回答会在这里实时生成：先结论后论据，完成后可继续人工润色…' : '正文会在这里实时生成，完成后可继续人工润色…'"
      ></textarea>
    </article>

    <div class="zhihu-paper-actions">
      <button v-if="loading" type="button" @click="onCancel">取消</button>
      <!-- 正文为空但大纲残留（流失败/取消）时提供「生成正文」入口，不留死路。 -->
      <button
        v-if="!loading && (effectiveContent.trim() || outline.trim())"
        type="button"
        :disabled="disabled"
        data-test="zhihu-paper-regenerate"
        @click="onRegenerate"
      >{{ effectiveContent.trim() ? '⟳ 换角度重写' : '✦ 生成正文' }}</button>
      <button
        v-if="proofReady"
        type="button"
        class="gl-btn-primary"
        data-test="zhihu-paper-enter-proof"
        @click="onEnterProof"
      >校对就绪 · 去校对</button>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 宣纸稿纸正文编辑（原型「稿纸」的真身，C4 整纸重构）：整纸容器统一 748px 单宽度基准
 * （--zhihu-sheet-max）承载问题卡/「我的回答」分割线/文章纸头/本文目录/正文输入区，
 * 杜绝「居中窄纸+左对齐全宽纸色块」断裂；纸外仅留区块头与动作组（应用侧随主题）。
 * 固定浅色纸面 + content 双向绑定 + 字数/段落本地统计 + 大纲流折叠（真实 SSE 文本
 * 非装饰，C4 起以「本文目录」视觉呈现）+ 问题卡（回答模式）+ 阶段进度行（大纲流
 * 阶段此前无反馈，C4 补齐——展示层唯一显式变更，交互绑定零触碰见组件内注释）。
 *
 * - 纸面走 --zhihu-paper-* 固定浅色 token（稿纸=媒体画布不随主题，与 --xhs-phone-*
 *   同策略）；朱批（AI 行内批注）无生成流帧支撑，不渲染（defer）。
 * - 文章纸头只渲染 kicker+selectedTitle；封面/摘要/署名无生成通路（defer，宁缺毋假）。
 * - 阅读时长=本地真实计算（字数/300 每分钟，向上取整），非平台预估数据。
 * - 正文流完成（引擎 stage='check'）仍留在创作步，「校对就绪 · 去校对」显式入口
 *   （F3 同款）；「换角度重写」= goToOutline() 清空后重流（原型同名按钮的真身）。
 */
import { computed } from 'vue'
import { useZhihuStudioContext } from '../composables/useZhihuStudioContext'

/** props 仅作最小测试注入口（F7 同款）：缺省全部 inject 自取真实引擎值。 */
const props = withDefaults(defineProps<{
  content?: string
  loading?: boolean
  formatRuleSummary?: string
  disabled?: boolean
}>(), {
  content: undefined,
  loading: undefined,
  formatRuleSummary: undefined,
  disabled: undefined,
})

const emit = defineEmits<{
  'update:content': [value: string]
  cancel: []
  regenerate: []
  enterProof: []
}>()

const ctx = useZhihuStudioContext()

const effectiveContent = computed(() => props.content ?? ctx.engine.content.value)
const loading = computed(() => props.loading ?? ctx.engine.contentLoading.value)
const disabled = computed(() => props.disabled ?? ctx.autosave.readonly.value)
const outline = computed(() => ctx.engine.outline.value)
const answerMode = computed(() => ctx.engine.contentMode.value === 'answer')
const question = computed(() => ctx.engine.question.value.trim())
const questionRef = computed(() => ctx.engine.questionRef.value)

/** 文章模式纸头标题（⑤：selectedTitle 非空才渲染；封面/摘要/署名 defer）。 */
const articleHeadTitle = computed(() => ctx.engine.selectedTitle.value.trim())

/**
 * 阶段进度行展示态（④：唯一声明变更的展示层——只改 loading-note 节点自身的显隐与文案，
 * loading computed 定义与其余消费者全不动）：大纲流阶段此前无任何反馈，此处补齐；
 * 取消按钮 v-if=loading 仍只在正文阶段出现（大纲阶段本就无取消语义，引擎 cancel
 * 针对流式请求，既有行为）。百分比不伪造，轨道为 indeterminate shimmer（C1 .zhihu-skel）。
 */
const outlineLoading = computed(() => ctx.engine.outlineLoading.value)
const stageLoading = computed(() => outlineLoading.value || loading.value)
const stageLoadingText = computed(() =>
  loading.value ? '正在逐段落稿，可稍候或点「取消」中止…' : '正在生成大纲')

const effectiveSummary = computed(() =>
  props.formatRuleSummary ?? ctx.format.formatRuleSummary.value)
const minChars = computed(() => ctx.format.formatRule.value?.minChars ?? 200)
const maxChars = computed(() => ctx.format.formatRule.value?.maxChars ?? 3000)

/** 校对就绪：正文非空且流已结束（引擎已置 stage='check'）。 */
const proofReady = computed(() =>
  !loading.value && effectiveContent.value.trim() !== '' && ctx.engine.stage.value === 'check')

/** 字数口径同 useArticleFormatRule：剥图片 markdown 后 trim 计长。 */
const strippedContent = computed(() =>
  effectiveContent.value.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim())
const charCount = computed(() => strippedContent.value.length)

/** 段落数：非空段（连续非空行归段）——知乎长文按空行分段。 */
const paragraphCount = computed(() =>
  strippedContent.value.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).length)

/** 阅读时长：中文阅读速度按 300 字/分钟估算（本地真实计算）。 */
const readMinutes = computed(() => {
  if (charCount.value === 0) return 0
  return Math.max(1, Math.ceil(charCount.value / 300))
})

const contentModel = computed<string>({
  get: () => effectiveContent.value,
  set: (value) => { ctx.engine.content.value = value },
})

function onCancel(): void {
  emit('cancel')
  ctx.engine.cancel()
}

function onRegenerate(): void {
  if (disabled.value) return
  emit('regenerate')
  ctx.engine.goToOutline()
  void ctx.engine.streamOutline().then(() => {
    if (!ctx.engine.error.value) void ctx.engine.streamContent()
  })
}

function onEnterProof(): void {
  emit('enterProof')
  ctx.steps.go('proof')
}
</script>

<style scoped>
.zhihu-paper-body {
  display: grid;
  gap: var(--space-sm);
}

.zhihu-block-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-sm);
}

.zhihu-block-head h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--type-card-title);
  font-weight: var(--weight-heading);
  line-height: var(--leading-card-title);
}

.zhihu-block-head .gl-hint {
  margin: var(--space-xxs) 0 0;
}

.zhihu-paper-stats {
  margin: 0;
  flex: none;
  color: var(--color-text-secondary);
  font-size: var(--type-caption);
}

.zhihu-paper-read {
  margin-left: var(--space-xs);
  color: var(--color-text-muted);
}

/* 问题卡（②随迁入纸并纸面化）：surface 底+加粗档朱红左缘+paper 文字系，随纸面不随主题。 */
.zhihu-paper-qcard {
  display: grid;
  gap: var(--space-xxs);
  padding: var(--space-sm) var(--space-md);
  border: var(--border-width) solid var(--zhihu-paper-border);
  border-left: var(--border-width-strong) solid var(--zhihu-paper-accent-strong);
  border-radius: var(--radius-sm);
  background: var(--zhihu-paper-surface);
}

.zhihu-paper-qtitle {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--type-section-title);
  font-weight: var(--weight-heading);
  line-height: 1.5;
  color: var(--zhihu-paper-text);
}

.zhihu-paper-qref {
  margin: 0;
  color: var(--zhihu-paper-muted);
  font-size: var(--type-caption);
}

/* 「我的回答」分割线：朱红小标 + 延伸发丝线（原型 sheet-div 语汇，token 化）。 */
.zhihu-sheet-sep {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  margin: 0;
  color: var(--zhihu-paper-accent);
  font-size: var(--type-caption);
  font-weight: var(--weight-label);
  letter-spacing: 0.2em;
}

.zhihu-sheet-sep::after {
  content: '';
  flex: 1;
  border-top: var(--border-width) solid var(--zhihu-paper-border);
}

/* 文章纸头（⑤）：kicker 朱红小标 + display 标题。 */
.zhihu-paper-ahead {
  display: grid;
  gap: var(--space-xxs);
}

.zhihu-paper-kicker {
  margin: 0;
  color: var(--zhihu-paper-accent);
  font-size: var(--type-caption);
  letter-spacing: 0.2em;
}

.zhihu-paper-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--type-page-title);
  font-weight: var(--weight-heading);
  line-height: var(--leading-page-title);
  color: var(--zhihu-paper-text);
}

/* 本文目录（③：原大纲折叠随迁入纸）：纸面底+加粗档朱红左缘，内容保持纯文本流。 */
.zhihu-paper-toc {
  padding: var(--space-sm) var(--space-md);
  background: var(--zhihu-paper-surface);
  border-left: var(--border-width-strong) solid var(--zhihu-paper-accent-strong);
  border-radius: var(--radius-sm);
  color: var(--zhihu-paper-text-secondary);
  font-size: var(--type-body-sm);
}

.zhihu-paper-toc summary {
  cursor: pointer;
  color: var(--zhihu-paper-accent);
  font-size: var(--type-caption);
  font-weight: var(--weight-heading);
  letter-spacing: 0.2em;
}

.zhihu-paper-outline-text {
  margin: var(--space-xs) 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: var(--leading-body-sm);
  color: var(--zhihu-paper-text-secondary);
}

/* 整纸容器（①）：暗房里一张打光的纸——748px 单宽度基准（--zhihu-sheet-max）+
   居中 + 左缘发丝竖线（原型 sheet::before 语汇）；投影走 --shadow-elevated
   （媒体画布 hero 单体、非默认卡；不硬编 rgba，未采纳维持 --shadow-card 的保守档，
   双主题截图 C7 复核）。固定浅色（稿纸=媒体画布不随主题），token 见 --zhihu-paper-*。 */
.zhihu-paper-sheet {
  position: relative;
  display: grid;
  gap: var(--space-sm);
  width: 100%;
  max-width: var(--zhihu-sheet-max);
  margin-inline: auto;
  padding: var(--space-xl) var(--space-xl) var(--space-lg);
  border-radius: var(--radius-md);
  background: var(--zhihu-paper-bg);
  border: var(--border-width) solid var(--zhihu-paper-border);
  box-shadow: var(--shadow-elevated);
}

.zhihu-paper-sheet::before {
  content: '';
  position: absolute;
  left: var(--space-lg);
  top: 0;
  bottom: 0;
  width: var(--border-width);
  background: var(--zhihu-paper-accent-strong);
}

.zhihu-paper-label {
  color: var(--zhihu-paper-muted);
  font-size: var(--type-caption);
}

.zhihu-paper-input {
  width: 100%;
  border: 0;
  outline: none;
  resize: vertical;
  min-height: 320px;
  background: transparent;
  color: var(--zhihu-paper-text);
  font-family: var(--font-body);
  font-size: var(--type-body);
  line-height: 1.9;
  overflow-wrap: anywhere;
}

.zhihu-paper-input::placeholder {
  color: var(--zhihu-paper-muted);
}

.zhihu-paper-input:focus-visible {
  outline: var(--focus-width) solid var(--zhihu-paper-accent);
  outline-offset: var(--focus-offset);
}

/* 阶段进度行（④）：阶段文案 + indeterminate shimmer 轨道（C1 .zhihu-skel，
   reduced-motion 由全局块兜底静态化）；轨道厚度借 --border-width-strong 加粗档。 */
.zhihu-paper-loading-note {
  margin: 0;
  display: grid;
  gap: var(--space-xs);
  color: var(--color-text-secondary);
  font-size: var(--type-caption);
}

.zhihu-paper-track {
  height: var(--border-width-strong);
  border-radius: var(--radius-pill);
}

.zhihu-paper-streaming .zhihu-paper-input {
  opacity: 0.72;
}

.zhihu-paper-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
}

.zhihu-paper-actions button {
  min-height: var(--control-height);
  padding: 0 var(--space-md);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--surface-card);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.zhihu-paper-actions button:hover:not(:disabled) {
  border-color: var(--color-border-hover);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.zhihu-paper-actions button:disabled {
  background: var(--surface-muted);
  cursor: not-allowed;
}
</style>
