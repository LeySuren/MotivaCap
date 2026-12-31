/**
 * Deterministic bidirectional Markdown <-> TipTap HTML codec.
 * Supports: headings (h1-h3), paragraphs, bold, italic, strike, highlight (==...==),
 * inline code, fenced code blocks, blockquotes, bullet lists, ordered lists,
 * GFM task lists (- [ ] / - [x]), horizontal rules, links, images (preserving
 * rollidea://asset/<id> via data-asset-src), and [[WikiLinks]].
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function unescapeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

export type AssetUrlResolver = (assetId: string) => string | undefined;

function renderInlineMarkdownToHtml(text: string, resolveAssetUrl?: AssetUrlResolver): string {
  // Protect inline code spans first
  const codePlaceholders: string[] = [];
  let s = text.replace(/`([^`]+)`/g, (_, code: string) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Protect images ![alt](src)
  const imgPlaceholders: string[] = [];
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt: string, rawSrc: string) => {
    const idx = imgPlaceholders.length;
    let displaySrc = rawSrc;
    let assetAttr = '';
    const match = rawSrc.match(/^rollidea:\/\/asset\/([A-Za-z0-9_-]+)$/);
    if (match) {
      assetAttr = ` data-asset-src="${escapeHtml(rawSrc)}"`;
      displaySrc = resolveAssetUrl?.(match[1]) ?? rawSrc;
    }
    imgPlaceholders.push(
      `<img src="${escapeHtml(displaySrc)}" alt="${escapeHtml(alt)}"${assetAttr} />`
    );
    return `\u0000IMG${idx}\u0000`;
  });

  // Protect links [label](href)
  const linkPlaceholders: string[] = [];
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, href: string) => {
    const idx = linkPlaceholders.length;
    linkPlaceholders.push(`<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`);
    return `\u0000LINK${idx}\u0000`;
  });

  s = escapeHtml(s);

  // Formatting marks
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/~~([^~]+)~~/g, '<s>$1</s>');
  s = s.replace(/==([^=]+)==/g, '<mark>$1</mark>');
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');

  // Restore placeholders
  s = s.replace(/\u0000LINK(\d+)\u0000/g, (_, i: string) => linkPlaceholders[Number(i)]);
  s = s.replace(/\u0000IMG(\d+)\u0000/g, (_, i: string) => imgPlaceholders[Number(i)]);
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i: string) => codePlaceholders[Number(i)]);

  return s;
}

export function markdownToTipTapHtml(md: string, resolveAssetUrl?: AssetUrlResolver): string {
  const normalized = md.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '<p></p>';

  const lines = normalized.split('\n');
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```(\w*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1];
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const langClass = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      blocks.push(`<pre><code${langClass}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Standalone image line
    const imgLineMatch = line.trim().match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (imgLineMatch) {
      const alt = imgLineMatch[1];
      const rawSrc = imgLineMatch[2];
      const assetMatch = rawSrc.match(/^rollidea:\/\/asset\/([A-Za-z0-9_-]+)$/);
      const displaySrc = assetMatch ? (resolveAssetUrl?.(assetMatch[1]) ?? rawSrc) : rawSrc;
      const assetAttr = assetMatch ? ` data-asset-src="${escapeHtml(rawSrc)}"` : '';
      blocks.push(`<img src="${escapeHtml(displaySrc)}" alt="${escapeHtml(alt)}"${assetAttr} />`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push('<hr />');
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push(`<h${level}>${renderInlineMarkdownToHtml(headingMatch[2], resolveAssetUrl)}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      const inner = quoteLines
        .map((q) => `<p>${renderInlineMarkdownToHtml(q, resolveAssetUrl)}</p>`)
        .join('');
      blocks.push(`<blockquote>${inner}</blockquote>`);
      continue;
    }

    // Task list
    if (/^[-*+]\s+\[([ xX])\]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+\[([ xX])\]\s+/.test(lines[i])) {
        const m = lines[i].match(/^[-*+]\s+\[([ xX])\]\s+(.*)$/)!;
        const checked = m[1].toLowerCase() === 'x';
        items.push(
          `<li data-type="taskItem" data-checked="${checked ? 'true' : 'false'}"><p>${renderInlineMarkdownToHtml(m[2], resolveAssetUrl)}</p></li>`
        );
        i += 1;
      }
      blocks.push(`<ul data-type="taskList">${items.join('')}</ul>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i]) && !/^[-*+]\s+\[([ xX])\]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^[-*+]\s+/, '');
        items.push(`<li><p>${renderInlineMarkdownToHtml(content, resolveAssetUrl)}</p></li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\d+\.\s+/, '');
        items.push(`<li><p>${renderInlineMarkdownToHtml(content, resolveAssetUrl)}</p></li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^```/.test(lines[i]) &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !lines[i].startsWith('>') &&
      !/^[-*+]\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i]) &&
      !/^(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i].trim()) &&
      !/^!\[([^\]]*)\]\(([^)\s]+)\)$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      `<p>${paraLines.map((pl) => renderInlineMarkdownToHtml(pl, resolveAssetUrl)).join('<br />')}</p>`
    );
  }

  return blocks.join('');
}

function serializeInlineNodes(node: Node, urlToAssetId?: Map<string, string>): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? '';
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  const childrenText = () =>
    Array.from(el.childNodes)
      .map((child) => serializeInlineNodes(child, urlToAssetId))
      .join('');

  switch (tag) {
    case 'strong':
    case 'b': {
      const inner = childrenText();
      return inner ? `**${inner}**` : '';
    }
    case 'em':
    case 'i': {
      const inner = childrenText();
      return inner ? `*${inner}*` : '';
    }
    case 's':
    case 'del':
    case 'strike': {
      const inner = childrenText();
      return inner ? `~~${inner}~~` : '';
    }
    case 'mark': {
      const inner = childrenText();
      return inner ? `==${inner}==` : '';
    }
    case 'code': {
      const inner = el.textContent ?? '';
      return inner ? `\`${inner}\`` : '';
    }
    case 'a': {
      const href = el.getAttribute('href') ?? '';
      const inner = childrenText() || href;
      return href ? `[${inner}](${href})` : inner;
    }
    case 'img': {
      const alt = el.getAttribute('alt') ?? '';
      const explicitAsset = el.getAttribute('data-asset-src');
      const rawSrc = el.getAttribute('src') ?? '';
      const mappedId = urlToAssetId?.get(rawSrc);
      const canonicalSrc = explicitAsset || (mappedId ? `rollidea://asset/${mappedId}` : rawSrc);
      return canonicalSrc ? `![${alt}](${canonicalSrc})` : '';
    }
    case 'br':
      return '\n';
    default:
      return childrenText();
  }
}

function serializeBlockNode(node: Node, urlToAssetId?: Map<string, string>): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').trim();
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  switch (tag) {
    case 'h1':
      return `# ${serializeInlineNodes(el, urlToAssetId).trim()}`;
    case 'h2':
      return `## ${serializeInlineNodes(el, urlToAssetId).trim()}`;
    case 'h3':
      return `### ${serializeInlineNodes(el, urlToAssetId).trim()}`;
    case 'p': {
      const text = serializeInlineNodes(el, urlToAssetId);
      return text.trimEnd();
    }
    case 'img':
      return serializeInlineNodes(el, urlToAssetId);
    case 'hr':
      return '---';
    case 'pre': {
      const codeEl = el.querySelector('code');
      const className = codeEl?.getAttribute('class') ?? '';
      const langMatch = className.match(/language-(\w+)/);
      const lang = langMatch ? langMatch[1] : '';
      const codeText = codeEl ? codeEl.textContent ?? '' : el.textContent ?? '';
      return `\`\`\`${lang}\n${codeText.replace(/\n$/, '')}\n\`\`\``;
    }
    case 'blockquote': {
      const innerBlocks = Array.from(el.childNodes)
        .map((child) => serializeBlockNode(child, urlToAssetId))
        .filter(Boolean)
        .join('\n');
      return innerBlocks
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    }
    case 'ul': {
      const isTaskList = el.getAttribute('data-type') === 'taskList';
      const items = Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li) => {
          const text = Array.from(li.childNodes)
            .filter((child) => {
              if (child.nodeType === Node.ELEMENT_NODE) {
                const cEl = child as HTMLElement;
                if (cEl.tagName.toLowerCase() === 'label') return false;
              }
              return true;
            })
            .map((child) => serializeBlockNode(child, urlToAssetId))
            .filter(Boolean)
            .join(' ')
            .trim();

          if (isTaskList || li.getAttribute('data-type') === 'taskItem') {
            const checked = li.getAttribute('data-checked') === 'true';
            return `- [${checked ? 'x' : ' '}] ${text}`;
          }
          return `- ${text}`;
        });
      return items.join('\n');
    }
    case 'ol': {
      const items = Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li, idx) => {
          const text = Array.from(li.childNodes)
            .map((child) => serializeBlockNode(child, urlToAssetId))
            .filter(Boolean)
            .join(' ')
            .trim();
          return `${idx + 1}. ${text}`;
        });
      return items.join('\n');
    }
    case 'div': {
      const inner = Array.from(el.childNodes)
        .map((child) => serializeBlockNode(child, urlToAssetId))
        .filter(Boolean)
        .join('\n\n');
      return inner;
    }
    default:
      return serializeInlineNodes(el, urlToAssetId).trim();
  }
}

export function tipTapHtmlToMarkdown(html: string, urlToAssetId?: Map<string, string>): string {
  if (!html || !html.trim()) return '';
  if (typeof DOMParser === 'undefined') {
    return unescapeHtml(html.replace(/<[^>]+>/g, '')).trim();
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const blocks = Array.from(doc.body.childNodes)
    .map((node) => serializeBlockNode(node, urlToAssetId))
    .filter((block) => block.trim().length > 0);

  return blocks.join('\n\n').trim();
}

export { toggleTaskCheckboxInMarkdown } from '@/core/taskToggle';
