/**
 * 知乎创作台双路径剪贴板（C3 自 ZhihuPublishPanel.copyWithFallback 抽取，工具栏
 * 「复制全文」与发布面板「复制问题+正文 / 复制标题+正文+话题」共用；与 xhs 批次不同，
 * 本卡同切 PublishPanel 消费侧——域内无双实现窗口期，改动只落此一处）。
 *
 * 路径一 navigator.clipboard API；不可用/被拒时路径二 execCommand 兜底；
 * 兜底仍失败如实抛错（不假装已复制）。copying 防重入，notify 只接真实结果；
 * 失败 toast 走既有无圆点胶囊通道（.zhihu-toast），不伪装成功态。
 */
import { ref } from 'vue'
import type { Ref } from 'vue'

/** 双路径写入（ZhihuPublishPanel.copyWithFallback 原样迁出，行为不变）。 */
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

export interface UseZhihuClipboard {
  copying: Ref<boolean>
  /** 防重入写入 + 结果 notify；失败文案给出手动复制的可行路径。 */
  copy: (text: string) => Promise<void>
}

export function useZhihuClipboard(notify: (message: string) => void): UseZhihuClipboard {
  const copying = ref(false)

  async function copy(text: string): Promise<void> {
    if (copying.value) return
    copying.value = true
    try {
      await copyWithFallback(text)
      notify('已复制内容')
    } catch {
      notify('复制失败，请手动选择文本复制')
    } finally {
      copying.value = false
    }
  }

  return { copying, copy }
}
