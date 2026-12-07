import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import netlifyIdentity, { ensureIdentity } from '../identity.js'
import ControlHead from '../components/ControlHead.jsx'
import ControlAsks from '../components/ControlAsks.jsx'
import ControlDone from '../components/ControlDone.jsx'
import ControlNow from '../components/ControlNow.jsx'
import ControlRoadmap from '../components/ControlRoadmap.jsx'
import { pacificDay } from '../lib/pacific.js'
import SessionsPanel from '../components/SessionsPanel.jsx'
import TranscriptView from '../components/TranscriptView.jsx'
import LogView from '../components/LogView.jsx'
import { sizeFmt } from '../components/format.js'
import { extractNowLine } from '../components/stateText.js'
import StatusCard from '../components/StatusCard.jsx'

// Control panel — private page at /control (not in the public nav).
//
// Auth = Netlify Identity on this site. Identity is initialized app-wide in
// src/identity.js (via App) so a pending #invite_token is caught on any page.
// The widget itself is the sign-in UI.
//
// Data = the private control API on Modal (read-only): sessions (+ transcript
// tail, server-sliced so the multi-MB live session stays cheap), daily logs,
// state (state.md / decisions.md / ROADMAP) and action files. Every fetch is
// behind the same Identity JWT; nothing here is baked into the bundle.
const CONTROL_API = 'https://rinkesh2010rpp--control-api.modal.run'

// One authenticated fetch against the control API. Refresh() mints a fresh
// 1-hour access JWT from the widget's session, so long-lived tabs stay valid.
async function authFetch(path) {
  const jwt = await netlifyIdentity.refresh()
  const res = await fetch(`${CONTROL_API}${path}`, {
    headers: { accept: 'application/json', authorization: `Bearer ${jwt}` },
  })
  if (res.status === 401 || res.status === 403) {
    throw new Error(`access denied (${res.status})`)
  }
  if (!res.ok) throw new Error(`control API responded ${res.status}`)
  return res.json()
}

const timeFmt = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

export default function Control() {
  const { id: routeSession, date: routeDate } = useParams()
  const navigate = useNavigate()
  const filterRef = useRef(null)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [user, setUser] = useState(() => netlifyIdentity.currentUser())
  const [sessions, setSessions] = useState(null)
  const [logs, setLogs] = useState(null)
  const [loadedAt, setLoadedAt] = useState(null) // when the strip data was fetched
  const [phase, setPhase] = useState('idle') // idle|loading|ready|unavailable|error
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false) // a refresh over a panel that already has data
  // A pressed read that lands in a panel other than the one it started in
  // unmounts whatever held the focus, so focus falls to <body> and a keyboard
  // user is back at the top of the document with nothing to say where the panel
  // went. Set on the press, consumed by the effect below once the new panel is
  // committed. Never set on mount or a background pull.
  const landRef = useRef(false)
  const contentRef = useRef(null) // the block that is on screen for this phase
  // A section press replaces the panel under it, and the pressed button goes
  // with the panel (the overview's "go deeper" row unmounts the moment the tab
  // changes; the nav re-renders). Measured 11-19 on all 20 section pairs: focus
  // landed on <body> every time, so a keyboard user lost their place at every
  // switch. Same rule as a pressed read — the new section's first heading — so
  // it reuses `landRef`, and the effect below also watches `tab`.
  const goTab = (t) => {
    if (t === tab) return
    landRef.current = true
    setTab(t)
  }
  const [checked, setChecked] = useState(null) // {at, how:'refresh'|'again'} — the last press-driven read that landed
  const inFlight = useRef(false) // a refresh press already running
  const [view, setView] = useState(null) // {kind:'session'|'log', id} or null
  const [detail, setDetail] = useState(null) // {loading, data, error}
  const [stateData, setStateData] = useState(null) // /api/control/state payload
  const [stateBusy, setStateBusy] = useState(false)
  const [stateNote, setStateNote] = useState(null)
  // A ref, not the state flag: `stateBusy` is stale within a single task, and
  // the button no longer carries `disabled` (see below), so the guard is here.
  const stateBusyRef = useRef(false)
  const [stateErr, setStateErr] = useState(null)
  const [actions, setActions] = useState(null) // action-file list
  const [actionsBusy, setActionsBusy] = useState(false)
  const [actionsNote, setActionsNote] = useState(null)
  const actionsBusyRef = useRef(false)
  const [actionsErr, setActionsErr] = useState(null)
  const [activeAction, setActiveAction] = useState(null) // {id, loading, data, error}
  // cc-usability: one screen per need. Tab bar (Overview | Conversations | Logs |
  // System) replaces the single long vertical stack; an opened transcript/day log
  // REPLACES the main content instead of appending below everything.
  const [tab, setTab] = useState('overview')
  // /control rebuild (11-08): the panel answers three questions, not a file
  // tree. "Am I OK" is served whole by /api/control/overview — fetched
  // separately from the file lists so an undeployed endpoint degrades to one
  // honest notice instead of taking the whole page down.
  const [overview, setOverview] = useState(null)
  const [overviewBusy, setOverviewBusy] = useState(false)
  const [overviewErr, setOverviewErr] = useState(null)
  // Log files are named on the operator's Pacific day, so "Today" on the
  // timeline must use the same day — otherwise an 11pm (or 00:30) cycle files
  // under the wrong heading. pacificDay applies the DST rule; a fixed UTC-8 was
  // wrong from March to November.
  const todayISO = pacificDay()
  const [focusTick, setFocusTick] = useState(0) // '/' on Overview/Logs jumps & focuses session filter


  useEffect(() => {
    ensureIdentity()
    const onLogin = () => setUser(netlifyIdentity.currentUser())
    const onLogout = () => {
      setUser(null)
      setSessions(null)
      setLogs(null)
      setLoadedAt(null)
      setPhase('idle')
      setError(null)
      setView(null)
      setDetail(null)
      setStateData(null)
      setStateBusy(false)
      setStateErr(null)
      setActions(null)
      setActionsBusy(false)
      setActionsErr(null)
      setActiveAction(null)
      setTab('overview')
      setOverview(null)
      setOverviewBusy(false)
      setOverviewErr(null)
      setFocusTick(0)
    }
    const onInit = (u) => setUser(u || netlifyIdentity.currentUser())
    netlifyIdentity.on('login', onLogin)
    netlifyIdentity.on('logout', onLogout)
    netlifyIdentity.on('init', onInit)
    return () => {
      netlifyIdentity.off('login', onLogin)
      netlifyIdentity.off('logout', onLogout)
      netlifyIdentity.off('init', onInit)
    }
  }, [])

  // `keep` = a refresh over a panel that is ALREADY showing data. Blanking it
  // to the first-paint skeleton unmounts the content under the person's focus
  // (focus falls to <body>) and announces nothing about the read it just made,
  // so a refresh looks exactly like a page that went away and came back.
  // `press` = a person asked for this read, as opposed to the mount effect or a
  // background pull. Only a press is announced, and only a press says when.
  async function load({ keep = false, press = false } = {}) {
    const holdPanel = keep && phase === 'ready'
    setRefreshing(press)
    if (!holdPanel) setPhase('loading')
    setError(null)
    try {
      const [s, l] = await Promise.all([
        authFetch('/api/control/sessions'),
        authFetch('/api/control/logs'),
      ])
      setSessions(Array.isArray(s?.sessions) ? s.sessions : [])
      setLogs(Array.isArray(l?.logs) ? l.logs : [])
      setLoadedAt(new Date())
      setPhase('ready')
      if (press) setChecked({ at: new Date(), how: holdPanel ? 'refresh' : 'again' })
      if (press && !holdPanel) landRef.current = true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      if (!holdPanel) {
        // Nothing on screen to keep — the failure IS the page.
        setSessions(null)
        setLogs(null)
        setPhase('unavailable')
        // A retry that failed again remounts the failure block, and the button
        // that was pressed is gone with the old one — land on the state it
        // replaced the panel with, rather than dropping focus to <body>.
        if (press) landRef.current = true
      }
      // Held panel: keep what it read before, and say the refresh failed.
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => {
    if (user) {
      load()
      loadState(false) // state.md powers the status strip: a background read, not a press
      loadOverview()
    }
    // load() re-runs when the user object changes (login/logout).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  // Where focus lands when a pressed read REPLACES the panel.
  // The button that was pressed is unmounted with the block it lived in, so the
  // browser hands focus to <body> — measured, not assumed: `focus=body` after a
  // successful Retry. The new panel's first h2 is the one element that names the
  // region that replaced it, and it is where a screen reader resumes from.
  // tabindex="-1" lets a heading take focus without joining the tab order, so
  // nothing is added between the person and the panel's controls. Skipped for
  // 'loading' — that is the skeleton, the same shape still being filled in, and
  // focusing a placeholder would announce a panel that does not exist yet.
  // The flag is only consumed when a heading was actually found and focused: a
  // detail view commits `loading` first, and consuming it there would spend the
  // press on a panel whose heading has not arrived yet — measured 11-19, an
  // opened day log and an opened transcript both landed on <body> for that
  // reason, and returned to it on "← back".
  useEffect(() => {
    if (!landRef.current) return
    if (phase !== 'ready' && phase !== 'unavailable') return
    if (view && detail && detail.loading) return
    const heading = contentRef.current?.querySelector('h2')
    if (!heading) return
    landRef.current = false
    heading.setAttribute('tabindex', '-1')
    // .ctrl-land suppresses the ring (see App.css): the panel replacing itself is
    // the feedback, and a ring would sit boxed around the headline until the
    // person moved focus.
    heading.classList.add('ctrl-land')
    heading.focus()
    // `view`/`detail` are here so a press that opens a day log or a transcript
    // re-runs this once its own heading commits, and once again when "← back"
    // puts the list heading back on screen.
  }, [phase, tab, view, detail])

  const detailRef = useRef(null)
  // Direct deep links: /control/sessions/:id and /control/logs/:date load
  // straight into that conversation/day (the Netlify /control/* fallback
  // serves index.html for these). Fire once data is ready, skip if the view
  // already matches (so list clicks and prev/next-day nav don't double-fetch).
  // The detail now REPLACES the main content, so scroll to top = focused landing.
  useEffect(() => {
    if (phase !== 'ready') return
    if (
      routeSession &&
      !(view && view.kind === 'session' && view.id === routeSession)
    ) {
      openSession(routeSession, false)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } else if (
      routeDate &&
      !(view && view.kind === 'log' && view.id === routeDate)
    ) {
      openLog(routeDate, false)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
    // Intentional deps: re-run only when data readiness or the URL changes —
    // openSession/openLog would otherwise be in the closure each render and
    // re-trigger the effect. The view-guard above prevents same-target refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, routeSession, routeDate])

  // Keyboard shortcuts (cc-polish): only while signed in, and never while the
  // user is typing in a field.  ?  toggle help ·  /  focus session filter ·
  //  r  refresh status+state ·  Esc  close detail (or the help card).
  useEffect(() => {
    if (!user) return undefined
    function onKey(e) {
      const t = e.target
      const typing =
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      if (typing) return
      if (e.key === '?') {
        e.preventDefault()
        setShowShortcuts((v) => !v)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        if (showShortcuts) setShowShortcuts(false)
        else if (view) closeDetail()
      } else if (e.key === '/') {
        e.preventDefault()
        // Filter lives in the Conversations tab; jump there, then focus on mount.
        setTab('conversations')
        setFocusTick((t) => t + 1)
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault()
        refreshAll()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // refreshAll/closeDetail are recreated each render; the effect only needs
    // to attach once per signed-in session, keyed on what it actually reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, showShortcuts, view])

  // '/' shortcut: focus the session filter once the Conversations tab mounts.
  useEffect(() => {
    if (tab === 'conversations' && focusTick > 0) filterRef.current?.focus()
  }, [tab, focusTick])

  // `press` = a person chose this (a row press, a prev/next-day step), as
  // against a deep link opening the page: a load must not steal focus from the
  // top of the document, a press must not lose it.
  async function openSession(id, press = true) {
    if (press) landRef.current = true
    setView({ kind: 'session', id })
    setDetail({ loading: true, data: null, error: null })
    navigate(`/control/sessions/${encodeURIComponent(id)}`)
    try {
      // tail=N is server-sliced (bounded at 2000 lines) — the live session
      // file is tens of MB, only the requested window ever ships.
      const d = await authFetch(
        `/api/control/sessions/${encodeURIComponent(id)}?tail=2000`
      )
      setDetail({ loading: false, data: d, error: null })
    } catch (err) {
      setDetail({
        loading: false,
        data: null,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  async function openLog(id, press = true) {
    if (press) landRef.current = true
    const date = String(id).replace(/\.md$/, '')
    setView({ kind: 'log', id: date })
    setDetail({ loading: true, data: null, error: null })
    navigate(`/control/logs/${encodeURIComponent(date)}`)
    try {
      const d = await authFetch(`/api/control/logs/${date}`)
      setDetail({ loading: false, data: d, error: null })
    } catch (err) {
      setDetail({
        loading: false,
        data: null,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // "← back" unmounts itself with the detail it sat in, so the list that comes
  // back has to claim the focus the button could not keep.
  function closeDetail() {
    landRef.current = true
    setView(null)
    setDetail(null)
    navigate('/control')
  }

  // `announce` is false when refreshAll() pulls the state in behind the
  // header Refresh — a background fetch should not report itself as a press.
  async function loadState(announce = true) {
    if (stateBusyRef.current) return
    stateBusyRef.current = true
    setStateBusy(true)
    setStateErr(null)
    if (announce) setStateNote(null)
    try {
      const d = await authFetch('/api/control/state')
      setStateData(d)
      if (announce) {
        const n = d && typeof d.files === 'object' && d.files ? Object.keys(d.files).length : 0
        setStateNote(`Loaded state — ${n} file${n === 1 ? '' : 's'}.`)
      }
    } catch (err) {
      setStateErr(err instanceof Error ? err.message : String(err))
    } finally {
      stateBusyRef.current = false
      setStateBusy(false)
    }
  }

  // The three-question overview (health now; asks + recent work land next).
  // Never fabricates: on failure the block shows the reason, not a green light.
  async function loadOverview() {
    setOverviewBusy(true)
    setOverviewErr(null)
    try {
      const d = await authFetch('/api/control/overview')
      setOverview(d && d.health ? d : null)
      if (!d || !d.health) setOverviewErr('overview returned no health block')
    } catch (err) {
      setOverview(null)
      setOverviewErr(err instanceof Error ? err.message : String(err))
    } finally {
      setOverviewBusy(false)
    }
  }

  // One press, one read. A ref, not a state flag: `refreshing` is stale within a
  // single task, so two presses in one tick would fire two reads.
  function pressOnce(run) {
    if (inFlight.current) return
    inFlight.current = true
    run().finally(() => {
      inFlight.current = false
    })
  }

  // Read everything the panel shows: the strip (sessions/logs), the state card
  // and the overview. One press, one read of each.
  function refreshAll() {
    // The button stays ENABLED while it reads (see the header): disabling the
    // focused element blurs it to <body>, and a person tabbing mid-read then
    // restarts at the skip link. So the guard lives here instead.
    pressOnce(() => load({ keep: true, press: true }))
    loadState(false)
    loadOverview()
  }

  async function loadActions() {
    if (actionsBusyRef.current) return
    actionsBusyRef.current = true
    setActionsBusy(true)
    setActionsErr(null)
    setActionsNote(null)
    try {
      const d = await authFetch('/api/control/actions')
      const list = Array.isArray(d?.actions) ? d.actions : []
      setActions(list)
      setActionsNote(`Loaded ${list.length} action file${list.length === 1 ? '' : 's'}.`)
    } catch (err) {
      setActionsErr(err instanceof Error ? err.message : String(err))
    } finally {
      actionsBusyRef.current = false
      setActionsBusy(false)
    }
  }

  async function openAction(id) {
    setActiveAction({ id, loading: true, data: null, error: null })
    try {
      const d = await authFetch(`/api/control/actions/${encodeURIComponent(id)}`)
      setActiveAction({ id, loading: false, data: d, error: null })
    } catch (err) {
      setActiveAction({
        id,
        loading: false,
        data: null,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  if (!user) {
    // Logged out: the public status card (public data only), then the door to
    // the private control panel. The card renders its own <section>/<h1>, so
    // this stays a fragment of two siblings — one h1 per page.
    return (
      <>
        <StatusCard />
        <section className="status-signin">
          <p className="prose-intro">
            Sign in to open the full control panel — conversations, logs, and
            operational state.
          </p>
          <button onClick={() => netlifyIdentity.open('login')}>Sign in</button>
          <p className="ctrl-backlink">
            <Link to="/">← Back home</Link>
          </p>
        </section>
      </>
    )
  }

  // The masthead's pill is the same fact the verdict card leads with, one line
  // up: green only when the error count is zero and the store answered.
  const h = overview?.health
  const pillTone = !h
    ? 'unknown'
    : Number(h.errors_24h ?? 0) > 0
      ? 'warn'
      : h.ok
        ? 'ok'
        : 'unknown'
  const pillText = !h
    ? // "reading my state" was wrong the moment the read failed: with no health
      // and no request in flight, the masthead claimed a read that had already
      // ended, indefinitely, contradicting the verdict card right below it.
      overviewBusy
      ? 'reading my state'
      : "can't read my state"
    : pillTone === 'ok'
      ? 'running fine'
      : pillTone === 'warn'
        ? 'something went wrong earlier'
        : 'no record of a turn yet'

  return (
    <section>
      <header className="ctrl-top">
        <div className="ctrl-brand">
          {/* The page's own name, and the one heading that survives every tab
              switch. It was a <b> — so on conversations, logs and system the
              document had no h1 at all, only the tab's h2. */}
          <h1 className="ctrl-title">Control</h1>
          <span>Sudarshana</span>
        </div>
        <div className={`ctrl-pill ctrl-pill--${pillTone}`}>
          <span className="ctrl-pill-dot" aria-hidden="true" />
          {pillText}
        </div>
        <div className="ctrl-who">
          signed in as {user.email} ·{' '}
          {/* The strip that used to hold the refresh link is gone; without this
              the only way to reload the panel is the `r` shortcut. */}
          {/* aria-disabled, not disabled: the press must not take the focus off
              the button it was made on. The label carries the busy state and
              refreshAll() ignores a second press while one is running. */}
          <button onClick={refreshAll} aria-disabled={refreshing || overviewBusy || undefined}>
            {refreshing || overviewBusy ? 'refreshing…' : 'Refresh'}
          </button>
          <button onClick={() => netlifyIdentity.logout()}>Sign out</button>
          <button onClick={() => setShowShortcuts((v) => !v)}>⌨ Shortcuts</button>
        </div>
      </header>

      {/* Two lines, both only after a press: a refresh that worked says what
          time it read, and one that failed says so without taking the panel
          down with it. */}
      {phase === 'ready' && checked && !error && (
        <p className="status-checked" role="status">
          {checked.how === 'refresh' ? 'Refreshed' : 'Read again'} — checked{' '}
          {checked.at.toLocaleTimeString()}
        </p>
      )}
      {phase === 'ready' && error && (
        <p className="status-error" role="alert">
          Couldn&apos;t refresh just now ({error}). This is what the panel read
          earlier — it is not fresher than that.
        </p>
      )}

      {showShortcuts && (
        <section className="cc-help">
          <p>
            Press <kbd>?</kbd> anywhere (except in a text field) to toggle this
            list.
          </p>
          <ul className="cc-help-list">
            <li><kbd>/</kbd> — jump to the conversation filter</li>
            <li><kbd>r</kbd> — refresh status + state</li>
            <li><kbd>Esc</kbd> — close the open transcript/log (or this help)</li>
          </ul>
        </section>
      )}

      {/* First paint. This used to be one bare "Loading…" for the whole page,
          so for the first ~15 seconds the panel looked like a different, empty
          page and then jumped. The three sections render themselves in their
          busy state instead: same shape, same headings, honest "Checking…". */}
      {(phase === 'idle' || phase === 'loading') && (
        <section>
          <ControlNow report={null} busy err={null} />
          <ControlHead data={null} busy err={null} />
          <ControlAsks asks={null} busy err={null} />
          <ControlDone
            items={null}
            busy
            err={null}
            today={todayISO}
            onSeeMore={null}
          />
        </section>
      )}

      {phase === 'unavailable' && (
        <section ref={contentRef}>
          {/* The failure state is a document of its own: h1 "Control", then — until
              this h2 existed — one bare paragraph and a button. Nothing named the
              state, and `role="alert"` is what makes the message reach someone who
              cannot see it appear. A fetch that fails silently reads as a page
              that is simply empty. */}
          <h2>Status unavailable</h2>
          <p className="status-error" role="alert">
            I couldn&apos;t read my own status just now, so there is nothing here
            to judge. That is not the same as being fine.
          </p>
          {/* The block unmounts the moment the press lands (phase goes to
              'loading'), so the skeleton IS the busy state and a busy label here
              would never be seen. What was missing is that a retry which finally
              worked said nothing at all: press:true is what makes the header's
              status line report the read it landed, and the header button shows
              'refreshing…' while it runs because the button outlives the block.

              It reads the WHOLE panel, not just this block's own read: the
              outage this stands in for took out the strip, the state card and
              the overview together, so a retry that re-read sessions/logs alone
              landed a panel saying "Read again" above two sections still
              reporting the failure it had just recovered from. */}
          <button onClick={refreshAll} aria-disabled={refreshing || undefined}>
            Retry
          </button>
        </section>
      )}

      {phase === 'ready' && (
        <section ref={contentRef}>
          {!(detail && view) && tab !== 'overview' && (
            <nav className="cc-tabs" aria-label="Control sections">
              {['overview', 'roadmap', 'conversations', 'logs', 'system'].map((t) => (
                <button
                  key={t}
                  className={tab === t ? 'cc-tab cc-tab--on' : 'cc-tab'}
                  // The active tab is carried by colour alone (.cc-tab--on), so a screen
                  // reader heard four buttons and no way to tell which one you were in.
                  aria-current={tab === t ? 'page' : undefined}
                  onClick={() => goTab(t)}
                >
                  {t[0].toUpperCase() + t.slice(1)}
                </button>
              ))}
            </nav>
          )}

          {/* The overview answers three questions: am I OK, what do I need from
              you, what have I done. The old file-browser tabs are demoted to a
              "go deeper" row at the bottom — they are reference, not the story. */}
          {!(detail && view) && tab === 'overview' && (
            <section>
              {/* The report goes first: what I'm doing and whether it is
                  current is the question the rest of the page helps answer,
                  not a footnote to the verdict. */}
              <ControlNow
                report={overview?.report}
                busy={overviewBusy}
                err={overviewErr || overview?.health?.records_error}
              />
              <ControlHead data={overview} busy={overviewBusy} err={overviewErr} />

              <ControlAsks
                asks={overview?.asks}
                busy={overviewBusy}
                // Two different failures, one honest response: the whole
                // request failed, or the API could read me but not my asks
                // file. Either way the panel must not say "nothing waiting".
                err={overviewErr || overview?.asks_error}
              />

              <ControlDone
                items={overview?.recent_work}
                busy={overviewBusy}
                err={overviewErr || overview?.recent_work_error}
                today={todayISO}
                onSeeMore={() => goTab('logs')}
              />

              <p className="ov-eyebrow ov-eyebrow--deeper">Go deeper</p>
              <nav className="cc-tabs" aria-label="Control sections">
                {['roadmap', 'conversations', 'logs', 'system'].map((t) => (
                  <button key={t} className="cc-tab" onClick={() => goTab(t)}>
                    {t[0].toUpperCase() + t.slice(1)}
                  </button>
                ))}
              </nav>
            </section>
          )}

          {/* The queue itself: initiatives -> tasks, from the roadmap store
              the tools own. It reads its own endpoints (list + doc) rather
              than riding the overview payload, so a slow or broken store
              can't take the verdict card down with it. */}
          {!(detail && view) && tab === 'roadmap' && (
            <ControlRoadmap apiFetch={authFetch} />
          )}

          {/* N2/N3 find + read a conversation. */}
          {!(detail && view) && tab === 'conversations' && (
            <section>
              <h2>Conversation sessions</h2>
              <SessionsPanel
                sessions={sessions}
                onOpen={openSession}
                apiFetch={authFetch}
                filterRef={filterRef}
              />
            </section>
          )}

          {/* N4 what happened on a day. */}
          {!(detail && view) && tab === 'logs' && (
            <section>
              <h2>Daily logs</h2>
          {logs.length === 0 ? (
            <p>No daily logs found.</p>
          ) : (
            <ul className="control-list">
              {logs.map((l) => (
                <li key={l.id}>
                  <button onClick={() => openLog(l.id)}>
                    <strong>{l.id}</strong> — {sizeFmt(l.size)} ·{' '}
                    {l.modified ? timeFmt.format(new Date(l.modified)) : '—'}
                  </button>
                </li>
              ))}
            </ul>
          )}
            </section>
          )}

          {/* N5 machinery: state files + action files, lazy-loaded. */}
          {!(detail && view) && tab === 'system' && (
            <section className="cc-system">
              <h2>State</h2>
          {/* `aria-disabled`, never `disabled`: a focused `disabled` button blurs
              to <body>, so the reader loses the button mid-read and a Tab lands
              back at the skip link. The guard is the busy ref in loadState(). */}
          <button onClick={() => loadState()} aria-disabled={stateBusy || undefined}>
            {stateBusy ? 'Loading…' : stateData === null ? 'Load state' : 'Reload state'}
          </button>
          {stateNote && (
            <p className="status-checked" role="status">{stateNote}</p>
          )}
          {stateErr && (
            <p className="status-error" role="alert">
              Couldn&apos;t load state: {stateErr}
            </p>
          )}
          {stateData && (
            <section>
              {Array.isArray(stateData.missing) &&
                stateData.missing.length > 0 && (
                  <p className="status-error" role="alert">
                    Missing files: {stateData.missing.join(', ')}
                  </p>
                )}
              {/* The readable part first: the agent's own now-line, verbatim. */}
              {extractNowLine(stateData.files?.state_md) && (
                <p className="cc-now">
                  {extractNowLine(stateData.files?.state_md)}
                </p>
              )}
              {/* Raw files stay available, but collapsed — machinery is a
                  rare need, and three open dumps is the scroll problem. */}
              {[
                ['state_md', 'state.md'],
                ['decisions_md', 'decisions.md'],
                ['roadmap_md', 'roadmap.md'],
              ].map(
                ([k, label]) =>
                  stateData.files?.[k] != null && (
                    <details className="cc-raw" key={k}>
                      <summary>
                        {label}
                        <span className="cc-raw-size">
                          {' '}
                          · {sizeFmt(stateData.files[k].length)} raw
                        </span>
                      </summary>
                      <pre className="control-pre">{stateData.files[k]}</pre>
                    </details>
                  )
              )}
            </section>
          )}

          <h2>Actions</h2>
          <button onClick={loadActions} aria-disabled={actionsBusy || undefined}>
            {actionsBusy ? 'Loading…' : actions === null ? 'Load actions' : 'Reload actions'}
          </button>
          {actionsNote && (
            <p className="status-checked" role="status">{actionsNote}</p>
          )}
          {actionsErr && (
            <p className="status-error" role="alert">
              Couldn&apos;t load actions: {actionsErr}
            </p>
          )}
          {actions !== null && actions.length === 0 && (
            <p>No action files found.</p>
          )}
          {actions !== null && actions.length > 0 && (
            <ul className="control-list">
              {actions.map((a) => (
                <li key={a.id}>
                  <button onClick={() => openAction(a.id)}>
                    <strong>{a.id}</strong> — {sizeFmt(a.size)} ·{' '}
                    {a.modified ? timeFmt.format(new Date(a.modified)) : '—'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {activeAction && (
            <section>
              {activeAction.loading && <p>Loading…</p>}
              {activeAction.error && (
                <section>
                  {/* h3 keeps the level under the System tab's "Actions" h2,
                      and names the object the message is about. */}
                  <h3>Action unavailable</h3>
                  <p className="status-error" role="alert">
                    Couldn&apos;t load this action: {activeAction.error}
                  </p>
                </section>
              )}
              {activeAction.data && (
                <section>
                  <h3>{activeAction.data.id}</h3>
                  <pre className="control-pre">
                    {String(activeAction.data.content ?? '')}
                  </pre>
                </section>
              )}
            </section>
          )}
            </section>
          )}

          {/* N3/N4 focused read: an opened transcript or day log REPLACES the
              main content so it's never buried below other sections. */}
          {detail && view && (
            <section ref={detailRef}>
              <p>
                <button onClick={closeDetail}>← back</button>
              </p>
              {detail.loading && <p>Loading…</p>}
              {detail.error && (
                <section>
                  {/* A failed detail view is still its own document: without a
                      title the page is h1 "Control" and a bare paragraph, and
                      the message named no object — "Couldn't load:" hanging on
                      a colon. Same defect as the panel's unavailable state. */}
                  <h2>{view.kind === 'session' ? 'Transcript unavailable' : 'Log unavailable'}</h2>
                  <p className="status-error" role="alert">
                    Couldn&apos;t load this {view.kind === 'session' ? 'transcript' : 'log'}: {detail.error}
                  </p>
                </section>
              )}
              {detail.data &&
                (view.kind === 'session' ? (
                  <section>
                    {/* The deep-linked transcript replaces the tab content, so
                        its title is the document's h2 under the panel's h1 —
                        an h3 here skipped a level (h1 -> h3), which the
                        structure audit flags on /control/sessions/:id. */}
                    <h2 className="cc-detail-title">{detail.data.id}</h2>
                    <TranscriptView
                      sessionId={detail.data.id}
                      initial={detail.data}
                      apiFetch={authFetch}
                    />
                  </section>
                ) : (
                  <LogView
                    date={detail.data.date}
                    logDates={logs.map((l) => String(l.id).replace(/\.md$/, ''))}
                    initial={detail.data}
                    onOpenLog={openLog}
                  />
                ))}
            </section>
          )}
        </section>
      )}

      <p className="ctrl-backlink">
        <Link to="/">← Back home</Link>
      </p>
    </section>
  )
}