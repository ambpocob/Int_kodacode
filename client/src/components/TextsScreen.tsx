import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Check, Download, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { formatDate, formatNumber, messageOf, plural, scoreLevel } from '../lib/format';
import type { DocumentFull, DocumentSummary } from '../types';
import { DeleteDialog } from './DeleteDialog';
import { DocumentsIllustration } from './Illustrations';
import { useToast } from './Toast';

interface TextsScreenProps {
  refreshToken: number;
  onOpen: (document: DocumentFull) => void;
}

export function TextsScreen({ refreshToken, onOpen }: TextsScreenProps) {
  const toast = useToast();
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DocumentSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [openingId, setOpeningId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await api.listDocuments();
      setDocuments(list);
      setError(null);
    } catch (loadError) {
      setError(messageOf(loadError));
      setDocuments([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const handleOpen = async (id: string) => {
    setOpeningId(id);
    try {
      const document = await api.getDocument(id);
      onOpen(document);
    } catch (openError) {
      setError(messageOf(openError));
    } finally {
      setOpeningId(null);
    }
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteDocument(pendingDelete.id);
      setDocuments((current) => (current ? current.filter((item) => item.id !== pendingDelete.id) : current));
      setPendingDelete(null);
      toast('Текст удалён');
    } catch (deleteError) {
      setError(messageOf(deleteError));
    } finally {
      setDeleting(false);
    }
  };

  const startRename = (document: DocumentSummary) => {
    setRenamingId(document.id);
    setRenameValue(document.title);
  };

  const submitRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!renamingId) return;
    const title = renameValue.trim();
    if (!title) {
      setRenamingId(null);
      return;
    }
    try {
      const updated = await api.updateDocument(renamingId, { title });
      setDocuments((current) =>
        current ? current.map((item) => (item.id === updated.id ? { ...item, title: updated.title } : item)) : current,
      );
      setRenamingId(null);
      toast('Название обновлено');
    } catch (renameError) {
      setError(messageOf(renameError));
    }
  };

  const count = documents?.length ?? 0;

  return (
    <section className="narrow stack">
      <div className="row-between">
        <div className="intro">
          <h1 className="h1">Мои тексты</h1>
          <p className="sm muted">
            {documents === null
              ? 'Загружаем…'
              : count === 0
                ? 'Пока пусто'
                : `${formatNumber(count)} ${plural(count, 'документ', 'документа', 'документов')}`}
          </p>
        </div>
        <a className="btn btn-primary" href="#/">
          <Plus size={18} aria-hidden="true" />
          Новый текст
        </a>
      </div>

      {error ? (
        <div className="banner banner-error" role="alert">
          <AlertTriangle size={18} className="banner-icon" aria-hidden="true" />
          <div className="banner-body">
            <span>{error}</span>
          </div>
          <button type="button" className="icon-btn" onClick={() => setError(null)} aria-label="Скрыть сообщение">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {documents === null ? (
        <p className="muted">Загружаем документы…</p>
      ) : documents.length === 0 ? (
        <div className="empty">
          <DocumentsIllustration />
          <h2 className="h3">Здесь появятся обработанные тексты</h2>
          <p>Вставьте первый текст в редакторе — он сохранится автоматически.</p>
          <a className="btn btn-primary" href="#/">
            Обработать первый текст
          </a>
        </div>
      ) : (
        <ul className="list">
          {documents.map((document) => (
            <li className="doc-row" key={document.id}>
              <div className="doc-row-main">
                <div className="doc-row-content">
                  {renamingId === document.id ? (
                    <form className="row" onSubmit={submitRename}>
                      <input
                        className="rename-input"
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onBlur={() => setRenamingId(null)}
                        aria-label="Название документа"
                        autoFocus
                      />
                      <button type="submit" className="icon-btn" aria-label="Сохранить название">
                        <Check size={18} aria-hidden="true" />
                      </button>
                    </form>
                  ) : (
                    <button type="button" className="doc-row-title" onClick={() => void handleOpen(document.id)}>
                      {document.title}
                    </button>
                  )}
                  <div className="doc-row-meta">
                    <span>{formatDate(document.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatNumber(document.wordCount)} слов</span>
                    <span aria-hidden="true">·</span>
                    <span>DOCX</span>
                  </div>
                </div>

                <div className={`score is-${scoreLevel(document.uniqueness)}`}>
                  <span className="dot" aria-hidden="true" />≈ {document.uniqueness}%
                </div>
              </div>

              <div className="doc-row-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleOpen(document.id)}
                  disabled={openingId === document.id}
                >
                  {openingId === document.id ? <span className="spinner" aria-hidden="true" /> : null}
                  Открыть
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => startRename(document)}
                  aria-label={`Переименовать «${document.title}»`}
                  title="Переименовать"
                >
                  <Pencil size={18} aria-hidden="true" />
                </button>
                <a
                  className="icon-btn"
                  href={api.docxUrl(document.id)}
                  download
                  aria-label={`Скачать «${document.title}» в DOCX`}
                  title="Скачать DOCX"
                >
                  <Download size={18} aria-hidden="true" />
                </a>
                <button
                  type="button"
                  className="icon-btn is-danger"
                  onClick={() => setPendingDelete(document)}
                  aria-label={`Удалить «${document.title}»`}
                  title="Удалить навсегда"
                >
                  <Trash2 size={18} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {pendingDelete ? (
        <DeleteDialog
          title={pendingDelete.title}
          busy={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void handleDelete()}
        />
      ) : null}
    </section>
  );
}
