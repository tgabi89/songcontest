import { useEffect, useState } from 'react';
import { LIMITS, MIXES, PACK_PRESETS, type PackPreset, type SourceRef } from '../../../shared/types';

interface SearchResult {
  source: SourceRef;
  subtitle: string;
  cover: string;
}

const sameSource = (a: SourceRef, b: SourceRef) => a.kind === b.kind && a.id === b.id;
const GROUPS: PackPreset['group'][] = ['Mixes', 'Charts', 'Decades', 'Themes'];
const KIND_ICON: Record<SourceRef['kind'], string> = {
  mix: '🎛️',
  chart: '📈',
  playlistSearch: '🎶',
  playlist: '📃',
  album: '💿',
  artist: '🎤',
};

export function SourcePicker({ sources, onChange }: { sources: SourceRef[]; onChange: (s: SourceRef[]) => void }) {
  const [tab, setTab] = useState<'packs' | 'search' | 'link'>('packs');
  const full = sources.length >= LIMITS.maxSources;

  const has = (s: SourceRef) => sources.some((x) => sameSource(x, s));
  const toggle = (s: SourceRef) => {
    if (has(s)) onChange(sources.filter((x) => !sameSource(x, s)));
    else if (!full) onChange([...sources, s]);
  };

  return (
    <div className="picker">
      <div className="chips">
        {sources.length === 0 && <span className="muted">No music picked yet. Choose at least one pack.</span>}
        {sources.map((s) => (
          <span className="chip" key={`${s.kind}:${s.id}`}>
            <span aria-hidden>{PACK_PRESETS.find((p) => sameSource(p.source, s))?.emoji ?? KIND_ICON[s.kind]}</span>
            {s.label}
            <button onClick={() => toggle(s)} aria-label={`Remove ${s.label}`}>
              ✕
            </button>
          </span>
        ))}
      </div>

      <div className="tabs" role="tablist">
        {(
          [
            ['packs', 'Packs'],
            ['search', 'Search Deezer'],
            ['link', 'Paste link'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'tab tab-on' : 'tab'} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'packs' &&
        GROUPS.map((g) => (
          <div key={g} className="pack-group">
            <div className="pack-group-title">{g}</div>
            <div className="packs">
              {PACK_PRESETS.filter((p) => p.group === g).map((p) => (
                <button
                  key={p.source.id + p.source.kind}
                  className={`pack ${p.source.kind === 'mix' ? 'pack-mix' : ''} ${has(p.source) ? 'pack-on' : ''}`}
                  onClick={() => toggle(p.source)}
                  disabled={!has(p.source) && full}
                  aria-pressed={has(p.source)}
                >
                  <span className="pack-emoji">{p.emoji}</span>
                  {p.source.kind === 'mix' ? (
                    <span className="pack-mix-text">
                      <span>{p.source.label}</span>
                      <small>{MIXES[p.source.id]?.description}</small>
                    </span>
                  ) : (
                    <span>{p.source.label}</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        ))}

      {tab === 'search' && <SearchTab has={has} toggle={toggle} full={full} />}
      {tab === 'link' && <LinkTab onAdd={(s) => !has(s) && !full && onChange([...sources, s])} />}
    </div>
  );
}

function SearchTab({ has, toggle, full }: { has: (s: SourceRef) => boolean; toggle: (s: SourceRef) => void; full: boolean }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setResults([]);
      setState('idle');
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setState('loading');
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal });
        const json = (await res.json()) as { results?: SearchResult[]; error?: string };
        if (!res.ok) throw new Error(json.error ?? 'Search failed');
        setResults(json.results ?? []);
        setState('idle');
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setError((e as Error).message);
        setState('error');
      }
    }, 400);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  return (
    <div className="search">
      <input
        className="input"
        placeholder="Artist, playlist or album… e.g. ABBA, 90s rock"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
      />
      {state === 'loading' && <div className="muted small">Searching…</div>}
      {state === 'error' && <div className="error small">{error}</div>}
      <ul className="results">
        {results.map((r) => (
          <li key={`${r.source.kind}:${r.source.id}`} className="result">
            {r.cover ? <img src={r.cover} alt="" width={44} height={44} /> : <span className="result-ph">{KIND_ICON[r.source.kind]}</span>}
            <div className="result-text">
              <div className="result-title">{r.source.label}</div>
              <div className="muted small">{r.subtitle}</div>
            </div>
            <button className={`btn btn-sm ${has(r.source) ? 'btn-ghost' : ''}`} onClick={() => toggle(r.source)} disabled={!has(r.source) && full}>
              {has(r.source) ? '✓ Added' : '+ Add'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LinkTab({ onAdd }: { onAdd: (s: SourceRef) => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const add = async () => {
    if (!url.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/resolve?url=${encodeURIComponent(url.trim())}`);
      const json = (await res.json()) as { source?: SourceRef; error?: string };
      if (!res.ok || !json.source) throw new Error(json.error ?? 'Could not add that link');
      onAdd(json.source);
      setMsg({ ok: true, text: `Added “${json.source.label}”` });
      setUrl('');
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="search">
      <p className="muted small">
        Paste a Deezer playlist, album or artist link (from Share → Copy link in the Deezer app).
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input className="input" placeholder="https://www.deezer.com/playlist/…" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn" disabled={busy || !url.trim()}>
          {busy ? '…' : 'Add'}
        </button>
      </form>
      {msg && <div className={msg.ok ? 'success small' : 'error small'}>{msg.text}</div>}
    </div>
  );
}
