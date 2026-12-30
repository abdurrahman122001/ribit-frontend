import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  api,
  ApiError,
  setToken,

  type Config,
  type DateOrder,
  type FieldMapping,
  type FieldType,
  type InspectResult,
  type ReportRow,
  type ReportStatus,
  type Status, type Graphic } from './api';

type View = 'home' | 'report' | 'mapping';

// Sheet items with no matching Ribit field ("Other sheet details"): hidden for
// now. The backend still reports them; set to true to show them again.
const SHOW_SHEET_ONLY = false;

const STATUSES: ReportStatus[] = SHOW_SHEET_ONLY ? ['OK', 'WRONG', 'FIELD NOT FOUND', 'ERROR', 'INFO'] : ['OK', 'WRONG', 'FIELD NOT FOUND', 'ERROR'];
const FIELD_TYPES: FieldType[] = ['text', 'number', 'date', 'boolean'];
const DATE_ORDERS: { value: DateOrder; label: string }[] = [
  { value: 'MDY', label: 'Month/Day/Year (03/04/2026 = Mar 4)' },
  { value: 'DMY', label: 'Day/Month/Year (03/04/2026 = 3 Apr)' },
  { value: 'YMD', label: 'Year-Month-Day' }
];

function formatTime(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString() : 'never';
}

function statusClass(status: string): string {
  return `pill pill-${status.toLowerCase().replace(/\s+/g, '-')}`;
}

export default function App() {
  const [view, setView] = useState<View>('home');
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState('');
  const [needSignIn, setNeedSignIn] = useState(false);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api.status());
      setStatusError('');
      setNeedSignIn(false);
    } catch (error) {
      // A deployed server answers 401 until the app password is entered.
      if (error instanceof ApiError && error.status === 401) {
        setNeedSignIn(true);
        return;
      }
      setStatusError((error as Error).message);
    }
  }, []);

  // Poll quickly while logging in or checking, slowly otherwise.
  const running = Boolean(status?.job?.running);
  useEffect(() => {
    refreshStatus();
    const timer = setInterval(refreshStatus, running ? 1500 : 10000);
    return () => clearInterval(timer);
  }, [refreshStatus, running]);

  if (needSignIn) return <SignInView onSignedIn={refreshStatus} />;

  const job = status?.job;
  const tabs: { id: View; label: string }[] = [
    { id: 'home', label: 'Results' },
    { id: 'report', label: 'All fields' },
    { id: 'mapping', label: 'Field mapping (optional)' }
  ];

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>Ribit Campaign Checker</h1>
          <p className="muted">Checks that every campaign in Ribit matches your sheet. Read-only: it never changes a campaign.</p>
          {status?.passwordRequired && (
            <button className="link small" onClick={() => { setToken(''); setNeedSignIn(true); }}>Sign out</button>
          )}
        </div>
        <nav className="tabs" role="tablist">
          {tabs.map((tab) => (
            <button key={tab.id} role="tab" aria-selected={view === tab.id} className={view === tab.id ? 'tab active' : 'tab'} onClick={() => setView(tab.id)}>
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      {statusError && <div className="banner error">Cannot reach the checker's server: {statusError}</div>}
      {job && !job.running && job.loginExpired && (
        <div className="banner error">
          <strong>Your Ribit login has expired.</strong> Click <strong>Log in to Ribit</strong> below; the check runs again when you are in.
        </div>
      )}
      {job && !job.running && job.error && !job.loginExpired && !job.googleSignIn && <div className="banner error">{job.kind === 'login' ? 'Login' : job.kind === 'google' ? 'Google sign-in' : job.kind === 'check' ? 'The check' : 'Inspect'} failed: {job.error}</div>}
      {job && !job.running && job.googleSignIn && (
        <div className="banner error">
          <strong>Google sign-in needed.</strong> {job.error}
        </div>
      )}
      {job?.running && job.kind === 'google' && (
        <div className="banner info">
          <strong>A browser window has opened.</strong> Sign in to Google there with an account that can open the sheet. It closes by itself once the sheet shows, and every campaign is then checked.
        </div>
      )}
      {job?.running && job.kind === 'login' && (
        <div className="banner info">
          <strong>A browser window has opened.</strong> Log in to Ribit there. It closes by itself when you are in, and every campaign is then checked automatically.
        </div>
      )}
      {job?.running && job.kind === 'check' && <Progress job={job} />}

      <main>
        {view === 'home' && <HomeView status={status} onChange={refreshStatus} onShowAll={() => setView('report')} />}
        {view === 'report' && <ReportView reportUpdatedAt={status?.reportUpdatedAt ?? null} />}
        {view === 'mapping' && <MappingView status={status} onSaved={refreshStatus} />}
      </main>
    </div>
  );
}

function SignInView({ onSignedIn }: { onSignedIn: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { token } = await api.signIn(password);
      setToken(token);
      onSignedIn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app">
      <form className="card sign-in" onSubmit={submit}>
        <h1>Ribit Campaign Checker</h1>
        <p className="muted">Enter the app password to continue.</p>
        <input className="input" type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        <button className="button" type="submit" disabled={busy || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {error && <p className="error-text">{error}</p>}
      </form>
    </div>
  );
}

function Progress({ job }: { job: NonNullable<Status['job']> }) {
  const { done = 0, total = 0, current = '' } = job.progress ?? {};
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="banner info">
      <div className="progress-text">
        {total ? `Checking campaign ${Math.min(done + 1, total)} of ${total}${current ? `: ${current}` : ''}` : current ? `${current}…` : 'Checking…'}
      </div>
      <div className="progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div className="progress-bar" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/**
 * Ribit login on a deployed server: the server types these into Ribit's own
 * login page in an invisible browser. The password is not stored.
 */
function RibitLoginForm({ again, disabled, onLoggedIn }: { again: boolean; disabled: boolean; onLoggedIn: () => void }) {
  const [open, setOpen] = useState(!again);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  if (!open) {
    return <button className="button secondary" disabled={disabled} onClick={() => setOpen(true)}>Log in again</button>;
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(needsCode ? 'Checking the code…' : 'Logging in to Ribit… (this takes about 20 seconds)');
    try {
      const result = needsCode ? await api.ribitCode(code) : await api.ribitLogin(email, password);
      if (result.status === 'needs-code') {
        setNeedsCode(true);
        setMessage(result.message ?? 'Enter the verification code Ribit sent you.');
      } else {
        setPassword('');
        setCode('');
        setNeedsCode(false);
        setOpen(false);
        setMessage('');
        onLoggedIn();
      }
    } catch (error) {
      setNeedsCode(false);
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="login-form" onSubmit={submit}>
      {needsCode ? (
        <input className="input" inputMode="numeric" autoComplete="one-time-code" placeholder="Verification code" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
      ) : (
        <>
          <input className="input" type="email" autoComplete="username" placeholder="Ribit email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className="input" type="password" autoComplete="current-password" placeholder="Ribit password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </>
      )}
      <button className="button" type="submit" disabled={disabled || busy || (needsCode ? !code.trim() : !email.trim() || !password)}>
        {busy ? 'Please wait…' : needsCode ? 'Verify' : 'Log in to Ribit'}
      </button>
      {message && <p className="muted small">{message}</p>}
      <p className="muted small">Your password is only used to log in to Ribit; it is not saved.</p>
    </form>
  );
}

/** Loads Google's sign-in library once. */
let gisLoading: Promise<void> | null = null;
function loadGoogleSignIn(): Promise<void> {
  gisLoading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { gisLoading = null; reject(new Error('Google sign-in could not be loaded.')); };
    document.head.appendChild(script);
  });
  return gisLoading;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const google: any;

/**
 * "Sign in with Google": the server reads the sheets this account can open,
 * private ones included. Google shows its own sign-in; no password reaches the
 * checker. With a full OAuth client (client secret on the server) the sign-in
 * lasts; with only a client ID, Google grants read access for about an hour,
 * and later checks use the latest copy of the same sheet.
 */
function GoogleSignIn({ status, onChange }: { status: Status; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Back from Google's page (full OAuth): show the result once and tidy the address bar.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('google');
    if (!result) return;
    setNotice(result === 'connected'
      ? { ok: true, text: `Signed in as ${params.get('email') || 'your Google account'}. Checking the linked sheet now…` }
      : { ok: false, text: params.get('message') || 'Google sign-in failed.' });
    window.history.replaceState(null, '', window.location.pathname);
    onChange();
  }, []);

  const signInInBrowser = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await loadGoogleSignIn();
      const client = google.accounts.oauth2.initTokenClient({
        client_id: status.googleClientId,
        scope: 'openid email https://www.googleapis.com/auth/drive.readonly',
        callback: async (response: { access_token?: string; error?: string; error_description?: string }) => {
          try {
            if (!response.access_token) throw new Error(response.error_description || response.error || 'Google sign-in was cancelled.');
            const result = await api.googleToken(response.access_token);
            setNotice({ ok: true, text: `Signed in as ${result.email || 'your Google account'}. ${result.checking ? 'Checking the linked sheet now…' : 'The sheet is read on the next check.'}` });
          } catch (e) {
            setNotice({ ok: false, text: (e as Error).message });
          } finally {
            setBusy(false);
            onChange();
          }
        },
        error_callback: (error: { type?: string; message?: string }) => {
          setBusy(false);
          setNotice({ ok: false, text: error.type === 'popup_closed' ? 'The Google window was closed before signing in.' : error.message || `Google sign-in failed (${error.type}).` });
        }
      });
      client.requestAccessToken();
    } catch (e) {
      setBusy(false);
      setNotice({ ok: false, text: (e as Error).message });
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      await api.googleDisconnect();
      setNotice(null);
    } finally {
      setBusy(false);
      onChange();
    }
  };

  const lasting = status.googleAccount;
  const browser = status.googleBrowserAccount;
  const browserValid = Boolean(browser && Date.parse(browser.expiresAt) > Date.now());
  const signedIn = Boolean(lasting || browserValid);
  const ready = Boolean(status.googleOAuth || status.googleClientId);
  return (
    <div className={`drive-panel ${signedIn ? 'drive-ok' : ''}`}>
      <div className="drive-status">
        <strong>Google account</strong>
        {signedIn ? <span className="pill pill-ok">Signed in</span> : <span className="pill pill-not-confirmed">Not signed in</span>}
      </div>
      {!ready && <p className="small error-text">Sign in with Google is not switched on for this server yet (GOOGLE_CLIENT_ID is not set in the backend settings).</p>}
      <p className="small">
        {lasting
          ? <>Signed in as <strong>{lasting.email || 'a Google account'}</strong>. Every check downloads the linked sheet with this account, private sheets included.</>
          : browser
            ? browserValid
              ? <>Signed in as <strong>{browser.email || 'a Google account'}</strong>. Checks read the live sheet until {formatTime(browser.expiresAt)}; after that they use its latest copy. Sign in again to refresh it.</>
              : <>Last signed in as <strong>{browser.email || 'a Google account'}</strong> ({formatTime(browser.connectedAt)}). Checks use the latest copy of the sheet from then; sign in again to read the live sheet.</>
            : 'Sign in with the Google account that can open the sheet. The checker only gets read-only access; your password goes to Google, never to the checker.'}
      </p>
      <div className="row">
        {status.googleOAuth
          ? <a className={`button ${lasting ? 'secondary' : ''} small`} href={api.googleSignInUrl()}>{lasting ? 'Switch Google account' : 'Sign in with Google'}</a>
          : <button className={`button ${signedIn ? 'secondary' : ''} small`} disabled={!ready || busy} onClick={signInInBrowser}>{busy ? 'Waiting for Google…' : signedIn ? 'Sign in again' : 'Sign in with Google'}</button>}
        {(lasting || browser) && <button className="link small" disabled={busy} onClick={disconnect}>Disconnect</button>}
      </div>
      {notice && <p className={notice.ok ? 'ok-text small' : 'error-text small'}>{notice.text}</p>}
    </div>
  );
}

/** Rows comparing the campaign graphic (final ad image) with Ribit. */
function isGraphicRow(row: ReportRow): boolean {
  return /^Graphic/.test(row.Field);
}

/**
 * The campaign's final graphic: upload, preview, replace or remove it. The AI
 * reads it on the next check and its offers, dates, name and phone are
 * compared with Ribit's messages.
 */
function GraphicControl({ campaignUrl, graphic, onChange }: { campaignUrl: string; graphic?: Graphic; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const { checking } = await api.uploadGraphic(campaignUrl, file);
      setMessage(checking ? 'Uploaded. Checking all campaigns again now…' : 'Uploaded. It is compared on the next check.');
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await api.removeGraphic(campaignUrl);
      setMessage('');
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="graphic-control">
      {graphic && (
        <a href={api.graphicUrl(campaignUrl, graphic.uploadedAt)} target="_blank" rel="noreferrer" className="graphic-thumb">
          <img src={api.graphicUrl(campaignUrl, graphic.uploadedAt)} alt={`Campaign graphic: ${graphic.name}`} />
        </a>
      )}
      <div className="graphic-info">
        <strong>Campaign graphic</strong>
        <span className="muted small">
          {graphic ? `${graphic.name} · uploaded ${formatTime(graphic.uploadedAt)}` : 'Upload the final ad image to check its offers, dates, dealer name and phone against Ribit.'}
        </span>
        <div className="row">
          <label className={`button secondary small ${busy ? 'disabled' : ''}`}>
            {busy ? 'Working…' : graphic ? 'Replace graphic' : 'Add campaign graphic'}
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={upload} disabled={busy} hidden />
          </label>
          {graphic && <button className="link small" disabled={busy} onClick={remove}>Remove</button>}
        </div>
        {message && <span className="ok-text small">{message}</span>}
        {error && <span className="error-text small">{error}</span>}
      </div>
    </div>
  );
}

/** Rows from the message checks (offers, taglines, figures, SMS, scripts, event dates). */
function isMessageRow(row: ReportRow): boolean {
  return /^(Offer|Tagline|Figure only in|SMS Day|SMS messages|Voice message|Email$|Email subject|Email body|Branding|Event date)/.test(row.Field);
}

/** Long message texts are shortened, with a button to show them in full. */
function LongText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return <span className="muted">(empty)</span>;
  if (text.length <= 140 || open) {
    return (
      <>
        {text}
        {open && <button className="link small" onClick={() => setOpen(false)}> show less</button>}
      </>
    );
  }
  return (
    <>
      {text.slice(0, 130).trimEnd()}… <button className="link small" onClick={() => setOpen(true)}>show all</button>
    </>
  );
}

type RowKind = 'fix' | 'unconfirmed' | 'correct' | 'info';

/** Which filter a result belongs to. */
function rowKind(row: ReportRow): RowKind {
  if (row.Status === 'OK' || row.Status === 'CONFIRMED') return 'correct';
  if (row.Status === 'NOT CONFIRMED') return 'unconfirmed';
  if (row.Status === 'INFO') return 'info';
  return 'fix';
}

/**
 * Splits a note into where the value sits in Ribit ('Ribit "Campaign Details >
 * Phone ID#"' -> "Campaign Details › Phone ID#") and the rest of the note.
 */
function splitNote(note: string): { where: string; text: string } {
  const parts = note.split('; ').filter(Boolean);
  const at = parts.findIndex((part) => /^Ribit "/.test(part));
  if (at < 0) return { where: '', text: note };
  const where = parts[at].replace(/^Ribit "([^"]*)".*$/, '$1').replace(/\s*>\s*/g, ' › ');
  return { where, text: parts.filter((_, i) => i !== at).join('; ') };
}

const FILTERS: { kind: Exclude<RowKind, 'info'>; label: string }[] = [
  { kind: 'fix', label: 'To fix' },
  { kind: 'unconfirmed', label: 'Not confirmed' },
  { kind: 'correct', label: 'Correct' }
];

/** One campaign's results: filter buttons, then Setup fields and Messages & offers. */
function CampaignTables({ campaign, onChange }: { campaign: CampaignResult; onChange: () => void }) {
  const counts = { fix: 0, unconfirmed: 0, correct: 0, info: 0 } as Record<RowKind, number>;
  campaign.rows.forEach((row) => { counts[rowKind(row)] += 1; });
  // Everything is shown, correct items included; the filters narrow it down.
  const [shown, setShown] = useState<Set<RowKind>>(() => new Set(['fix', 'unconfirmed', 'correct']));
  const toggle = (kind: RowKind) => {
    const next = new Set(shown);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    setShown(next);
  };
  const allShown = FILTERS.every((f) => shown.has(f.kind));
  const visible = (row: ReportRow) => {
    const kind = rowKind(row);
    return kind === 'info' ? SHOW_SHEET_ONLY : shown.has(kind);
  };
  const groups = [
    { title: 'Setup fields', rows: campaign.rows.filter((row) => !isMessageRow(row) && !isGraphicRow(row) && row.Status !== 'INFO') },
    { title: 'Messages & offers', rows: campaign.rows.filter((row) => isMessageRow(row) && row.Status !== 'INFO') },
    { title: 'Campaign graphic', rows: campaign.rows.filter((row) => isGraphicRow(row) && row.Status !== 'INFO') },
    { title: 'Other sheet details', rows: SHOW_SHEET_ONLY ? campaign.rows.filter((row) => row.Status === 'INFO') : [] }
  ];
  const anyVisible = groups.some((group) => group.rows.some(visible));

  return (
    <div className="campaign-body">
      <div className="filters" role="group" aria-label="Show results">
        {FILTERS.map(({ kind, label }) => (
          <button key={kind} className={`filter filter-${kind} ${shown.has(kind) ? 'on' : ''}`} aria-pressed={shown.has(kind)} disabled={!counts[kind]} onClick={() => toggle(kind)}>
            {label} <strong>{counts[kind]}</strong>
          </button>
        ))}
        <button className={`filter ${allShown ? 'on' : ''}`} aria-pressed={allShown} onClick={() => setShown(new Set(allShown ? ['fix', 'unconfirmed'] : ['fix', 'unconfirmed', 'correct']))}>
          All <strong>{counts.fix + counts.unconfirmed + counts.correct}</strong>
        </button>
      </div>

      {!anyVisible && <p className="muted small empty-filter">Nothing to show with these filters.</p>}

      {groups.map((group) => {
        const rows = group.rows.filter(visible);
        if (!rows.length) return null;
        const fix = group.rows.filter((row) => rowKind(row) === 'fix').length;
        const unconfirmed = group.rows.filter((row) => rowKind(row) === 'unconfirmed').length;
        return (
          <section key={group.title} className="result-group">
            <h3 className="group-title">
              {group.title}
              <span className="group-counts">
                {fix > 0 && <span className="count count-fix">{fix} to fix</span>}
                {unconfirmed > 0 && <span className="count count-unconfirmed">{unconfirmed} not confirmed</span>}
                {!fix && !unconfirmed && <span className="count count-ok">all correct</span>}
              </span>
            </h3>
            <table className="results">
              <colgroup>
                <col className="c-result" /><col className="c-item" /><col className="c-sheet" /><col className="c-ribit" /><col className="c-details" />
              </colgroup>
              <thead>
                <tr><th>Result</th><th>Item</th><th>In the build sheet</th><th>In Ribit</th><th>Details</th></tr>
              </thead>
              <tbody>
                {rows.map((row, i) => {
                  const { where, text } = splitNote(row.Note);
                  return (
                    <tr key={i} className={`row-${rowKind(row)}`}>
                      <td data-label="Result"><span className={statusClass(row.Status)}>{RESULT_LABEL[row.Status] ?? row.Status}</span></td>
                      <td data-label="Item">
                        <div className="item-name">{row.Field || '—'}</div>
                        {where && <div className="where">Ribit: {where}</div>}
                      </td>
                      <td data-label="In the build sheet" className="value"><LongText text={row['Sheet value']} /></td>
                      <td data-label="In Ribit" className="value">{row.Status === 'FIELD NOT FOUND' ? <span className="muted">not on the Ribit page</span> : <LongText text={row['Ribit value']} />}</td>
                      <td data-label="Details" className="details">
                        {text && <span>{text}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
  );
}

interface CampaignResult {
  name: string;
  /** The build sheet tab this Ribit campaign was compared with, and the campaign's Ribit link. */
  ribit?: { tab: string; url: string };
  /** Items Ribit has that the build sheet does not: not confirmed yet. */
  notConfirmed: number;
  rows: ReportRow[];
  wrong: number;
  ok: number;
  notInRibit: ReportRow[];
  errors: ReportRow[];
}

function groupByCampaign(rows: ReportRow[]): CampaignResult[] {
  const byName = new Map<string, CampaignResult>();
  for (const row of rows) {
    let result = byName.get(row.Campaign);
    if (!result) {
      result = { name: row.Campaign, rows: [], wrong: 0, ok: 0, notInRibit: [], errors: [], notConfirmed: 0 };
      byName.set(row.Campaign, result);
    }
    if (!result.ribit && (row['Sheet tab'] !== undefined || row['Ribit link'])) result.ribit = { tab: row['Sheet tab'] ?? '', url: row['Ribit link'] ?? '' };
    result.rows.push(row);
    if (row.Status === 'WRONG') result.wrong += 1;
    if (row.Status === 'OK' || row.Status === 'CONFIRMED') result.ok += 1;
    if (row.Status === 'FIELD NOT FOUND') result.notInRibit.push(row);
    if (row.Status === 'ERROR') result.errors.push(row);
    if (row.Status === 'NOT CONFIRMED') result.notConfirmed += 1;
  }
  return [...byName.values()];
}

function verdictOf(result: CampaignResult): { label: string; className: string } {
  if (result.errors.length) return { label: 'Could not check', className: 'verdict verdict-error' };
  if (result.wrong) return { label: `${result.wrong} to fix`, className: 'verdict verdict-wrong' };
  // Not wrong, but the sheet cannot confirm it: someone has to say where it came from.
  if (result.notConfirmed) return { label: `${result.notConfirmed} not confirmed yet`, className: 'verdict verdict-missing' };
  if (!result.ok) return { label: 'Nothing to compare', className: 'verdict verdict-missing' };
  return { label: 'All correct', className: 'verdict verdict-ok' };
}

const RESULT_LABEL: Record<ReportStatus, string> = {
  OK: 'Correct',
  WRONG: 'Wrong',
  'FIELD NOT FOUND': 'Not in Ribit',
  'NOT CONFIRMED': 'Not confirmed yet',
  CONFIRMED: 'Confirmed',
  ERROR: 'Error',
  INFO: 'Sheet only'
};

function HomeView({ status, onChange, onShowAll }: { status: Status | null; onChange: () => void; onShowAll: () => void }) {
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [showCorrect, setShowCorrect] = useState(true);

  useEffect(() => {
    api.report().then((report) => setRows(report.rows), () => setRows([]));
  }, [status?.reportUpdatedAt]);

  const campaigns = useMemo(() => groupByCampaign(rows), [rows]);
  const busy = Boolean(status?.job?.running);
  // Ribit ends idle logins; an expired login counts as logged out.
  const loginExpired = status?.ribitLogin?.state === 'expired';
  const loggedIn = Boolean(status?.sessionSavedAt) && !loginExpired;
  const googleConnected = Boolean(status?.googleConnectedAt || status?.googleServiceAccount || status?.googleAccount || status?.googleBrowserAccount);
  // A linked sheet counts once Google is connected (it is downloaded at check
  // time); an uploaded copy counts too, and is used until Google is set up.
  const hasSheet = Boolean((status?.googleSheetUrl && googleConnected) || status?.sheet);
  const [sheetLink, setSheetLink] = useState('');
  const [editingLink, setEditingLink] = useState(false);

  const saveLink = async () => {
    setMessage('');
    try {
      const result = await api.saveGoogleSheet(sheetLink.trim());
      setEditingLink(false);
      setMessage(result.checking ? 'Link saved. Checking every campaign now…' : googleConnected ? 'Link saved.' : 'Link saved. Now click "Connect Google account".');
      onChange();
    } catch (error) {
      setMessage((error as Error).message);
    }
  };

  const connectGoogle = async () => {
    setMessage('');
    try {
      await api.connectGoogle();
      onChange();
    } catch (error) {
      setMessage((error as Error).message);
    }
  };

  const login = async () => {
    setMessage('');
    try {
      await api.login();
      onChange();
    } catch (error) {
      setMessage((error as Error).message);
    }
  };

  const checkAll = async () => {
    setMessage('');
    try {
      await api.check();
      onChange();
    } catch (error) {
      setMessage((error as Error).message);
    }
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setMessage('');
    try {
      const result = await api.uploadSheet(await file.arrayBuffer());
      setMessage(`Sheet saved: ${result.rowCount} campaigns.${result.checking ? ' Checking them now…' : loggedIn ? '' : ' Now log in to Ribit to check them.'}`);
      onChange();
    } catch (error) {
      setMessage((error as Error).message);
    }
  };

  const toggle = (name: string) => {
    const next = new Set(open);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setOpen(next);
  };

  const correct = campaigns.filter((c) => verdictOf(c).label === 'All correct').length;
  const wrong = campaigns.filter((c) => !c.errors.length && c.wrong).length;
  const unconfirmed = campaigns.filter((c) => !c.errors.length && c.notConfirmed).length;
  const failed = campaigns.filter((c) => c.errors.length).length;
  const shown = showCorrect ? campaigns : campaigns.filter((c) => verdictOf(c).label !== 'All correct');

  return (
    <>
      <section className="setup-grid">
        <div className={`card setup-card ${loggedIn ? 'done' : ''}`}>
          <span className="step-mark" aria-hidden>{loggedIn ? '✓' : '1'}</span>
          <div>
            <h2>Ribit login</h2>
            <p className={loginExpired ? 'error-text' : 'muted'}>
              {loginExpired
                ? 'Your Ribit login has expired. Log in again; automatic checks are paused until you do.'
                : loggedIn ? `Logged in ${formatTime(status?.sessionSavedAt)}.` : 'Log in once; you type your password into Ribit only.'}
            </p>
            {status?.interactiveLogin === false ? (
              <RibitLoginForm again={loggedIn} disabled={busy} onLoggedIn={onChange} />
            ) : (
              <button className={loggedIn ? 'button secondary' : 'button'} disabled={busy} onClick={login}>
                {loggedIn ? 'Log in again' : 'Log in to Ribit'}
              </button>
            )}
          </div>
        </div>
        <div className={`card setup-card ${hasSheet ? 'done' : ''}`}>
          <span className="step-mark" aria-hidden>{hasSheet ? '✓' : '2'}</span>
          <div className="grow">
            <h2>Google Sheet</h2>
            {status?.googleSheetUrl ? (
              <>
                <p className="muted">
                  {googleConnected
                    ? `Linked. The latest version is downloaded before every check${status.sheet ? ` (last copy: ${status.sheet.rowCount} campaigns, ${formatTime(status.sheetUpdatedAt)})` : ''}.`
                    : 'Linked. Connect the Google account that can open this sheet.'}
                </p>
                <p className="sheet-link"><a href={status.googleSheetUrl} target="_blank" rel="noreferrer">{status.googleSheetUrl}</a></p>
                <GoogleSignIn status={status} onChange={onChange} />
                {status.interactiveLogin === false && !status.googleOAuth && (
                  status.googleServiceAccount ? (
                    <p className="muted small">
                      In Google Sheets, click <strong>Share</strong> and add <code>{status.googleServiceAccount}</code> as a <strong>Viewer</strong>. That is all the server needs to read it.
                    </p>
                  ) : !googleConnected && (
                    <p className="muted small">Google access is not set up on the server yet, so the sheet cannot be read from the link. Until it is, upload the .xlsx below.</p>
                  )
                )}
                <div className="row">
                  {status.interactiveLogin !== false && (
                    <button className={googleConnected ? 'button secondary' : 'button'} disabled={busy} onClick={connectGoogle}>
                      {googleConnected ? 'Reconnect Google account' : 'Connect Google account'}
                    </button>
                  )}
                  <button className="link" disabled={busy} onClick={() => { setSheetLink(status.googleSheetUrl ?? ''); setEditingLink(true); }}>Change link</button>
                </div>
              </>
            ) : (
              <p className="muted">Paste the link to your Google Sheet. It is downloaded fresh before every check, so you never upload it again.</p>
            )}
            {(!status?.googleSheetUrl || editingLink) && (
              <div className="row">
                <input className="input grow" placeholder="https://docs.google.com/spreadsheets/d/…" value={sheetLink} onChange={(e) => setSheetLink(e.target.value)} />
                <button className="button" disabled={busy || !sheetLink.trim()} onClick={saveLink}>Save link</button>
              </div>
            )}
            <label className={`link small ${busy ? 'disabled' : ''}`}>
              Or upload an .xlsx file instead
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={upload} disabled={busy} hidden />
            </label>
          </div>
        </div>
      </section>
      {message && <p className="hint">{message}</p>}

      <section className="card">
        <div className="card-head">
          <h2>Results</h2>
          <div className="row">
            {status?.reportUpdatedAt && <span className="muted">Checked {formatTime(status.reportUpdatedAt)}</span>}
            <button className="button" disabled={busy || !loggedIn || !hasSheet} onClick={checkAll}>Check all campaigns again</button>
          </div>
        </div>

        {!campaigns.length && (
          <p className="muted">
            {!loggedIn || !hasSheet
              ? 'Link your Google Sheet and log in to Ribit. Every campaign is then checked automatically.'
              : busy ? 'Checking…' : 'No results yet. Click "Check all campaigns again".'}
          </p>
        )}

        {campaigns.length > 0 && (
          <>
            <div className="tiles">
              <div className="tile on static"><span className="muted">Campaigns</span><strong>{campaigns.length}</strong></div>
              <div className="tile on static"><span className="pill pill-ok">All correct</span><strong>{correct}</strong></div>
              <div className="tile on static"><span className="pill pill-wrong">Need fixing</span><strong>{wrong}</strong></div>
              <div className="tile on static"><span className="pill pill-not-confirmed">Not confirmed yet</span><strong>{unconfirmed}</strong></div>
              <div className="tile on static"><span className="pill pill-error">Could not check</span><strong>{failed}</strong></div>
            </div>
            {correct > 0 && (
              <label className="check-toggle">
                <input type="checkbox" checked={showCorrect} onChange={(e) => setShowCorrect(e.target.checked)} />
                {correct > 1 ? `Show the ${correct} campaigns that are all correct` : 'Show the campaign that is all correct'}
              </label>
            )}
            {!shown.length && <p className="ok-text">Every campaign matches the sheet.</p>}
            <div className="campaign-list">
              {shown.map((campaign) => {
                const verdict = verdictOf(campaign);
                // Campaigns with problems start open.
                const expanded = open.has(campaign.name) !== (verdict.label !== 'All correct');
                return (
                  <div key={campaign.name} className="campaign">
                    <button className="campaign-head" aria-expanded={expanded} onClick={() => toggle(campaign.name)}>
                      <span className="chevron" aria-hidden>{expanded ? '▾' : '▸'}</span>
                      <span className="campaign-name">
                        {campaign.name}
                        {campaign.ribit && <span className="ribit-link">{campaign.ribit.tab ? `Build sheet tab: ${campaign.ribit.tab}` : 'No build sheet tab for this Ribit campaign'}</span>}
                      </span>
                      <span className="muted small">{campaign.ok} correct{campaign.notInRibit.length ? ` · ${campaign.notInRibit.length} not in Ribit` : ''}</span>
                      <span className={verdict.className}>{verdict.label}</span>
                    </button>
                    {expanded && campaign.ribit?.url && (
                      <p className="ribit-open"><a href={campaign.ribit.url} target="_blank" rel="noreferrer">Open this campaign in Ribit</a></p>
                    )}
                    {expanded && campaign.ribit?.url && (
                      <GraphicControl campaignUrl={campaign.ribit.url} graphic={status?.graphics?.[campaign.ribit.url]} onChange={onChange} />
                    )}
                    {expanded && <CampaignTables campaign={campaign} onChange={onChange} />}
                  </div>
                );
              })}
            </div>
            <p className="hint">
              Ribit is the source of truth: every campaign in Ribit is checked against its build sheet tab. "Not confirmed yet" means Ribit has it but the build sheet does not, so it cannot be checked: use "Confirm…" to say where the dealer got it. "Not in Ribit" means the field is not on the Ribit campaign page.
              To compare it anyway, link it to a field in <strong>Field mapping</strong>. <button className="link" onClick={onShowAll}>See every field in one table</button>
            </p>
          </>
        )}
      </section>
    </>
  );
}

function ReportView({ reportUpdatedAt }: { reportUpdatedAt: string | null }) {
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [error, setError] = useState('');
  const [statuses, setStatuses] = useState<Set<ReportStatus>>(new Set(['WRONG', 'FIELD NOT FOUND', 'ERROR']));
  const [campaign, setCampaign] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    api.report().then((report) => {
      setRows(report.rows);
      setError('');
    }, (e: Error) => setError(`Could not read report.csv: ${e.message}`));
  }, [reportUpdatedAt]);

  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    rows.forEach((row) => (result[row.Status] = (result[row.Status] ?? 0) + 1));
    return result;
  }, [rows]);
  const campaigns = useMemo(() => [...new Set(rows.map((row) => row.Campaign))], [rows]);
  const problemCampaigns = useMemo(() => new Set(rows.filter((r) => r.Status !== 'OK').map((r) => r.Campaign)).size, [rows]);

  const shown = rows.filter((row) =>
    statuses.has(row.Status) &&
    (!campaign || row.Campaign === campaign) &&
    (!search || Object.values(row).some((value) => value.toLowerCase().includes(search.toLowerCase())))
  );

  const toggle = (status: ReportStatus) => {
    const next = new Set(statuses);
    if (next.has(status)) next.delete(status);
    else next.add(status);
    setStatuses(next);
  };

  if (!rows.length) {
    return (
      <section className="card">
        <h2>Report</h2>
        {error ? <p className="error-text">{error}</p> : <p className="muted">No report yet. Run a check from the Campaigns page.</p>}
      </section>
    );
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>Report</h2>
        <span className="muted">Updated {formatTime(reportUpdatedAt)} · {campaigns.length} campaigns, {problemCampaigns} with problems</span>
      </div>
      <div className="tiles">
        {STATUSES.map((status) => (
          <button key={status} className={`tile ${statuses.has(status) ? 'on' : ''}`} aria-pressed={statuses.has(status)} onClick={() => toggle(status)}>
            <span className={statusClass(status)}>{status}</span>
            <strong>{counts[status] ?? 0}</strong>
          </button>
        ))}
      </div>
      <div className="row">
        <select className="input" value={campaign} onChange={(e) => setCampaign(e.target.value)}>
          <option value="">All campaigns</option>
          {campaigns.map((name) => <option key={name}>{name}</option>)}
        </select>
        <input className="input" placeholder="Search values" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Campaign</th><th>Field</th><th>Sheet value</th><th>Ribit value</th><th>Status</th><th>Note</th></tr>
          </thead>
          <tbody>
            {shown.map((row, i) => (
              <tr key={i} className={row.Status === 'OK' ? '' : 'problem'}>
                <td>{row.Campaign}</td>
                <td>{row.Field}</td>
                <td className="value">{row['Sheet value'] || <span className="muted">(empty)</span>}</td>
                <td className="value">{row['Ribit value'] || <span className="muted">(empty)</span>}</td>
                <td><span className={statusClass(row.Status)}>{row.Status}</span></td>
                <td className="muted">{row.Note}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={6} className="muted">Nothing matches these filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Which tab or step a field from an inspect section is on. */
function locationOf(section: string): Pick<FieldMapping, 'tab' | 'step'> {
  const tab = section.match(/^Tab: (.+)$/);
  if (tab) return { tab: tab[1] };
  const step = section.match(/^Step: (.+) \(https?:\/\/.+\)$/);
  if (step) return { step: step[1] };
  return {};
}

function guessType(value: string): FieldType {
  if (/^(true|false)$/.test(value)) return 'boolean';
  if (/^\d{4}-\d{2}-\d{2}|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$|[a-z]{3,9} \d{1,2},? \d{4}/i.test(value)) return 'date';
  if (/^[\s$€£₹(+-]*[\d.,]+\s*[%kmb)]?$/i.test(value)) return 'number';
  return 'text';
}

function MappingView({ status, onSaved }: { status: Status | null; onSaved: () => void }) {
  const [config, setConfig] = useState<Config | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [inspectUrl, setInspectUrl] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [inspected, setInspected] = useState<InspectResult | null>(null);
  const [inspectError, setInspectError] = useState('');
  const columns = status?.sheet?.columns ?? [];

  useEffect(() => {
    api.mapping().then((result) => {
      setConfig(result.config);
      setProblems(result.problems);
    }, (e: Error) => setMessage(e.message));
  }, []);

  if (!config) return <p className="muted">{message || 'Loading…'}</p>;

  const update = (patch: Partial<Config>) => setConfig({ ...config, ...patch });
  const updateField = (index: number, patch: Partial<FieldMapping>) =>
    update({ fields: config.fields.map((field, i) => (i === index ? { ...field, ...patch } : field)) });
  const removeField = (index: number) => update({ fields: config.fields.filter((_, i) => i !== index) });

  const addFromPage = (column: string, label: string, selector: string | undefined, section: string, type: FieldType) => {
    if (!column) return;
    // Map by label when the page has one; a selector only when it does not.
    const mapping: FieldMapping = { column, ...(label ? { label } : { selector }), ...locationOf(section), type };
    update({ fields: [...config.fields.filter((f) => f.column !== column), mapping] });
  };

  const runInspect = async () => {
    setInspecting(true);
    setInspectError('');
    try {
      setInspected(await api.inspect(inspectUrl.trim()));
    } catch (error) {
      setInspectError((error as ApiError).body?.loginExpired ? 'Login expired. Run "npm run login" in the terminal, then try again.' : (error as Error).message);
    } finally {
      setInspecting(false);
      onSaved();
    }
  };

  const save = async () => {
    setMessage('');
    try {
      await api.saveMapping(config);
      setProblems([]);
      setMessage('Mapping saved to field-mapping.json.');
      onSaved();
    } catch (error) {
      const body = (error as ApiError).body;
      setProblems((body?.problems as string[]) ?? []);
      setMessage((error as Error).message);
    }
  };

  const columnOptions = (value: string) => (
    <>
      <option value="">{columns.length ? 'Choose a column' : 'Upload your sheet (.xlsx) first'}</option>
      {columns.map((column) => <option key={column}>{column}</option>)}
      {value && !columns.includes(value) && <option>{value}</option>}
    </>
  );

  return (
    <>
      <section className="card">
        <h2>1. Inspect one campaign</h2>
        <p className="hint">Paste a Ribit campaign URL. The page is opened read-only and every field it shows is listed, tab by tab.</p>
        <div className="row">
          <input className="input grow" placeholder="https://app.ribit.ai/…" value={inspectUrl} onChange={(e) => setInspectUrl(e.target.value)} />
          <button className="button" disabled={inspecting || !/^https?:\/\//.test(inspectUrl.trim()) || !status?.sessionSavedAt} onClick={runInspect}>
            {inspecting ? 'Inspecting…' : 'Inspect'}
          </button>
        </div>
        {!status?.sessionSavedAt && <p className="hint">Log in first: run <code>npm run login</code> in the terminal.</p>}
        {inspectError && <p className="error-text">{inspectError}</p>}
        {inspected && (
          <div className="inspect">
            <p className="muted">{inspected.title} · {inspected.url}{inspected.blockedRequests.length ? ` · blocked ${inspected.blockedRequests.length} write request(s)` : ''}</p>
            {inspected.skipped.map((s) => <p key={s} className="error-text">Skipped {s}</p>)}
            {inspected.sections.map(({ section, snapshot }) => (
              <div key={section} className="inspect-section">
                <h3>{section}</h3>
                <table>
                  <thead>
                    <tr><th>Label on page</th><th>Current value</th><th>Matches sheet column</th></tr>
                  </thead>
                  <tbody>
                    {[
                      ...snapshot.fields.map((f) => ({ label: f.label, value: f.value, selector: f.selectors[0], note: f.labelSource === 'nearby' ? 'label guessed from nearby text' : f.labelSource === 'placeholder' ? 'label is a placeholder' : !f.label && !f.selectors[0] ? 'no label or stable selector: cannot be mapped' : '' })),
                      ...snapshot.pairs.map((p) => ({ label: p.label, value: p.value, selector: undefined, note: p.kind }))
                    ].map((item, i) => {
                      const mapped = config.fields.find((f) => (item.label ? f.label === item.label : f.selector === item.selector) && (f.tab ?? '') === (locationOf(section).tab ?? '') && (f.step ?? '') === (locationOf(section).step ?? ''));
                      const mappable = Boolean(item.label || item.selector);
                      return (
                        <tr key={i} className={mapped ? 'mapped' : ''}>
                          <td>
                            {item.label || <span className="muted">(no label){item.selector ? ` ${item.selector}` : ''}</span>}
                            {item.note && <div className="note">{item.note}</div>}
                          </td>
                          <td className="value">{item.value || <span className="muted">(empty)</span>}</td>
                          <td>
                            <select
                              className="input"
                              disabled={!mappable}
                              value={mapped?.column ?? ''}
                              onChange={(e) => addFromPage(e.target.value, item.label, item.selector, section, guessType(item.value))}
                            >
                              {columnOptions(mapped?.column ?? '')}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>2. Confirm the mapping</h2>
          <button className="button" onClick={save}>Save mapping</button>
        </div>
        {message && <p className={problems.length ? 'error-text' : 'hint'}>{message}</p>}
        {problems.length > 0 && <ul className="error-text">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}

        <div className="grid">
          <label>Campaign name column
            <select className="input" value={config.campaignNameColumn.startsWith('TODO') ? '' : config.campaignNameColumn} onChange={(e) => update({ campaignNameColumn: e.target.value })}>
              {columnOptions(config.campaignNameColumn.startsWith('TODO') ? '' : config.campaignNameColumn)}
            </select>
          </label>
          <label>Campaign URL column
            <select className="input" value={config.urlColumn} onChange={(e) => update({ urlColumn: e.target.value })}>
              {columnOptions(config.urlColumn)}
            </select>
          </label>
          <label>Dates in the sheet
            <select className="input" value={config.dateOrder.sheet} onChange={(e) => update({ dateOrder: { ...config.dateOrder, sheet: e.target.value as DateOrder } })}>
              {DATE_ORDERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label>Dates in Ribit
            <select className="input" value={config.dateOrder.ribit} onChange={(e) => update({ dateOrder: { ...config.dateOrder, ribit: e.target.value as DateOrder } })}>
              {DATE_ORDERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label>Decimal separator
            <select className="input" value={config.decimalSeparator} onChange={(e) => update({ decimalSeparator: e.target.value as '.' | ',' })}>
              <option value=".">Point (1,234.56)</option>
              <option value=",">Comma (1.234,56)</option>
            </select>
          </label>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Sheet column</th><th>Ribit label or selector</th><th>Tab / step</th><th>Compare as</th><th /></tr>
            </thead>
            <tbody>
              {config.fields.map((field, i) => (
                <tr key={i}>
                  <td>
                    <select className="input" value={field.column} onChange={(e) => updateField(i, { column: e.target.value })}>
                      {columnOptions(field.column)}
                    </select>
                  </td>
                  <td>{field.label ? `label: ${field.label}` : `selector: ${field.selector}`}</td>
                  <td>{field.tab ? `tab: ${field.tab}` : field.step ? `step: ${field.step}` : <span className="muted">main page</span>}</td>
                  <td>
                    <select className="input" value={field.type ?? 'text'} onChange={(e) => updateField(i, { type: e.target.value as FieldType })}>
                      {FIELD_TYPES.map((t) => <option key={t}>{t}</option>)}
                    </select>
                  </td>
                  <td><button className="button secondary small" onClick={() => removeField(i)}>Remove</button></td>
                </tr>
              ))}
              {!config.fields.length && <tr><td colSpan={5} className="muted">No fields yet. Inspect a campaign above and choose a column for each field.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
