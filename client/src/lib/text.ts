/** Клиентская копия разбиения на абзацы — только для отображения исходника. */

export function splitParagraphs(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  const blocks = normalized.split(/\n\s*\n/);
  const out: string[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean);
    if (!lines.length) continue;

    let buffer = '';
    for (const line of lines) {
      if (!buffer) {
        buffer = line;
        continue;
      }
      const prevClosed = /[.!?…:;»"”)]$/.test(buffer);
      const nextLower = /^[а-яёa-z(«"„\d]/.test(line);
      if (!prevClosed && (nextLower || buffer.length > 60)) {
        buffer += ' ' + line;
      } else {
        out.push(buffer);
        buffer = line;
      }
    }
    if (buffer) out.push(buffer);
  }

  return out;
}
