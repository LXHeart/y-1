<template>
  <div class="xhs-stage-toolbar">
    <div class="xhs-stage-bar">
      <span
        v-if="saveState === 'saving' || saveState === 'pending'"
        class="xhs-live"
        data-test="xhs-toolbar-live"
      >{{ saveState === 'pending' ? '待保存' : '保存中' }}</span>
      <span v-else-if="saveState === 'saved'" class="xhs-toolbar-saved">已保存</span>
      <div class="xhs-toolbar-actions">
        <button
          v-if="step === 'generate' && titlesCount > 0"
          type="button"
          class="gl-btn-secondary"
          data-test="xhs-toolbar-refresh"
          :disabled="titlesLoading || generating"
          @click="emit('refresh-titles')"
        >换一批标题</button>
        <button
          v-if="step !== 'pick'"
          type="button"
          class="gl-btn-secondary"
          data-test="xhs-toolbar-regenerate"
          :disabled="generating || !canGenerate"
          @click="emit('regenerate')"
        >{{ generateLabel }}</button>
        <button
          type="button"
          class="gl-btn-secondary"
          data-test="xhs-toolbar-copy"
          :disabled="copying"
          @click="emit('copy')"
        >{{ copying ? '复制中…' : '复制全文' }}</button>
        <button
          type="button"
          class="gl-btn-secondary"
          data-test="xhs-toolbar-save"
          :disabled="saveState === 'saving' || saveState === 'pending'"
          @click="emit('save-draft')"
        >存为草稿</button>
      </div>
    </div>
    <p class="xhs-strip" :data-tone="stripTone" data-test="xhs-strip">{{ stripText }}</p>
  </div>
</template>

<script setup lang="ts">
/**
 * 舞台常驻工具栏（C2，方案 §5.2 stage-bar/strip）：动作条（C1 全局 .xhs-stage-bar）+
 * 按步摘要条（.xhs-strip）。纯装配展示件——禁用态/文案/摘要全部由视图 props 传入，
 * 动作经 emit 上抛由视图统一接线（onGenerate 等不在 provide 的 context 内，见
 * XhsStudioView 装配注释），工具栏不自算业务状态。
 *
 * live 徽标由 autosave.saveState 真实驱动：saving/pending=呼吸点「保存中/待保存」，
 * saved=静态「已保存」；保存时间无真实数据通路（useWorkspaceAutosave 无时间戳），
 * 不伪造展示。其余状态（error/conflict）由顶栏 WorkspaceSaveBadge 承担，此处不重复。
 */
import type { XhsStudioStep } from '../types'

defineProps<{
  step: XhsStudioStep
  /** generate 步「换一批标题」仅在有候选时可见（与 XhsTitleCandidates 内部入口同链）。 */
  titlesCount: number
  titlesLoading: boolean
  generating: boolean
  canGenerate: boolean
  generateLabel: string
  copying: boolean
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
.xhs-stage-toolbar {
  display: grid;
  gap: var(--space-sm);
}

.xhs-toolbar-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-xs);
  margin-left: auto;
}

.xhs-toolbar-saved {
  color: var(--color-text-muted);
  font-size: var(--type-caption);
  line-height: var(--leading-caption);
}

/* 摘要条状态色（与 C5 安全 pill 同一四态枚举：检测中/未生成=中性、通过=success、有发现=warning）。 */
.xhs-strip[data-tone='success'] {
  color: var(--color-success);
}

.xhs-strip[data-tone='warning'] {
  color: var(--color-warning);
}
</style>
