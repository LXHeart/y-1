/**
 * 小红书创作台双路径剪贴板（C2 自 XhsPublishPanel.vue 抽取，工具栏「复制全文」与
 * 右栏「复制文案」共用；C6 起发布面板换用同源实现，合入前旧实现暂留——窗口期两处
 * 并存、逻辑相同，C6 合入后删除旧件前不得改动单侧语义）。
 *
 * 路径一 navigator.clipboard API；不可用/被拒时路径二 execCommand 兜底；
 * 兜底仍失败如实抛错（不假装已复制）。copying 防重入，notify 只接真实结果。
 */
import { ref } from 'vue'
import type { Ref } from 'vue'

/** 双路径写入（XhsPublishPanel.copyWithFallback 原样迁出，行为不变）。 */
export async function copyWithFallback(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    // 剪贴板 API 不可用/被拒 → execCommand 兜底。
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.cssText = 'position:fixed;opacity:0'
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  document.body.removeChild(textarea)
  if (!copied) throw new Error('copy failed')
}

export interface UseXhsClipboard {
  copying: Ref<boolean>
  /** 防重入写入 + 结果 notify；失败文案给出手动复制的可行路径。 */
  copy: (text: string) => Promise<void>
}

export function useXhsClipboard(notify: (message: string) => void): UseXhsClipboard {
  const copying = ref(false)

  async function copy(text: string): Promise<void> {
    if (copying.value) return
    copying.value = true
    try {
      await copyWithFallback(text)
      notify('已复制笔记内容')
    } catch {
      notify('复制失败，请手动选择文本复制')
    } finally {
      copying.value = false
    }
  }

  return { copying, copy }
}
