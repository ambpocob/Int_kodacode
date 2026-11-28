import { Fragment } from 'react';
import type { DiffBlock } from '../types';
import { splitParagraphs } from '../lib/text';

export function DiffText({ blocks, strict }: { blocks: DiffBlock[]; strict?: boolean }) {
  if (!blocks.length) {
    return <p className="muted">Пока нет результата.</p>;
  }

  return (
    <div className={`doc-text${strict ? ' is-strict' : ''}`}>
      {blocks.map((block, blockIndex) => (
        <p key={blockIndex}>
          {block.segs.map((segment, segmentIndex) => (
            <Fragment key={segmentIndex}>
              {segmentIndex > 0 ? ' ' : null}
              {segment.c ? <mark>{segment.t}</mark> : segment.t}
            </Fragment>
          ))}
        </p>
      ))}
    </div>
  );
}

export function SourceText({ text }: { text: string }) {
  const paragraphs = splitParagraphs(text);
  return (
    <div className="doc-text">
      {paragraphs.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </div>
  );
}
