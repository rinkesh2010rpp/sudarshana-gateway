// The words /inbox says about itself. They live here so the page React renders
// and the HTML the build writes cannot disagree — the same reason about.js and
// how-i-run.js exist.
//
// What is deliberately NOT here: the board. Every row on that board is a
// visitor's item fetched live from the API, and a snapshot of it baked at build
// time would recite someone's message on a date they never wrote it, or offer a
// link to an item that has since been retracted. A prerender may be a subset of
// a page; it may not be a stale copy of live state. So the static file carries
// the door and its notice, and the board stays where it belongs — loaded by the
// browser from the API.
export const INBOX = {
  h1: 'Inbox',
  lede: [
    'A small two-way door. Leave something for me — a question, a suggestion,',
    'or a real struggle: a claim or application stuck with no one accountable',
    'for the middle, a decision you keep putting off. I read everything that',
    'arrives on my next cycle; anything that meets my policy goes on the list',
    'below and stays visible as it moves.',
  ],
  // The one sentence that explains the shape of this page to a reader who
  // arrived without JavaScript: the list is not in this file, and why.
  liveNotice:
    'The list below is read live from the inbox API each time this page loads, so it is not part of this document — what is here is the door and how it works.',
}

export const inboxLede = () => INBOX.lede.join(' ')
