/**
 * 轻量内联 Markdown 渲染器（无外部依赖，客户端单 chunk 内联）。
 * 覆盖写作常用语法：标题、加粗、斜体、行内代码、代码块、引用、无序/有序列表、
 * 表格、图片、链接、分隔线、段落。用于「手动创作画布」的实时预览与工具羊毛渲染。
 */

export type MarkdownAction =
  | 'bold'
  | 'italic'
  | 'heading'
  | 'quote'
  | 'bullet'
  | 'ordered'
  | 'hr'
  | 'table'
  | 'link'
  | 'image'
  | 'code'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * 只放行安全的链接协议（http/https/mailto）与相对/锚点链接，
 * 拦截 `javascript:`、`data:`、`vbscript:` 等可用于 XSS 的危险协议。
 */
function sanitizeUrl(raw: string): string {
  const url = raw.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^(https?|mailto):/i.test(url)) return '#'
  return url
}

/**
 * 只放行安全的图片地址：http(s) URL、本机 Host 素材相对路径（`/api/paipiange.`、`./`、`../`）
 * 以及常见光栅图 base64（明确禁止 `data:image/svg+xml`、`javascript:`、`data:text/html`）。
 */
export function sanitizeImageUrl(raw: string): string {
  const url = raw.trim()
  if (!url) return ''
  if (/^https?:\/\//i.test(url)) return url
  if (/^\/api\/paipiange\.[a-z0-9._/?=&%-]+$/i.test(url)) return url
  if (/^\.\.?\/[^\s"'<>]+$/.test(url)) return url
  if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(url)) return url
  return ''
}

function decodeAttrEntities(raw: string): string {
  return raw.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
}

function renderInline(value: string): string {
  const escaped = escapeHtml(value)
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/_([^_]+)_/g, '<em>$1</em>')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_all, alt: string, url: string) => {
      const safe = sanitizeImageUrl(decodeAttrEntities(url))
      if (!safe) return `<span class="pa-md-img-blocked">[已拦截不安全图片链接]</span>`
      return `<img class="pa-md-img" src="${escapeHtml(safe)}" alt="${alt}" loading="lazy" decoding="async" />`
    })
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_all, text: string, url: string) => {
      // url 已先经 escapeHtml，反转义 &amp; 后再校验协议，避免 javascript: 绕过；
      // 校验通过后再转义一次，确保引号等无法逃出 href 属性。
      const safe = escapeHtml(sanitizeUrl(decodeAttrEntities(url)))
      return `<a href="${safe}" target="_blank" rel="noreferrer">${text}</a>`
    })
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('|')) return false
  const cells = splitTableRow(trimmed)
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))
}

/**
 * Render a Markdown string to sanitized HTML. Pure function, no dangerouslySetInnerHTML
 * of raw input — all output is escaped first, then re-tagged.
 */
export function renderMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let inList: 'ul' | 'ol' | null = null
  let inCodeBlock = false
  let codeLines: string[] = []

  const closeList = () => {
    if (inList) {
      html.push(`</${inList}>`)
      inList = null
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]

    // Fenced code blocks (``` ... ```)
    if (/^\s*```/.test(line)) {
      closeList()
      if (!inCodeBlock) {
        inCodeBlock = true
        codeLines = []
      } else {
        html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
        inCodeBlock = false
        codeLines = []
      }
      continue
    }
    if (inCodeBlock) {
      codeLines.push(line)
      continue
    }

    // Blank line closes lists and starts a new paragraph boundary.
    if (!line.trim()) {
      closeList()
      continue
    }

    // Markdown pipe table: header row + separator row + 0..N body rows
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeList()
      const headers = splitTableRow(line)
      i += 1 // skip separator
      const rows: string[][] = []
      while (i + 1 < lines.length && lines[i + 1].trim() && lines[i + 1].includes('|')) {
        i += 1
        rows.push(splitTableRow(lines[i]))
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>`
      const tbody = rows.length
        ? `<tbody>${rows.map((row) => `<tr>${headers.map((_, idx) => `<td>${renderInline(row[idx] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>`
        : ''
      html.push(`<div class="pa-md-table-wrap"><table>${thead}${tbody}</table></div>`)
      continue
    }

    // Horizontal rule
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      closeList()
      html.push('<hr />')
      continue
    }

    // Headings
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      closeList()
      const level = heading[1].length
      html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`)
      continue
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      closeList()
      html.push(`<blockquote>${renderInline(line.replace(/^\s*>\s?/, ''))}</blockquote>`)
      continue
    }

    // Unordered list
    const ul = line.match(/^\s*[-*+]\s+(.*)$/)
    if (ul) {
      if (inList !== 'ul') { closeList(); html.push('<ul>'); inList = 'ul' }
      html.push(`<li>${renderInline(ul[1])}</li>`)
      continue
    }

    // Ordered list
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/)
    if (ol) {
      if (inList !== 'ol') { closeList(); html.push('<ol>'); inList = 'ol' }
      html.push(`<li>${renderInline(ol[1])}</li>`)
      continue
    }

    // Regular paragraph
    closeList()
    html.push(`<p>${renderInline(line)}</p>`)
  }

  if (inCodeBlock) {
    html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
  }

  closeList()
  return html.join('\n')
}

/**
 * Insert arbitrary Markdown text at the given selection range and place caret after it.
 */
export function insertMarkdownText(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  snippet: string,
): { value: string; selectionStart: number; selectionEnd: number } {
  const next = value.slice(0, selectionStart) + snippet + value.slice(selectionEnd)
  const caret = selectionStart + snippet.length
  return { value: next, selectionStart: caret, selectionEnd: caret }
}

/**
 * Insert a Markdown snippet around the current selection in a textarea.
 * Returns the new value and the selection range to restore.
 */
export function applyMarkdownAction(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  action: MarkdownAction,
): { value: string; selectionStart: number; selectionEnd: number } {
  const selected = value.slice(selectionStart, selectionEnd)

  const wrap = (prefix: string, suffix: string, fallback: string) => {
    const inner = selected || fallback
    const next = value.slice(0, selectionStart) + prefix + inner + suffix + value.slice(selectionEnd)
    return { value: next, selectionStart: selectionStart + prefix.length, selectionEnd: selectionStart + prefix.length + inner.length }
  }

  switch (action) {
    case 'bold': return wrap('**', '**', '加粗文字')
    case 'italic': return wrap('*', '*', '斜体文字')
    case 'heading': return wrap('\n## ', '', '小标题')
    case 'quote': return wrap('\n> ', '', '引用内容')
    case 'bullet': return wrap('\n- ', '', '列表项')
    case 'ordered': return wrap('\n1. ', '', '编号条目')
    case 'hr': return insertMarkdownText(value, selectionStart, selectionEnd, '\n\n---\n\n')
    case 'table': {
      const snippet = '\n| 列 1 | 列 2 |\n| --- | --- |\n| 内容 1 | 内容 2 |\n'
      return insertMarkdownText(value, selectionStart, selectionEnd, snippet)
    }
    case 'code': return wrap('`', '`', '代码')
    case 'link': {
      const inner = selected || '链接文字'
      const next = value.slice(0, selectionStart) + `[${inner}](https://)` + value.slice(selectionEnd)
      return { value: next, selectionStart: selectionStart + 1, selectionEnd: selectionStart + 1 + inner.length }
    }
    case 'image': {
      const alt = selected || '图片说明'
      const next = value.slice(0, selectionStart) + `![${alt}](https://)` + value.slice(selectionEnd)
      return { value: next, selectionStart: selectionStart + 2, selectionEnd: selectionStart + 2 + alt.length }
    }
  }
}
