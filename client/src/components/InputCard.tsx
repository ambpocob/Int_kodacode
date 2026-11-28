import { useRef, useState, type DragEvent } from 'react';
import { ArrowRight, Upload } from 'lucide-react';
import { countWords, formatNumber } from '../lib/format';

interface InputCardProps {
  text: string;
  maxWords: number;
  uploading: boolean;
  uploadError: string | null;
  onTextChange: (value: string) => void;
  onFiles: (files: FileList | null) => void;
  onProcess: () => void;
  onClear: () => void;
}

export function InputCard({
  text,
  maxWords,
  uploading,
  uploadError,
  onTextChange,
  onFiles,
  onProcess,
  onClear,
}: InputCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const words = countWords(text);
  const overLimit = words > maxWords;
  const canProcess = text.trim().length > 0 && !overLimit && !uploading;

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragging(false);
    onFiles(event.dataTransfer.files);
  };

  return (
    <div className="card input-card">
      <button
        type="button"
        className={`dropzone${dragging ? ' is-dragging' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        aria-label="Загрузить файл DOCX, PDF или TXT"
      >
        {uploading ? <span className="spinner" aria-hidden="true" /> : <Upload size={20} aria-hidden="true" />}
        <span>
          {uploading ? 'Читаем файл…' : (
            <>
              Перетащите файл или <strong>выберите</strong>
            </>
          )}
        </span>
        <span className="dz-hint">DOCX · PDF · TXT</span>
      </button>

      <input
        ref={inputRef}
        type="file"
        accept=".txt,.docx,.pdf,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        hidden
        onChange={(event) => {
          onFiles(event.target.files);
          event.target.value = '';
        }}
      />

      {uploadError ? <p className="field-error">{uploadError}</p> : null}

      <textarea
        className="editor-area"
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && canProcess) {
            event.preventDefault();
            onProcess();
          }
        }}
        placeholder="Вставьте текст…"
        aria-label="Текст для обработки"
        spellCheck={false}
      />

      <div className="input-footer">
        <span className={`counter${overLimit ? ' is-over' : ''}`}>
          {formatNumber(words)} / {formatNumber(maxWords)} слов
        </span>
        {overLimit ? (
          <p className="field-error">
            Больше {formatNumber(maxWords)} слов. Разделите текст на части — так обработка будет быстрее и точнее.
          </p>
        ) : null}
        <div className="input-actions">
          <button type="button" className="btn btn-ghost" onClick={onClear} disabled={!text && !uploading}>
            Очистить
          </button>
          <button type="button" className="btn btn-primary btn-lg" onClick={onProcess} disabled={!canProcess}>
            Обработать текст
            <ArrowRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
