import React, { useState } from 'react';
import { SmallButton } from './v3/ui-app/components/SmallButton';
import { MarkdownReferenceContext, type MarkdownReferenceHandler } from './MarkdownMessage';
import './AskAnswerActions.css';
const { askSources } = require('./controller');
const copyIcon = require('./ask-assets/copy.svg');
const upIcon = require('./ask-assets/up.svg');
const downIcon = require('./ask-assets/down.svg');
const upSelectedIcon = require('./ask-assets/up-selected.svg');
const downSelectedIcon = require('./ask-assets/down-selected.svg');

export async function copyAnswer(text: string) {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (_) {}
  const active = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text; field.readOnly = true;
  field.style.cssText = 'position:fixed;left:-10000px;top:0';
  document.body.appendChild(field);
  try { field.select(); return document.execCommand('copy'); }
  catch (_) { return false; }
  finally { field.remove(); if (active instanceof HTMLElement && active.isConnected) active.focus({ preventScroll: true }); }
}

export function AskAnswerActions({ text, reaction, sourceTargets, onRate, onAction, onOpenSource, children }: {
  text: string; reaction?: 'up' | 'down'; children: React.ReactNode;
  sourceTargets?: string[];
  onRate: (reaction: 'up' | 'down') => void;
  onAction: (kind: 'copy' | 'source' | 'help', url?: string) => void;
  onOpenSource?: MarkdownReferenceHandler;
}) {
  const [copyStatus, setCopyStatus] = useState('');
  const reference = onOpenSource && sourceTargets?.length ? {
    targets: new Set(sourceTargets),
    open: ((target, label, opener) => { onAction('source'); onOpenSource(target, label, opener); }) as MarkdownReferenceHandler,
  } : null;
  function linkAction(event: React.MouseEvent<HTMLDivElement>) {
    if (event.type === 'click' && event.button !== 0 || event.type === 'auxclick' && event.button !== 1) return;
    const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!anchor || !event.currentTarget.contains(anchor)) return;
    const source = askSources(text).sources.find((item: { url: string }) => item.url === anchor.href);
    onAction(source?.kind || 'source', anchor.href);
  }
  return <MarkdownReferenceContext.Provider value={reference}><div className="ask-answer-content" onClickCapture={linkAction} onAuxClickCapture={linkAction}>
    {children}
    <div className="ask-answer-actions" role="group" aria-label="Действия с ответом">
      <SmallButton className="ask-answer-copy" ariaLabel="Скопировать ответ" title={copyStatus || 'Скопировать ответ'} icon={<img src={copyIcon} alt=""/>} onPress={() => {
        void copyAnswer(text).then(copied => { setCopyStatus(copied ? 'Ответ скопирован' : 'Не удалось скопировать ответ'); if (copied) onAction('copy'); });
      }}/>
      <span className="ask-answer-separator" aria-hidden="true">·</span>
      {(!reaction || reaction === 'up') && <SmallButton className="ask-answer-choice" ariaLabel={reaction ? 'Оценка: помогло' : 'Ответ помог'} title={reaction ? 'Вы оценили ответ: помогло' : 'Ответ помог'} disabled={!!reaction} active={reaction === 'up'} icon={<img src={reaction === 'up' ? upSelectedIcon : upIcon} alt=""/>} onPress={() => onRate('up')}/>}
      {(!reaction || reaction === 'down') && <SmallButton className="ask-answer-choice" ariaLabel={reaction ? 'Оценка: не помогло' : 'Ответ не помог'} title={reaction ? 'Вы оценили ответ: не помогло' : 'Ответ не помог'} disabled={!!reaction} active={reaction === 'down'} icon={<img src={reaction === 'down' ? downSelectedIcon : downIcon} alt=""/>} onPress={() => onRate('down')}/>}
      <span className="ask-answer-status" role="status">{copyStatus}</span>
    </div>
  </div></MarkdownReferenceContext.Provider>;
}
