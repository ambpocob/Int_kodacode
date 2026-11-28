import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Copy, Download, Pencil, Plus, X } from 'lucide-react';
import { api } from '../api';
import { countWords, formatDate, formatNumber, messageOf, plural } from '../lib/format';
import type { DocumentFull } from '../types';
import { DiffText, SourceText } from './DiffText';
import { InputCard } from './InputCard';
import { UniquenessMetric } from './UniquenessMetric';
import { useToast } from './Toast';

type Phase = 'idle' | 'processing' | 'result';
type View = 'result' | 'source';

interface EditorScreenProps {
  openedDocument: DocumentFull | null;
  onOpenedConsumed: () => void;
  onDocumentsChanged: () => void;
  maxWords: number;
  /** Имя провайдера из /api/health: mock | gigachat:… | openai:… | not-configured */
  provider: string;
}

async function copyToClipboard(value: string): Promise<void> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    /* переходим к запасному способу */
  }
  const area = document.createElement('textarea');
  area.value = value;
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.focus();
  area.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(area);
  }
}

export function EditorScreen({
  openedDocument,
  onOpenedConsumed,
  onDocumentsChanged,
  maxWords,
  provider,
}: EditorScreenProps) {
  const toast = useToast();

  const [text, setText] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [doc, setDoc] = useState<DocumentFull | null>(null);
  const [view, setView] = useState<View>('result');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [showEntities, setShowEntities] = useState(false);

  useEffect(() => {
    if (!openedDocument) return;
    setDoc(openedDocument);
    setText(openedDocument.source);
    setPhase('result');
    setView('result');
    setEditing(false);
    setError(null);
    setShowEntities(false);
    onOpenedConsumed();
  }, [openedDocument, onOpenedConsumed]);

  useEffect(() => {
    if (phase !== 'processing' || !jobId) return;
    let stopped = false;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const state = await api.job(jobId);
        if (stopped) return;
        setProgress({ done: state.done, total: state.total });

        if (state.status === 'done' && state.documentId) {
          const full = await api.getDocument(state.documentId);
          if (stopped) return;
          setDoc(full);
          setView('result');
          setEditing(false);
          setShowEntities(false);
          setPhase('result');
          setJobId(null);
          onDocumentsChanged();
          return;
        }
        if (state.status === 'error') {
          setError(state.error ?? 'Не удалось обработать текст.');
          setPhase('idle');
          setJobId(null);
          return;
        }
        if (state.status === 'cancelled') {
          setPhase('idle');
          setJobId(null);
          return;
        }
        timer = window.setTimeout(poll, 800);
      } catch (pollError) {
        if (stopped) return;
        setError(messageOf(pollError));
        setPhase('idle');
        setJobId(null);
      }
    };

    void poll();
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [phase, jobId, onDocumentsChanged]);

  const handleProcess = useCallback(async () => {
    setError(null);
    setUploadError(null);
    setDoc(null);
    setEditing(false);
    try {
      const started = await api.startRewrite(text);
      setJobId(started.jobId);
      setProgress({ done: 0, total: started.total });
      setPhase('processing');
    } catch (processError) {
      setError(messageOf(processError));
    }
  }, [text]);

  const handleCancel = useCallback(async () => {
    if (!jobId) return;
    try {
      await api.cancelJob(jobId);
    } catch {
      /* задача могла уже завершиться */
    }
    setPhase('idle');
    setJobId(null);
  }, [jobId]);

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      const file = files?.[0];
      if (!file) return;
      setUploadError(null);
      setUploading(true);
      try {
        const result = await api.upload(file);
        setText(result.text);
        setPhase('idle');
        setDoc(null);
        toast(`Файл загружен: ${formatNumber(result.wordCount)} слов`);
      } catch (uploadFailure) {
        setUploadError(messageOf(uploadFailure));
      } finally {
        setUploading(false);
      }
    },
    [toast],
  );

  const handleReset = () => {
    setPhase('idle');
    setDoc(null);
    setText('');
    setError(null);
    setUploadError(null);
    setEditing(false);
    setView('result');
    setShowEntities(false);
  };

  const startEditing = () => {
    if (!doc) return;
    setDraft(doc.result);
    setView('result');
    setEditing(true);
  };

  const handleSave = async () => {
    if (!doc) return;
    setSaving(true);
    try {
      const updated = await api.updateDocument(doc.id, { result: draft });
      setDoc(updated);
      setEditing(false);
      setView('result');
      toast('Изменения сохранены');
      onDocumentsChanged();
    } catch (saveError) {
      setError(messageOf(saveError));
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    if (!doc) return;
    await copyToClipboard(view === 'source' ? doc.source : doc.result);
    toast('Скопировано');
  };

  const switchView = (next: View) => {
    setEditing(false);
    setView(next);
  };

  const percentDone = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  const errorBanner = error ? (
    <div className="banner banner-error" role="alert">
      <AlertTriangle size={18} className="banner-icon" aria-hidden="true" />
      <div className="banner-body">
        <span>{error}</span>
      </div>
      <button type="button" className="icon-btn" onClick={() => setError(null)} aria-label="Скрыть сообщение">
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  ) : null;

  if (phase === 'processing') {
    return (
      <section className="narrow stack">
        {errorBanner}
        <div className="card">
          <div className="card-head">
            <h2 className="h3">Исходный текст</h2>
            <span className="xs subtle">{formatNumber(countWords(text))} слов</span>
          </div>
          <p className="preview-text">{text}</p>
        </div>

        <div className="card">
          <h2 className="h3 mb-4">Обрабатываем</h2>
          <div className="progress">
            <div
              className="progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percentDone}
              aria-label="Ход обработки"
            >
              <div
                className={`progress-fill${progress.total ? '' : ' is-indeterminate'}`}
                style={{ width: `${Math.max(percentDone, 4)}%` }}
              />
            </div>
            <div className="progress-label">
              <span aria-live="polite">
                {progress.total
                  ? `Переписываем: ${progress.done} из ${progress.total} фрагментов`
                  : 'Готовим текст…'}
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleCancel}>
                Отменить
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (phase === 'result' && doc) {
    return (
      <section className="narrow stack">
        {errorBanner}

        <div className="card">
          <div className="card-head">
            <h2 className="h2">{doc.title}</h2>
            <div className="row">
              <div className="segmented" role="tablist" aria-label="Что показать">
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'result'}
                  className={view === 'result' ? 'is-active' : ''}
                  onClick={() => switchView('result')}
                >
                  Результат
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'source'}
                  className={view === 'source' ? 'is-active' : ''}
                  onClick={() => switchView('source')}
                >
                  Исходный
                </button>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleReset}>
                <Plus size={16} aria-hidden="true" />
                Новый текст
              </button>
            </div>
          </div>

          <div className="result-summary">
            <UniquenessMetric
              score={doc.uniqueness}
              repetition={doc.sourceRepetition}
              changedRatio={doc.changedRatio}
              wordCount={doc.wordCount}
            />
          </div>

          {doc.missingEntities.length > 0 ? (
            <div className="banner banner-warn mb-4">
              <AlertTriangle size={18} className="banner-icon" aria-hidden="true" />
              <div className="banner-body">
                <span>
                  Проверьте: в результате не найдено{' '}
                  {doc.missingEntities.length}{' '}
                  {plural(doc.missingEntities.length, 'фрагмент', 'фрагмента', 'фрагментов')} из оригинала — числа,
                  даты, цитаты или имена.
                </span>
                <button type="button" className="link-btn" onClick={() => setShowEntities((value) => !value)}>
                  {showEntities ? 'Скрыть' : 'Показать'}
                </button>
                {showEntities ? (
                  <ul className="banner-list">
                    {doc.missingEntities.slice(0, 40).map((entity, index) => (
                      <li key={`${entity.kind}-${entity.value}-${index}`}>
                        {entity.kind}: {entity.value}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          ) : null}

          {editing ? (
            <div className="stack-sm">
              <textarea
                className="edit-area"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="Редактирование результата"
                spellCheck={false}
              />
              <div className="result-footer">
                <span className="xs subtle">После сохранения подсветка и оценка пересчитаются</span>
                <div className="row">
                  <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)} disabled={saving}>
                    Отменить
                  </button>
                  <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
                    {saving ? <span className="spinner" aria-hidden="true" /> : null}
                    Готово
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {view === 'result' ? <DiffText blocks={doc.diff} /> : <SourceText text={doc.source} />}

              <div className="result-footer">
                <div className="row">
                  {view === 'result' ? (
                    <span className="legend">
                      <span className="legend-swatch" aria-hidden="true" />
                      изменённые фрагменты
                    </span>
                  ) : (
                    <span className="chip">Исходный текст</span>
                  )}
                  <span className="xs subtle">{formatDate(doc.createdAt)}</span>
                </div>

                <div className="result-actions">
                  <button type="button" className="btn btn-ghost" onClick={startEditing}>
                    <Pencil size={18} aria-hidden="true" />
                    Редактировать
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={handleCopy}>
                    <Copy size={18} aria-hidden="true" />
                    Копировать
                  </button>
                  <a className="btn btn-primary" href={api.docxUrl(doc.id)} download>
                    <Download size={18} aria-hidden="true" />
                    Скачать DOCX
                  </a>
                </div>
              </div>
            </>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="narrow stack">
      {errorBanner}
      <div className="intro">
        <h1 className="h1">Перепишите текст по-человечески</h1>
        <p className="lead">
          Вставьте русский текст до {formatNumber(maxWords)} слов. Мы изменим формулировки, сохранив смысл, имена и
          цифры.
        </p>
      </div>

      <InputCard
        text={text}
        maxWords={maxWords}
        uploading={uploading}
        uploadError={uploadError}
        onTextChange={setText}
        onFiles={handleFiles}
        onProcess={handleProcess}
        onClear={() => {
          setText('');
          setUploadError(null);
        }}
      />

      <p className="footnote">
        Оценка уникальности приблизительная и не гарантирует результат проверки на Антиплагиат.ВУЗ.
      </p>

      {provider === 'mock' ? (
        <p className="footnote">
          Демо-режим: нейросеть не подключена, формулировки меняются встроенным словарём. Чтобы включить GigaChat,
          добавьте ключ авторизации в <code>GIGACHAT_CRED</code> в файле <code>.env</code> и перезапустите сервер.
        </p>
      ) : null}
    </section>
  );
}
