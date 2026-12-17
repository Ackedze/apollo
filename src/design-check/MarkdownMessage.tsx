import React from 'react';
import { parseMarkdownBlocks, normalizeMarkdownSource, groupCollapsibleMarkdownSections } from "./markdown";
import { parseInlineTokens } from "./markdown-inline";

export type MarkdownReferenceHandler = (target: string, label: string, opener: HTMLButtonElement) => void;
export const MarkdownReferenceContext = React.createContext<{ targets: ReadonlySet<string>; open: MarkdownReferenceHandler } | null>(null);

function Inline({ text, depth = 0 }: { text: string; depth?: number }): React.ReactNode {
  const references = React.useContext(MarkdownReferenceContext);
  if (depth >= 16) return text;
  return parseInlineTokens(text).map((token: any, index: number) => {
    const content = <Inline text={token.text} depth={depth + 1} />;
    if (token.type === 'strong') return <strong className="md-strong" key={index}>{content}</strong>;
    if (token.type === 'em') return <em className="md-em" key={index}>{content}</em>;
    if (token.type === 'code') return <code className="md-code-inline" key={index}>{token.text}</code>;
    if (token.type === 'break') return <br className="md-line-break" key={index} />;
    if (token.type === 'link') {
      if (token.href) return <a className="md-link" href={token.href} target="_blank" rel="noopener noreferrer" key={index}>{content}</a>;
      if (references?.targets.has(token.target)) return <button type="button" className="md-reference md-reference-button"
        title={`Открыть источник: ${token.text}`} aria-label={`Открыть источник: ${token.text}`} aria-haspopup="dialog" key={index}
        onClick={event => references.open(token.target, token.text, event.currentTarget)}>Источник →</button>;
      return <span className="md-reference" title={token.target} key={index}>{content}</span>;
    }
    return <React.Fragment key={index}>{token.text}</React.Fragment>;
  });
}
function Block({ block, headingTitles }: { block: any; headingTitles?: Readonly<Record<string, string>> }) {
  const tooltipId = React.useId();
  if (block.type === 'heading') {
    const tag = `h${block.depth}`;
    const ruleId = headingTitles?.[block.text], properties: any = { className: `md-h${block.depth}` };
    if (ruleId) { properties.className += ' md-rule-heading'; properties.tabIndex = 0; properties['aria-describedby'] = tooltipId; }
    return <div className={`md-block md-block--h${block.depth}`}>{React.createElement(tag, properties,
      <Inline text={block.text} />, ruleId && <span className="md-rule-tooltip" id={tooltipId} role="tooltip">{ruleId}</span>)}</div>;
  }
  if (block.type === 'paragraph') return <div className="md-block md-block--paragraph"><p className="md-p"><Inline text={block.text} /></p></div>;
  if (block.type === 'quote') return <div className="md-block md-block--quote"><blockquote className="md-quote"><Inline text={block.text} /></blockquote></div>;
  if (block.type === 'divider') return <div className="md-block md-block--divider"><hr className="md-divider" /></div>;
  if (block.type === 'code') return <div className="md-block md-block--code"><pre className="md-pre"><code>{block.code}</code></pre></div>;
  if (block.type === 'collapsible') return <details className="md-block md-collapsible"><summary className="md-collapsible__summary"><Inline text={block.title} /></summary>
    <div className="md-collapsible__content">{block.children.map((child: any, index: number) => <Block block={child} headingTitles={headingTitles} key={index} />)}</div></details>;
  if (block.type === 'table') return <div className="md-block md-block--table"><div className="md-table-scroll"><table className="md-table">
    <thead><tr className="md-tr">{block.headers.map((text: string, index: number) => <th className="md-th" scope="col" key={index}><Inline text={text} /></th>)}</tr></thead>
    <tbody>{block.rows.map((row: string[], index: number) => <tr className="md-tr" key={index}>{row.map((text, cell) => <td className="md-td" key={cell}><Inline text={text} /></td>)}</tr>)}</tbody>
  </table></div></div>;
  if (block.type === 'list') {
    const tag = block.ordered ? 'ol' : 'ul';
    return <div className="md-block md-block--list">{React.createElement(tag, { className: 'md-list' }, block.items.map((text: string, index: number) => <li className="md-list-item" key={index}>
      <span className={`md-list-marker${block.ordered ? ' numbered' : ''}`} aria-hidden="true">{block.ordered ? `${index + 1}.` : '–'}</span><span className="md-list-content"><Inline text={text} /></span>
    </li>))}</div>;
  }
  return null;
}
export function MarkdownMessage({ text, headingTitles }: { text: string; headingTitles?: Readonly<Record<string, string>> }) {
  const blocks = groupCollapsibleMarkdownSections(parseMarkdownBlocks(normalizeMarkdownSource(text)));
  return <div className="markdown-root">{blocks.map((block: any, index: number) => <Block block={block} headingTitles={headingTitles} key={index} />)}</div>;
}
