<template>
  <div class="zhihu-stage-toolbar">
    <div class="zhihu-stage-bar">
      <span
        v-if="saveState === 'saving' || saveState === 'pending'"
        class="zhihu-toolbar-live"
        data-test="zhihu-toolbar-live"
      >{{ saveState === 'pending' ? '待保存' : '保存中' }}</span>
      <span v-else-if="saveState === 'saved'" class="zhihu-toolbar-saved">已保存</span>
      <div class="zhihu-toolbar-actions">
        <button
          v-if="step === 'generate' && titlesCount > 0"
          type="button"
          class="gl-btn-secondary"
          data-test="zhihu-toolbar-refresh"
          :disabled="titlesLoading || generating"
          @click="emit('refresh-titles')"
        >换一批标题</button>
        <button
          v-if="step !== 'pick'"
          type="button"
          class="gl-btn-secondary"
          data-test="zhihu-toolbar-regenerate"
          :disabled="generating || !canGenerate"
          @click="emit('regenerate')"
        >{{ generateLabel }}</button>
        <button
          type="button"
          class="gl-btn-secondary"
          data-test="zhihu-toolbar-copy"
          :disabled="copying || copyDisabled"
          @click="emit('copy')"
        >{{ copying ? '复制中…' : '复制全文' }}</button>
        <button
          type="button"
          class="gl-btn-secondary"
          data-test="zhihu-toolbar-save"
          :disabled="saveState === 'saving' || saveState === 'pending'"
          @click="emit('save-draft')"
        >存为草稿</button>
      </div>
    </div>
    <p class="zhihu-strip" :data-tone="stripTone" data-test="zhihu-strip">{{ stripText }}</p>
  </div>
</template>

<script setup lang="ts">
/**
 * 知乎舞台常驻工具栏（C3，对齐 XhsStageToolbar 契约：动作条（C1 全局 .zhihu-stage-bar）+
 * 按步摘要条（C1 全局 .zhihu-strip，tone 修饰同在全局层）。纯 props/emit 展示件——
 * 禁用态/文案/摘要全部由视图 props 传入，动作经 emit 上抛由视图统一接线，工具栏不自算业务状态。
 *
 * 与 xhs 版差异：copy 按钮多 copyDisabled prop（正文空时禁用——硬性规则 5「空内容
 * 不得给出成功提示」，比 xhs 版更严）；live 徽标用静态圆点（知乎侧无 .zhihu-live
 * 全局呼吸点类，不为对齐形似新增长期动画）。
 *
 * live 徽标由 autosave.saveState 真实驱动：saving/pending=「保存中/待保存」，saved=
 * 静态「已保存」；error/conflict 由顶栏 WorkspaceSaveBadge 承担，此处不重复。
 * strip 四态文案与 tone 由视图按步派生传入（C6 接线），本件不落一字。
 */
import type { ZhihuStudioStep } from '../types'

defineProps<{
  step: ZhihuStudioStep
  /** generate 步「换一批标题」仅在有候选时可见（与 ZhihuTitleCandidates 内部入口同链，防双请求由 titlesLoading 承担）。 */
  titlesCount: number
  titlesLoading: boolean
  generating: boolean
  canGenerate: boolean
  generateLabel: string
  copying: boolean
  /** 正文空时禁用复制（空内容不得给出成功提示）；由视图按 copyText 派生。 */
  copyDisabled: boolean
  saveState: 'idle' | 'pending' | 'saving' | 'saved' | 'conflict' | 'error'
  stripText: string
  stripTone: 'neutral' | 'success' | 'warning'
}>()

const emit = defineEmits<{
  'refresh-titles': []
  regenerate: []
  copy: []
  'save-draft': []
}>()
</script>

<style scoped>
.zhihu-stage-toolbar {
  display: grid;
  gap: var(--space-sm);
}

.zhihu-toolbar-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-xs);
  margin-left: auto;
}

.zhihu-toolbar-saved {
  color: var(--color-text-muted);
  font-size: var(--type-caption);
  line-height: var(--leading-caption);
}

/* live 徽标：静态 success 圆点（无呼吸动画，见组件注释）。 */
.zhihu-toolbar-live {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xxs);
  color: var(--color-success);
  font-size: var(--type-caption);
  line-height: var(--leading-caption);
  font-weight: var(--weight-label);
}

.zhihu-toolbar-live::before {
  content: '';
  width: var(--space-xs);
  height: var(--space-xs);
  border-radius: var(--radius-pill);
  background: var(--color-success);
}
</style>
