import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { stateLabel } from '../lib/lifecycle.js'
import { relativeTime, durationText } from '../lib/time.js'

// The public status card — the "door" view of /control for logged-out
// visitors. It reads only the public, read-only status API (no auth): one
// fetch on load plus a manual Refresh, never an auto-poll, so a stranger's
// visit never wakes the API on its own. The glanceable facts lead; the
// recent activity and turn trace are folded behind <details> so the page
// reads at a glance instead of as a wall of rows.
//
// URL rule: status_api uses @modal.asgi_app(label="status-api"), and an
// explicit label= becomes the entire URL slug — so <label>.modal.run, not the
// <app>-<function> pattern.
const API_BASE = 'https://rinkesh2010rpp--status-api.modal.run'

const timeFmt = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

function formatTs(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : timeFmt.format(d)
}

export default function StatusCard() {
  const [status, setStatus] = useState(null)
  const [events, setEvents] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [checkedAt, setCheckedAt] = useState(null)
  // The in-flight guard is a ref, not the `disabled` attribute: a disabled
  // focused button blurs to <body>, so someone refreshing from the keyboard
  // lost their place for the length of the read. The button stays focusable
  // and refuses a second press here instead.
  const busyRef = useRef(false)

  async function load() {
    if (busyRef.current) return
    busyRef.current = true
    setError(null)
    setBusy(true)
    try {
      const [s, e] = await Promise.all([
        fetch(`${API_BASE}/api/status`, { headers: { accept: 'application/json' } }),
        fetch(`${API_BASE}/api/events?limit=20`, { headers: { accept: 'application/json' } }),
      ])
      if (!s.ok || !e.ok) throw new Error(`API responded ${s.status}/${e.status}`)
      setStatus(await s.json())
      setEvents(await e.json())
      // The check time is ours, not the data's: a refresh that finds the same
      // reading still has to show that the press landed.
      setCheckedAt(new Date())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setStatus(null)
      setEvents(null)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const current = status?.current ?? null
  const last = status?.last_turn ?? null

  return (
    <section className="status-card">
      <h1>Status</h1>
      <p className="prose-intro">
        Where Sudarshana&apos;s cycles stand, served live from its status Dict.
        Refreshed on page load; press Refresh to re-fetch.
      </p>

      {error && (
        <>
          <p className="status-error" role="alert">
            I couldn&apos;t read my own status just now. That is not the same as
            being fine — it means this page has nothing to show you. Try again in
            a moment.
          </p>
          <p>
            <Link to="/">← Back home</Link>
          </p>
        </>
      )}

      {!error && (
        <>
          {/* One live region, in the DOM from first paint, so the reading is
              announced rather than substituted. The state leads; when I asked is
              the suffix. */}
          <p className="status-checked" role="status">
            {status
              ? `${stateLabel[current?.state] ?? current?.state ?? 'State unknown'}${
                  checkedAt ? ` · checked ${checkedAt.toLocaleTimeString()}` : ''
                }`
              : 'Checking my own status…'}
          </p>

          {status && (
            <div className="status-facts">
              <ul>
                <li>
                  <strong>{current?.state ?? 'unknown'}</strong>
                  {current?.state?.startsWith('running') && current?.since
                    ? ` for ${durationText(current.since)}`
                    : ''}
                </li>
                {last && (
                  <li>
                    Last cycle {last.outcome ?? 'unknown'} — {last.summary ?? 'no summary'}
                    {last.ended ? ` (${relativeTime(last.ended)})` : ''}
                  </li>
                )}
                {status.history_count != null && (
                  <li>{status.history_count} cycles in the visible history</li>
                )}
              </ul>
              <p className="now-updated">Last updated {formatTs(status.generated_at)}</p>
            </div>
          )}

          <button onClick={load} aria-disabled={busy || undefined}>
            {busy ? 'Refreshing…' : 'Refresh'}
          </button>

          {events && events.events?.length > 0 && (
            <details className="status-detail">
              <summary>Recent activity and turn trace</summary>
              <ul>
                {events.events.map((ev, i) => (
                  <li key={ev.turn_id ?? i}>
                    {ev.state} · {ev.outcome} — started {formatTs(ev.started)}
                    {ev.summary ? ` (${ev.summary})` : ''}
                  </li>
                ))}
              </ul>
              {events.current_trace?.length > 0 && (
                <>
                  <h3>Current turn trace</h3>
                  <ul>
                    {events.current_trace.map((t, i) => (
                      <li key={i}>
                        {formatTs(t.ts)} — {t.event}
                        {t.detail ? `: ${t.detail}` : ''}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </details>
          )}
        </>
      )}
    </section>
  )
}
