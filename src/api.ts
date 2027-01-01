// Types mirror src/browser.ts, src/config.ts and src/server.ts.

export type FieldType = 'text' | 'number' | 'date' | 'boolean';
export type DateOrder = 'DMY' | 'MDY' | 'YMD';

export interface FieldMapping {
  column: string;
  label?: string;
  labelIndex?: number;
  selector?: string;
  tab?: string;
  step?: string;
  type?: FieldType;
}

export interface Config {
  campaignNameColumn: string;
  urlColumn: string;
  worksheet?: string | null;
  ignoredColumns?: string[];
  waitForSelector?: string | null;
  dateOrder: { sheet: DateOrder; ribit: DateOrder };
  decimalSeparator: '.' | ',';
  numberTolerance: number;
  fields: FieldMapping[];
}

export interface Job {
  kind: 'login' | 'google' | 'check' | 'inspect';
  running: boolean;
  progress?: { done: number; total: number; current: string };
  error?: string;
  loginExpired?: boolean;
  googleSignIn?: boolean;
  startedAt: string;
  finishedAt?: string;
}

export interface Status {
  /** False on a deployed server: Ribit is logged in through the app's form. */
  interactiveLogin: boolean;
  /** True when the server asks for an app password. */
  passwordRequired?: boolean;
  sessionSavedAt: string | null;
  /** 'expired' once Ribit has ended the saved login (deployed server). */
  ribitLogin?: { state: 'ok' | 'expired' | 'unknown'; checkedAt: string | null };
  sheet: { file: string; worksheet?: string; columns: string[]; rowCount: number } | null;
  /** The uploaded build sheets, one per dealer (a results tab each). */
  sheets?: BuildSheet[];
  /** Uploaded campaign graphics (final ad images), by Ribit campaign link. */
  graphics?: Record<string, Graphic>;
  sheetError: string | null;
  sheetUpdatedAt: string | null;
  mappingProblems: string[];
  reportUpdatedAt: string | null;
  /** Sheet tabs with no campaign in Ribit: not checked. */
  skipped?: { name: string; reason: string }[];
  job: Job | null;
}

export interface Campaign {
  row: number;
  name: string;
  url: string;
  values: Record<string, string>;
}

export interface PageField {
  label: string;
  labelSource: string;
  value: string;
  element: string;
  type: string;
  disabled: boolean;
  selectors: string[];
}

export interface InspectResult {
  url: string;
  title: string;
  sections: {
    section: string;
    snapshot: {
      fields: PageField[];
      pairs: { label: string; value: string; kind: string }[];
      tabs: { name: string; selected: boolean }[];
      headings: string[];
    };
  }[];
  skipped: string[];
  blockedRequests: string[];
}

// INFO: a sheet item with no matching Ribit field, listed but not compared.
// NOT CONFIRMED: Ribit has it but the build sheet does not (not wrong; can be confirmed).
export type ReportStatus = 'OK' | 'WRONG' | 'FIELD NOT FOUND' | 'NOT CONFIRMED' | 'CONFIRMED' | 'ERROR' | 'INFO';

export interface ReportRow {
  Campaign: string;
  /** Build sheets: the tab the Ribit campaign was compared with, and the campaign's Ribit link. */
  'Sheet tab'?: string;
  /** The uploaded build sheet (dealer) the campaign belongs to. */
  'Build sheet'?: string;
  'Ribit link'?: string;
  Field: string;
  'Sheet value': string;
  'Ribit value': string;
  Status: ReportStatus;
  Note: string;
}

export interface BuildSheet {
  id: string;
  name: string;
  dealer: string;
  tabs: number;
  uploadedAt: string;
}

export interface Graphic {
  file: string;
  name: string;
  uploadedAt: string;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown>) {
    super(message);
  }
}

// The backend's address. Empty on your own computer, where the dev server
// forwards /api to the local backend; set VITE_API_URL when deployed.
export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const TOKEN_KEY = 'ribit-checker-token';

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Private windows can refuse storage; the user signs in again next time.
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      // Required by a local server on every request that changes something.
      'X-Ribit-Checker': '1',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(body.error || `Request failed (${response.status})`, response.status, body);
  return body as T;
}

export const api = {
  signIn: (password: string) => request<{ token: string; expiresAt: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) }),
  status: () => request<Status>('/api/status'),
  campaigns: () => request<Campaign[]>('/api/campaigns'),
  report: () => request<{ rows: ReportRow[]; updatedAt: string | null }>('/api/report'),
  mapping: () => request<{ config: Config; problems: string[] }>('/api/mapping'),
  saveMapping: (config: Config) => request<{ config: Config }>('/api/mapping', { method: 'PUT', body: JSON.stringify(config) }),
  /** Adds a build sheet (or replaces the same dealer's); `check` starts a check afterwards. */
  uploadSheet: (file: File, check = true) => request<{ sheet: BuildSheet; replaced: boolean; rowCount: number; checking: boolean }>(`/api/sheet?name=${encodeURIComponent(file.name)}${check ? '' : '&check=0'}`, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  }),
  removeSheet: (id: string) => request<{ ok: boolean; checking: boolean }>(`/api/sheet?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
  uploadGraphic: (campaignUrl: string, file: File) => request<{ graphic: Graphic; checking: boolean }>(`/api/graphic?campaign=${encodeURIComponent(campaignUrl)}&name=${encodeURIComponent(file.name)}`, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream' }
  }),
  removeGraphic: (campaignUrl: string) => request<{ ok: boolean }>(`/api/graphic?campaign=${encodeURIComponent(campaignUrl)}`, { method: 'DELETE' }),
  graphicUrl: (campaignUrl: string, version: string) => `${API_URL}/api/graphic?campaign=${encodeURIComponent(campaignUrl)}&v=${encodeURIComponent(version)}`,
  inspect: (url: string) => request<InspectResult>('/api/inspect', { method: 'POST', body: JSON.stringify({ url }) }),
  check: (name?: string) => request<Job>('/api/check', { method: 'POST', body: JSON.stringify({ name }) }),
  login: () => request<Job>('/api/login', { method: 'POST', body: '{}' }),
  confirm: (item: { campaign: string; campaignUrl: string; field: string; ribitValue: string; source: string; note: string }) =>
    request<{ confirmed: boolean }>('/api/confirm', { method: 'POST', body: JSON.stringify(item) }),
  unconfirm: (item: { campaignUrl: string; field: string; ribitValue: string }) =>
    request<{ confirmed: boolean }>('/api/unconfirm', { method: 'POST', body: JSON.stringify(item) }),
  ribitLogin: (email: string, password: string) => request<{ status: 'logged-in' | 'needs-code'; message?: string; checking?: boolean }>('/api/ribit-login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  ribitCode: (code: string) => request<{ status: 'logged-in' | 'needs-code'; message?: string; checking?: boolean }>('/api/ribit-login/code', { method: 'POST', body: JSON.stringify({ code }) })
};
