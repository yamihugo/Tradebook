/**
 * Text that is measured before it is drawn.
 *
 * The canvas painter never hands `maxWidth` to `fillText`: that argument
 * squeezes a line to fit instead of moving a word, so a long sentence ends as
 * a thinner sentence rather than a second line. Every block is wrapped here,
 * at the width the block actually has, and long tokens are broken between
 * characters so a pasted URL cannot run past a card.
 */
export function wrapCardText(ctx: CanvasRenderingContext2D, value: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of value.trim().split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= width) { line = next; continue; }
      if (line) { lines.push(line); line = ""; }
      for (const character of word) {
        if (line && ctx.measureText(line + character).width > width) { lines.push(line); line = ""; }
        line += character;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}
