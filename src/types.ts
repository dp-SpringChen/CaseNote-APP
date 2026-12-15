export type NotebookColor = 'slate' | 'cobalt' | 'emerald' | 'amber' | 'rose';
export type CaseStatus = 'pending' | 'archived' | 'trashed';
export type CasePriority = 'normal' | 'high';
export type ViewMode = 'pending' | 'priority' | 'archived' | 'all' | 'trash';
export type SortMode = 'updatedDesc' | 'priorityFirst' | 'createdDesc';

export type LocalTimestamp =
  | number
  | { toMillis: () => number; toDate: () => Date }
  | null;

export const SCHEMA_LIMITS = {
  USER_NAME_MAX: 100,
  NOTEBOOK_NAME_MAX: 60,
  NOTEBOOK_DESC_MAX: 200,
  CASE_CODE_MAX: 32,
  CASE_TITLE_MAX: 160,
  CUSTOMER_ISSUE_MAX: 5000,
  CASE_CONTENT_MAX: 40000,
  CASE_TAGS_MAX: 10,
  CASE_TAG_LEN_MAX: 32,
  TASK_TITLE_MAX: 200,
  LINK_LABEL_MAX: 120,
  LINK_URL_MAX: 1000,
  MEDIA_CAPTION_MAX: 140,
  MEDIA_SRC_MAX: 350000,
} as const;

export interface Notebook {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  color: NotebookColor;
  sortOrder: number;
  createdAt: LocalTimestamp;
  updatedAt: LocalTimestamp;
}

export interface CaseRecord {
  id: string;
  ownerId: string;
  notebookId: string;
  caseCode: string;
  title: string;
  customerIssue?: string;
  content: string;
  status: CaseStatus;
  priority: CasePriority;
  tags: string[];
  createdAt: LocalTimestamp;
  updatedAt: LocalTimestamp;
  archivedAt: LocalTimestamp;
  deletedAt?: LocalTimestamp;
  previousStatus?: 'pending' | 'archived';
}

export interface CaseTask {
  id: string;
  ownerId: string;
  caseId: string;
  title: string;
  completed: boolean;
  sortOrder: number;
  createdAt: LocalTimestamp;
  updatedAt: LocalTimestamp;
}

export interface CaseLink {
  id: string;
  ownerId: string;
  caseId: string;
  label: string;
  url: string;
  createdAt: LocalTimestamp;
  updatedAt: LocalTimestamp;
}

export interface CaseMedia {
  id: string;
  ownerId: string;
  caseId: string;
  caption: string;
  src: string;
  createdAt: LocalTimestamp;
  updatedAt: LocalTimestamp;
}

export type ThemeMode = 'light' | 'paper' | 'forest' | 'dark';
export type AccentColor = 'cobalt' | 'emerald' | 'amber' | 'indigo' | 'slate';
export type FontFamilyOption = 'sans' | 'serif' | 'mono' | 'system';

export interface UserPreferences {
  themeMode: ThemeMode;
  accentColor: AccentColor;
  fontFamily: FontFamilyOption;
  fontSize: number; // 13 | 15 | 17 | 19
  lineHeight: number; // 1.5 | 1.65 | 1.85
  autoLocalDataSync: boolean;
  autoSaveIntervalSec: number; // 1 ~ 3600 seconds
  autoBackupIntervalMin: number; // 0 = manual only, else minutes
  dataPathHint: string;
  backupPathHint: string;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  themeMode: 'light',
  accentColor: 'cobalt',
  fontFamily: 'sans',
  fontSize: 15,
  lineHeight: 1.65,
  autoLocalDataSync: true,
  autoSaveIntervalSec: 2,
  autoBackupIntervalMin: 10,
  dataPathHint: '',
  backupPathHint: '',
};
