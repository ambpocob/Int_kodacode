import { AlignmentType, Document, Packer, Paragraph, TextRun } from 'docx';
import { splitParagraphs } from './text.js';

/** Экспорт результата в DOCX (ТЗ п. 5.7). */

const FONT = 'Times New Roman';
const SIZE = 28; // половина пункта → 14 pt

function looksLikeHeading(paragraph: string): boolean {
  const words = paragraph.split(/\s+/).length;
  if (paragraph.length > 90 || words > 10) return false;
  if (/[.,;:!?…]$/.test(paragraph)) return false;
  if (!/^[А-ЯЁA-Z0-9«"]/.test(paragraph)) return false;
  return true;
}

export async function buildDocx(text: string): Promise<Buffer> {
  const paragraphs = splitParagraphs(text);

  const children = paragraphs.map((paragraph) =>
    looksLikeHeading(paragraph)
      ? new Paragraph({
          spacing: { before: 240, after: 120 },
          children: [new TextRun({ text: paragraph, bold: true, font: FONT, size: SIZE })],
        })
      : new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          spacing: { line: 360, after: 120 },
          indent: { firstLine: 709 },
          children: [new TextRun({ text: paragraph, font: FONT, size: SIZE })],
        }),
  );

  const document = new Document({
    creator: 'Текст по-человечески',
    title: 'Обработанный текст',
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1134, right: 850, bottom: 1134, left: 1701 },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(document);
}
