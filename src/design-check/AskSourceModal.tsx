import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MarkdownMessage } from './MarkdownMessage';
import { prepareAskSourcePresentation } from './ask-source-presentation';
import type { AskSourceDocument } from './controller';

export function AskSourceModal({ token, label, readSource, onClose, returnFocus }: {
  token: string;
  label: string;
  readSource: (token: string, input?: { signal?: AbortSignal }) => Promise<AskSourceDocument>;
  onClose: () => void;
  returnFocus: HTMLButtonElement;
}) {
  const dialog = useRef<HTMLDialogElement>(null), scroll = useRef<HTMLDivElement>(null), titleId = useId();
  const [sourceDocument, setSourceDocument] = useState<AskSourceDocument | null>(null);
  const [error, setError] = useState(''), [loading, setLoading] = useState(true), [revision, setRevision] = useState(0);
  useEffect(() => {
    const modal = dialog.current;
    if (modal && !modal.open) modal.showModal();
    scroll.current?.focus({ preventScroll: true });
    return () => { modal?.close(); if (returnFocus.isConnected) returnFocus.focus({ preventScroll: true }); };
  }, [returnFocus]);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true); setError(''); setSourceDocument(null);
    void readSource(token, { signal: abort.signal }).then(setSourceDocument).catch(value => {
      if (!abort.signal.aborted) setError(value instanceof Error ? value.message : 'Не удалось открыть документ. Повтори попытку.');
    }).finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [readSource, revision, token]);
  const title = label || sourceDocument?.title || 'Источник';
  const presentation = sourceDocument ? prepareAskSourcePresentation(sourceDocument.markdown) : null;
  return createPortal(<dialog ref={dialog} className="apollo-skill-dialog apollo-ask-source-dialog apollo-new" role="dialog" aria-modal="true" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="apollo-skill-header"><h2 id={titleId}>{title}</h2><button className="apollo-skill-close" type="button" aria-label="Закрыть источник" onClick={onClose}>
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="none"><path d="m4 4 12 12M16 4 4 16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
    </button></header>
    <div ref={scroll} className="apollo-ask-source-scroll" aria-busy={loading} tabIndex={-1}>
      {loading && <p role="status">Открываем документ…</p>}
      {error && <div className="apollo-ask-source-error"><p role="alert">{error}</p><button type="button" onClick={() => setRevision(value => value + 1)}>Повторить</button></div>}
      {presentation && <><div className="apollo-ask-source-document-meta" aria-label="Сведения об источнике">
        {presentation.metadata?.figmaHref && <a href={presentation.metadata.figmaHref} target="_blank" rel="noopener noreferrer">Figma</a>}
        {presentation.metadata?.platforms && <span>Платформы: {presentation.metadata.platforms}</span>}
        {presentation.metadata?.updatedAt && <span>Обновлено: {presentation.metadata.updatedAt}</span>}
        {presentation.metadata?.lastReviewed && <span>Проверено: {presentation.metadata.lastReviewed}</span>}
      </div><div className="apollo-ask-source-document"><MarkdownMessage text={presentation.markdown} headingTitles={presentation.headingTitles} /></div></>}
    </div>
  </dialog>, document.body);
}
