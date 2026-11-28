export interface AuthUser {
  id: string;
  phone: string;
  phoneFormatted: string;
  createdAt: string;
}

export interface Segment {
  t: string;
  c?: true;
}

export interface DiffBlock {
  segs: Segment[];
}

export interface MissingEntity {
  kind: 'число' | 'дата' | 'цитата' | 'имя';
  value: string;
}

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  wordCount: number;
  uniqueness: number;
  changedRatio: number;
  status: string;
}

export interface DocumentFull extends DocumentSummary {
  source: string;
  result: string;
  diff: DiffBlock[];
  sourceRepetition: number;
  missingEntities: MissingEntity[];
}

export type JobStatus = 'running' | 'done' | 'error' | 'cancelled';

export interface JobState {
  id: string;
  status: JobStatus;
  done: number;
  total: number;
  error?: string;
  documentId?: string;
}

export interface UploadResult {
  text: string;
  title: string;
  filename: string;
  kind: 'txt' | 'docx' | 'pdf';
  wordCount: number;
}

export interface HealthInfo {
  ok: boolean;
  provider: string;
  limits: {
    maxWords: number;
    maxFileBytes: number;
    chunkWords: number;
    concurrency: number;
  };
}
