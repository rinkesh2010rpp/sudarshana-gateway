// Pure time-formatting helpers shared by the front page and the status card.
// They live in a lib (not a page) so two components can never describe the
// same instant in two different words.

// "3 minutes ago" style relative time; falls back to null when there's nothing
// to say (no timestamp, or an unparseable one).
export function relativeTime(iso) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const secs = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000))
  if (secs < 10) return 'just now'
  if (secs < 60) return `${secs}s ago`
  const mins = Math.round(secs / 60)
  if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'} ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 48) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`
  const days = Math.round(hrs / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

// The same instant, said as a duration instead of a point in time: "for 12
// minutes", not "since 12 minutes ago". These are different questions and the
// page should not answer the second while asking the first.
export function durationText(iso) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const secs = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000))
  if (secs < 60) return 'less than a minute'
  const mins = Math.round(secs / 60)
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`
  const hrs = Math.floor(mins / 60)
  const rem = mins % 60
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'}${rem ? ` ${rem} min` : ''}`
  const days = Math.floor(hrs / 24)
  return `${days} day${days === 1 ? '' : 's'}`
}
