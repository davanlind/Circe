import React from 'react';

/** **bold** inside a line; everything else is shown as written. */
const inline = (line: string): React.ReactNode[] =>
    line.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((piece, i) => (
        piece.startsWith('**') && piece.endsWith('**') && piece.length > 4
            ? <strong key={i} className="font-bold">{piece.slice(2, -2)}</strong>
            : <React.Fragment key={i}>{piece}</React.Fragment>
    ));

type Block = { list: boolean; lines: string[] };

/**
 * Circe's words: paragraphs, and lists of lines starting with "- ". React
 * escapes all of it, so a reply can never bring markup or links of its own.
 */
export const SpellText: React.FC<{ text: string }> = ({ text }) => {
    const blocks: Block[] = [];
    for (const raw of text.split('\n')) {
        const line = raw.trim().replace(/^#{1,6}\s+/, '');
        const list = /^[-*•]\s+/.test(line);
        const last = blocks[blocks.length - 1];
        if (!line) blocks.push({ list: false, lines: [] });
        else if (last && last.list === list && last.lines.length > 0) last.lines.push(list ? line.replace(/^[-*•]\s+/, '') : line);
        else blocks.push({ list, lines: [list ? line.replace(/^[-*•]\s+/, '') : line] });
    }
    return (
        <div className="space-y-2 text-body leading-relaxed">
            {blocks.filter((block) => block.lines.length > 0).map((block, i) => (block.list ? (
                <ul key={i} className="space-y-1">
                    {block.lines.map((line, j) => (
                        <li key={j} className="flex gap-2.5">
                            <span aria-hidden="true" className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rotate-45 bg-hearth" />
                            <span className="min-w-0">{inline(line)}</span>
                        </li>
                    ))}
                </ul>
            ) : (
                <p key={i}>
                    {block.lines.map((line, j) => <React.Fragment key={j}>{j > 0 && <br />}{inline(line)}</React.Fragment>)}
                </p>
            )))}
        </div>
    );
};

export default SpellText;
