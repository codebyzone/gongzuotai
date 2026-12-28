import { describe, expect, it } from 'vitest'
import { applyMarkdownAction, insertMarkdownText, renderMarkdown, sanitizeImageUrl } from './markdown'

describe('renderMarkdown', () => {
  it('renders headings, emphasis, links and escapes raw HTML', () => {
    const html = renderMarkdown('# 标题\n\n**加粗** 和 *斜体* 和 [链接](https://x.com)\n\n<script>alert(1)</script>')
    expect(html).toContain('<h1>标题</h1>')
    expect(html).toContain('<strong>加粗</strong>')
    expect(html).toContain('<em>斜体</em>')
    expect(html).toContain('<a href="https://x.com" target="_blank" rel="noreferrer">链接</a>')
    // Raw HTML is escaped, never injected.
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })

  it('renders blockquote, lists and horizontal rule', () => {
    const html = renderMarkdown('> 引用\n\n- 甲\n- 乙\n\n1. 一\n2. 二\n\n---')
    expect(html).toContain('<blockquote>引用</blockquote>')
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>甲</li>')
    expect(html).toContain('<ol>')
    expect(html).toContain('<li>一</li>')
    expect(html).toContain('<hr />')
  })

  it('renders fenced code blocks and pipe tables with HTML escaping', () => {
    const md = [
      '```ts',
      'const a = "<tag>"',
      '```',
      '',
      '| 指标 | 数值 |',
      '| --- | --- |',
      '| **包体** | `4.5 MB` |',
    ].join('\n')
    const html = renderMarkdown(md)
    expect(html).toContain('<pre><code>const a = &quot;&lt;tag&gt;&quot;</code></pre>')
    expect(html).toContain('<table><thead><tr><th>指标</th><th>数值</th></tr></thead>')
    expect(html).toContain('<tbody><tr><td><strong>包体</strong></td><td><code>4.5 MB</code></td></tr></tbody></table>')
  })

  it('renders safe images and blocks unsafe image schemes including svg/javascript', () => {
    const okHost = renderMarkdown('![封面](/api/paipiange.asset?id=abc_123)')
    expect(okHost).toContain('<img class="pa-md-img" src="/api/paipiange.asset?id=abc_123" alt="封面"')

    const okHttps = renderMarkdown('![示例](https://example.com/a.png)')
    expect(okHttps).toContain('src="https://example.com/a.png"')

    const blockedJs = renderMarkdown('![x](javascript:alert(1))')
    expect(blockedJs).not.toContain('<img')
    expect(blockedJs).toContain('已拦截不安全图片链接')

    const blockedSvg = renderMarkdown('![x](data:image/svg+xml;base64,PHN2Zz4=)')
    expect(blockedSvg).not.toContain('<img')
    expect(sanitizeImageUrl('data:image/png;base64,iVBORw0KGgo=')).toMatch(/^data:image\/png/)
  })

  it('neutralizes javascript: and other unsafe URL schemes in links', () => {
    const js = renderMarkdown('[点我](javascript:alert(1))')
    expect(js).not.toContain('javascript:')
    expect(js).toContain('<a href="#')

    const data = renderMarkdown('[x](data:text/html;base64,xxx)')
    expect(data).not.toContain('data:')

    const vb = renderMarkdown('[x](vbscript:msgbox(1))')
    expect(vb).not.toContain('vbscript:')
  })

  it('escapes quotes so URLs cannot break out of the href attribute', () => {
    const html = renderMarkdown('[x](" onmouseover="alert(1))')
    expect(html).toContain('&quot;')
    // 引号被转义后无法形成独立的 onmouseover 属性
    expect(html).not.toContain('onmouseover="alert')
  })
})

describe('applyMarkdownAction / insertMarkdownText', () => {
  it('wraps the selection for bold', () => {
    const result = applyMarkdownAction('hello world', 0, 5, 'bold')
    expect(result.value).toBe('**hello** world')
    expect(result.selectionStart).toBe(2)
    expect(result.selectionEnd).toBe(7)
  })

  it('uses fallback text when nothing is selected', () => {
    const result = applyMarkdownAction('', 0, 0, 'bold')
    expect(result.value).toBe('**加粗文字**')
  })

  it('builds a link around the selection', () => {
    const result = applyMarkdownAction('点击 这里 查看', 3, 5, 'link')
    expect(result.value).toBe('点击 [这里](https://) 查看')
  })

  it('supports ordered list, hr, table, image and snippet insertion', () => {
    expect(applyMarkdownAction('', 0, 0, 'ordered').value).toBe('\n1. 编号条目')
    expect(applyMarkdownAction('a', 1, 1, 'hr').value).toBe('a\n\n---\n\n')
    expect(applyMarkdownAction('', 0, 0, 'table').value).toContain('| 列 1 | 列 2 |')
    expect(applyMarkdownAction('配图', 0, 2, 'image').value).toBe('![配图](https://)')
    const inserted = insertMarkdownText('前文后文', 2, 2, '![图](/api/paipiange.asset?id=1)')
    expect(inserted.value).toBe('前文![图](/api/paipiange.asset?id=1)后文')
    expect(inserted.selectionStart).toBe(inserted.selectionEnd)
  })
})
