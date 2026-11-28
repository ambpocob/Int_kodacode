import path from 'node:path';

/** Извлечение текста из загруженных файлов: TXT, DOCX, PDF. */

export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ParseError';
  }
}

function decodeText(buffer: Buffer): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  const broken = (utf8.match(/\uFFFD/g) ?? []).length;
  // Если UTF-8 «не сошёлся» — почти наверняка это Windows-1251.
  if (broken > 3 && broken / Math.max(1, utf8.length) > 0.001) {
    try {
      return new TextDecoder('windows-1251').decode(buffer);
    } catch {
      // ignore
    }
  }
  return utf8.replace(/^\uFEFF/, '');
}

async function parsePdf(buffer: Buffer): Promise<string> {
  // pdfjs-dist поставляется как ESM; типы для legacy-сборки неполные.
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as {
    getDocument: (options: Record<string, unknown>) => { promise: Promise<PdfDocument> };
  };

  interface PdfTextItem {
    str?: string;
    hasEOL?: boolean;
  }
  interface PdfPage {
    getTextContent: () => Promise<{ items: PdfTextItem[] }>;
  }
  interface PdfDocument {
    numPages: number;
    getPage: (index: number) => Promise<PdfPage>;
    destroy: () => Promise<void>;
  }

  let document: PdfDocument;
  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      isEvalSupported: false,
      disableFontFace: true,
    }).promise;
  } catch (error) {
    const message = String(error);
    if (/password/i.test(message)) {
      throw new ParseError('PDF защищён паролем. Сохраните копию без защиты и загрузите снова.');
    }
    throw new ParseError('Не удалось прочитать PDF. Проверьте, что файл не повреждён.');
  }

  const parts: string[] = [];
  try {
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const content = await page.getTextContent();
      let line = '';
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        line += item.str;
        if (item.hasEOL) {
          parts.push(line.trim());
          line = '';
        } else if (line && !line.endsWith(' ') && item.str && !item.str.startsWith(' ')) {
          line += ' ';
        }
      }
      if (line.trim()) parts.push(line.trim());
      parts.push('');
    }
  } finally {
    await document.destroy().catch(() => undefined);
  }

  return parts.join('\n').trim();
}

async function parseDocx(buffer: Buffer): Promise<string> {
  const mammoth = await import('mammoth');
  try {
    const result = await mammoth.extractRawText({ buffer });
    return result.value.trim();
  } catch {
    throw new ParseError('Не удалось прочитать DOCX. Проверьте, что файл не повреждён.');
  }
}

export interface ParsedFile {
  text: string;
  filename: string;
  kind: 'txt' | 'docx' | 'pdf';
}

export async function extractText(filename: string, buffer: Buffer): Promise<ParsedFile> {
  const extension = path.extname(filename).toLowerCase();
  const kind = extension.replace('.', '');

  let text = '';
  if (extension === '.txt' || extension === '.md' || extension === '.text') {
    text = decodeText(buffer);
  } else if (extension === '.docx') {
    text = await parseDocx(buffer);
  } else if (extension === '.pdf') {
    text = await parsePdf(buffer);
  } else {
    throw new ParseError('Поддерживаются только файлы DOCX, PDF и TXT.');
  }

  text = text.replace(/\u0000/g, '').replace(/[ \t]+\n/g, '\n').trim();
  if (!text) {
    throw new ParseError('В файле не нашлось текста. Возможно, это сканированная копия без текстового слоя.');
  }

  return {
    text,
    filename,
    kind: kind === 'docx' ? 'docx' : kind === 'pdf' ? 'pdf' : 'txt',
  };
}
