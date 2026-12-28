/**
 * Markdown 编辑器：textarea 编辑 + 扩展工具栏 + 剪贴板图片内联粘贴上传 + 编辑/分屏/预览三态切换。
 * 用于「手动创作画布」，所有渲染经由无外部依赖的安全转义渲染器输出。
 */

import {
  Code,
  Columns,
  Eye,
  ImageSquare,
  LinkSimple,
  ListBullets,
  ListNumbers,
  Minus,
  PencilSimple,
  Quotes,
  Table,
  TextB,
  TextH,
  TextItalic,
} from '@phosphor-icons/react'
import { useRef, useState } from 'react'
import { applyMarkdownAction, insertMarkdownText, renderMarkdown, type MarkdownAction } from './markdown'
import { extractImageFilesFromClipboard } from './pasteImages'

type EditorMode = 'edit' | 'split' | 'preview'

interface ToolbarButton {
  key: MarkdownAction
  label: string
  icon: React.ReactNode
}

const TOOLBAR: ToolbarButton[] = [
  { key: 'heading', label: '标题', icon: <TextH aria-hidden="true" size={15} /> },
  { key: 'bold', label: '加粗', icon: <TextB aria-hidden="true" size={15} /> },
  { key: 'italic', label: '斜体', icon: <TextItalic aria-hidden="true" size={15} /> },
  { key: 'quote', label: '引用', icon: <Quotes aria-hidden="true" size={15} /> },
  { key: 'bullet', label: '无序列表', icon: <ListBullets aria-hidden="true" size={15} /> },
  { key: 'ordered', label: '有序列表', icon: <ListNumbers aria-hidden="true" size={15} /> },
  { key: 'hr', label: '分割线', icon: <Minus aria-hidden="true" size={15} /> },
  { key: 'table', label: '插入表格', icon: <Table aria-hidden="true" size={15} /> },
  { key: 'link', label: '插入链接', icon: <LinkSimple aria-hidden="true" size={15} /> },
  { key: 'code', label: '行内代码', icon: <Code aria-hidden="true" size={15} /> },
]

function altFromFileName(name: string): string {
  const stem = name.replace(/\.[^.]+$/, '').replace(/[\[\]()]/g, '').trim()
  return stem || '配图'
}

export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  onUploadImage,
  onToast,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** 上传剪贴板粘贴或本地选取的图片，返回可安全嵌入 Markdown 的相对/绝对 URL。 */
  onUploadImage?: (file: File) => Promise<string>
  onToast?: (message: string, tone?: 'info' | 'success' | 'warning') => void
}) {
  const [mode, setMode] = useState<EditorMode>('edit')
  const [uploadingImage, setUploadingImage] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)

  const restoreSelection = (start: number, end: number) => {
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(start, end)
    })
  }

  const apply = (key: MarkdownAction) => {
    const el = textareaRef.current
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    const result = applyMarkdownAction(value, start, end, key)
    onChange(result.value)
    if (mode === 'preview') setMode('edit')
    restoreSelection(result.selectionStart, result.selectionEnd)
  }

  const uploadAndInsertFiles = async (files: File[]) => {
    if (files.length === 0) return
    if (!onUploadImage) {
      onToast?.('当前未连接本地素材库，无法直接上传粘贴图片；请使用图片 URL 语法插入。', 'warning')
      return
    }
    const el = textareaRef.current
    let start = el?.selectionStart ?? value.length
    let end = el?.selectionEnd ?? value.length
    let currentValue = value
    setUploadingImage(true)
    try {
      let insertedCount = 0
      for (const file of files) {
        const url = await onUploadImage(file)
        const snippet = `\n![${altFromFileName(file.name)}](${url})\n`
        const next = insertMarkdownText(currentValue, start, end, snippet)
        currentValue = next.value
        start = next.selectionStart
        end = next.selectionEnd
        insertedCount += 1
      }
      onChange(currentValue)
      if (mode === 'preview') setMode('split')
      restoreSelection(start, end)
      onToast?.(`已上传并插入 ${insertedCount} 张图片`, 'success')
    } catch (cause) {
      onToast?.(cause instanceof Error ? cause.message : '图片上传失败，请确认本地服务已连接', 'warning')
    } finally {
      setUploadingImage(false)
    }
  }

  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const images = extractImageFilesFromClipboard(event.clipboardData)
    if (images.length === 0) return
    event.preventDefault()
    void uploadAndInsertFiles(images)
  }

  const handleImageButton = () => {
    if (onUploadImage) {
      imageInputRef.current?.click()
    } else {
      apply('image')
    }
  }

  const handlePickImage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []).filter((f) => f.type.startsWith('image/'))
    event.target.value = ''
    if (files.length > 0) void uploadAndInsertFiles(files)
  }

  const previewHtml =
    renderMarkdown(value) || '<p class="pa-markdown-editor__empty">（暂无内容，切换到编辑模式开始写作）</p>'

  return (
    <div className="pa-markdown-editor">
      <div className="pa-markdown-editor__toolbar" role="toolbar" aria-label="Markdown 工具栏">
        {TOOLBAR.map((btn) => (
          <button
            key={btn.key}
            type="button"
            className="pa-icon-button"
            title={btn.label}
            aria-label={btn.label}
            onClick={() => apply(btn.key)}
          >
            {btn.icon}
          </button>
        ))}
        <button
          type="button"
          className="pa-icon-button"
          title={onUploadImage ? '插入本地图片（或直接 Ctrl+V 粘贴图片）' : '插入图片链接'}
          aria-label={onUploadImage ? '插入本地图片' : '插入图片链接'}
          disabled={uploadingImage}
          onClick={handleImageButton}
        >
          <ImageSquare aria-hidden="true" size={15} />
        </button>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          hidden
          onChange={handlePickImage}
        />

        {uploadingImage && (
          <span className="pa-markdown-editor__status" role="status" aria-live="polite">
            正在上传图片…
          </span>
        )}

        <div className="pa-markdown-editor__modes" role="group" aria-label="编辑视图切换">
          <button
            type="button"
            className="pa-icon-button pa-markdown-editor__mode-btn"
            data-active={mode === 'edit'}
            aria-pressed={mode === 'edit'}
            title="纯编辑"
            aria-label="纯编辑"
            onClick={() => setMode('edit')}
          >
            <PencilSimple aria-hidden="true" size={15} />
          </button>
          <button
            type="button"
            className="pa-icon-button pa-markdown-editor__mode-btn"
            data-active={mode === 'split'}
            aria-pressed={mode === 'split'}
            title="左右分屏实时预览"
            aria-label="左右分屏实时预览"
            onClick={() => setMode('split')}
          >
            <Columns aria-hidden="true" size={15} />
          </button>
          <button
            type="button"
            className="pa-icon-button pa-markdown-editor__mode-btn"
            data-active={mode === 'preview'}
            aria-pressed={mode === 'preview'}
            title="纯预览"
            aria-label="纯预览"
            onClick={() => setMode('preview')}
          >
            <Eye aria-hidden="true" size={15} />
          </button>
        </div>
      </div>

      {mode === 'edit' && (
        <textarea
          ref={textareaRef}
          id="pa-manual-content"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onPaste={handlePaste}
          placeholder={placeholder}
        />
      )}

      {mode === 'split' && (
        <div className="pa-markdown-editor__split">
          <textarea
            ref={textareaRef}
            id="pa-manual-content"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onPaste={handlePaste}
            placeholder={placeholder}
          />
          <div
            className="pa-markdown-editor__preview-body"
            aria-label="Markdown 实时预览"
            dangerouslySetInnerHTML={{ __html: previewHtml }}
          />
        </div>
      )}

      {mode === 'preview' && (
        <div
          className="pa-markdown-editor__preview-body"
          aria-label="Markdown 预览"
          dangerouslySetInnerHTML={{ __html: previewHtml }}
        />
      )}
    </div>
  )
}
