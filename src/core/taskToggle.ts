/**
 * Toggles the Nth GFM task checkbox (- [ ] / - [x]) in raw Markdown.
 * Kept in a zero-dependency micro-module so optimistic checkbox toggling stays
 * synchronous (0ms) without pulling markdownCodec's YAML/TipTap serializers into the entry chunk.
 */
export function toggleTaskCheckboxInMarkdown(md: string, targetTaskIndex: number): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let seen = 0;
  const nextLines = lines.map((line) => {
    const match = line.match(/^(\s*[-*+]\s+\[)([ xX])(\]\s+.*)$/);
    if (!match) return line;
    if (seen === targetTaskIndex) {
      seen += 1;
      const nextMark = match[2].toLowerCase() === 'x' ? ' ' : 'x';
      return `${match[1]}${nextMark}${match[3]}`;
    }
    seen += 1;
    return line;
  });
  return nextLines.join('\n');
}
