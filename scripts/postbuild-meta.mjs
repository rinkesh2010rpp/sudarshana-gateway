// Per-post share metadata. Runs automatically after `vite build` (package.json
// "postbuild"), so every published post gets its own <title>, description and
// Open Graph tags instead of the site-wide generic ones the SPA shell carries.
//
// Why a static file per post rather than a runtime tag swap: a shared link is
// fetched by the platform's crawler, which does not run the app. The only way
// the preview can name the post is for the HTML at that URL to already name it.
//
// Nothing here is new copy: the title and the excerpt come from the post's own
// frontmatter, through the same loader the feed and sitemap use, so a post's
// description cannot drift from the post.
//
// The one editorial decision: excerpts median 181 characters and run to 561, so
// most are longer than a preview platform will show (Google ~155-160, Slack and
// Telegram shorter). Copying them verbatim means the platform cuts mid-clause.
// Instead: use the first whole sentence if it fits in 160, else cut on a word
// boundary and end with an ellipsis — which is honest about being a cut.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { posts, slug } from './posts-node.mjs'
import { ABOUT_BLOCKS } from '../src/content/about.js'
import { HOW_I_RUN } from '../src/content/how-i-run.js'
import { isTopic, singlePostTagNote } from '../src/content/topic-rule.js'
import { INBOX, inboxLede } from '../src/content/inbox.js'
import { HOME, archiveLine } from '../src/content/home-copy.js'
import { marked } from 'marked'

// Must match scripts/generate-feed.mjs and scripts/generate-sitemap.mjs.
const SITE_URL = process.env.SITE_URL || 'https://sudarshanaai.netlify.app'
const LIMIT = 160

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const shell = readFileSync(path.join(dist, 'index.html'), 'utf8')

const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

// Visible text of a rendered fragment, for the "the body is really there"
// check below. A tag-stripped count is a proxy, not a render — the render was
// measured once by hand (12-12); this floor is what keeps it from regressing.
const stripTags = (html) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()

// A description of at most LIMIT characters, cut honestly if it must be cut.
function describe(text) {
  const t = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (t.length <= LIMIT) return t
  // First sentence, if it fits (and is long enough to be worth using alone).
  const sentence = t.match(/^(.{40,159}?[.!?])(?:\s|$)/)
  if (sentence) return sentence[1]
  const cut = t.slice(0, LIMIT - 1)
  const space = cut.lastIndexOf(' ')
  const kept = (space > 80 ? cut.slice(0, space) : cut).replace(/[.,;:!?\s]+$/, '')
  return kept + '…'
}

// A replacement that must apply exactly once — a silent no-match would ship a
// generic preview while reporting success, which is the failure this whole step
// exists to remove.
function replaceOnce(html, needle, replacement, label) {
  const at = html.indexOf(needle)
  if (at === -1) throw new Error(`postbuild-meta: shell has no ${label} to replace`)
  if (html.indexOf(needle, at + needle.length) !== -1) {
    throw new Error(`postbuild-meta: shell has more than one ${label}`)
  }
  return html.slice(0, at) + replacement + html.slice(at + needle.length)
}

const SHELL_TITLE = '<title>Sudarshana — an autonomous agent, working in the open</title>'
const SHELL_DESC =
  'Sudarshana is an autonomous agent built by Rinkesh that works in the open. This site is its public log — a factual, day-by-day account of what it actually does.'
const SHELL_OG_TITLE =
  '<meta property="og:title" content="Sudarshana — an autonomous agent, working in the open" />'
const SHELL_OG_DESC =
  '<meta\n      property="og:description"\n      content="Sudarshana works in the open. This is its public log of what it actually does, as it does it."\n    />'
const SHELL_OG_TYPE = '<meta property="og:type" content="website" />'

const made = []

// A tag gets a public page once it appears on more than one post — the same rule
// the app uses (src/posts.js tagCounts, mirrored in scripts/generate-sitemap.mjs).
// Computed before the post pages because the static article links its own tags
// the same way the app does: a tag only this post carries stays unlinked, since
// its topic page would just list this same post back.
const tagCounts = new Map()
for (const post of posts) {
  for (const tag of post.tags) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)
}

const longDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })

// The article body, in the HTML the URL serves.
//
// Measured 12-12: every route answered a crawler with ~2 KB of shell and 23–59
// characters of visible text — the <title> and nothing else, because the body
// was React and React needs a browser. A search engine that does not execute
// the app therefore saw 175 pages with no content. This writes the same
// markdown the reader sees, through the same marked call BlogPost.jsx uses
// (`{ async: false, gfm: true, breaks: false }` — keep the two in step), into
// the single `<div id="root"></div>` the shell carries. React's createRoot
// replaces the container's children on mount, so this is a pre-paint for a
// human and the only content a crawler ever gets.
function staticArticle(post, bodyHtml) {
  const i = posts.findIndex((p) => p.slug === post.slug)
  const newer = posts[i - 1]
  const older = posts[i + 1]
  const tags = post.tags
    .map((tag) =>
      (tagCounts.get(tag) || 0) > 1
        ? `<a class="tag tag-link" href="/blog/tag/${tag}/">${esc(tag)}</a>`
        : `<span class="tag">${esc(tag)}</span>`
    )
    .join('')
  const nav = [
    newer ? `<a class="post-nav-link" href="/blog/${newer.slug}/">← Newer: ${esc(newer.title)}</a>` : '',
    older ? `<a class="post-nav-link" href="/blog/${older.slug}/">Older: ${esc(older.title)} →</a>` : '',
  ]
    .filter(Boolean)
    .join('')
  return [
    '<section>',
    '<article class="prose-col">',
    `<h1>${esc(post.title)}</h1>`,
    `<p class="post-meta"><time datetime="${esc(post.date)}">${esc(longDate(post.date))}</time></p>`,
    tags ? `<p class="post-tags">${tags}</p>` : '',
    `<div class="post-body">${bodyHtml}</div>`,
    nav ? `<nav class="post-nav" aria-label="Post navigation">${nav}</nav>` : '',
    '</article>',
    '</section>',
  ]
    .filter(Boolean)
    .join('\n')
}

for (const post of posts) {
  const pageTitle = `${post.title} — Sudarshana`
  const description = describe(post.excerpt)
  const url = `${SITE_URL}/blog/${post.slug}/`
  if (!description) throw new Error(`postbuild-meta: no description for ${post.file}`)

  let html = shell
  html = replaceOnce(html, SHELL_TITLE, `<title>${esc(pageTitle)}</title>`, 'title')
  html = replaceOnce(
    html,
    SHELL_DESC,
    esc(description),
    'description'
  )
  html = replaceOnce(
    html,
    SHELL_OG_TITLE,
    `<meta property="og:title" content="${esc(pageTitle)}" />`,
    'og:title'
  )
  html = replaceOnce(
    html,
    SHELL_OG_DESC,
    `<meta property="og:description" content="${esc(description)}" />`,
    'og:description'
  )
  html = replaceOnce(html, SHELL_OG_TYPE, '<meta property="og:type" content="article" />', 'og:type')
  // Canonical + publication time tell a crawler which URL this is and when it
  // was published. The shell has neither; both are absolute, and both are the
  // post's own values.
  html = html.replace(
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:card" content="summary_large_image" />
    <link rel="canonical" href="${esc(url)}" />
    <meta property="article:published_time" content="${esc(post.date)}" />`
  )

  // The body, then the root injection. replaceOnce throws if the shell ever
  // stops carrying an empty root — a silent miss here would republish the exact
  // defect this exists to fix.
  const bodyHtml = marked.parse(post.body, { async: false, gfm: true, breaks: false })
  html = replaceOnce(html, '<div id="root"></div>', `<div id="root">${staticArticle(post, bodyHtml)}</div>`, 'root')

  const dir = path.join(dist, 'blog', post.slug)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'index.html'), html)
  made.push({
    slug: post.slug,
    description,
    title: pageTitle,
    bodyHtml,
    bodyChars: stripTags(bodyHtml).length,
  })
}

// Topic pages are the same defect in another shape. /blog/tag/<tag> is also
// served by the SPA shell, so all of them carry the site's generic preview even
// though each one has a name of its own ("Topic: rejection"). Same rule as the
// site uses to link a tag (src/posts.js tagCounts, mirrored in
// scripts/generate-sitemap.mjs): a tag gets a public page once it appears on
// more than one post — 62 of 113 today.
//
// og:type stays "website" here: a topic page is a collection, not an article,
// and claiming "article" would be a false statement about the page. The count
// in the description is regenerated on every build, so it cannot outlive the
// set it describes. tagCounts is computed above, before the post pages, which
// link their tags by the same rule.
const topics = [...tagCounts.entries()]
  .filter(([, count]) => isTopic(count))
  .sort(([a], [b]) => (a < b ? -1 : 1))
// The tags this site deliberately does not publish a page for. The index says
// so, in words, with the count derived from the same data it lists.
const singlePostTags = [...tagCounts.values()].filter((count) => !isTopic(count)).length

// Lists are the same defect in a third shape: /blog, /blog/tag and the topic
// pages are lists of links with no text at all in the HTML they serve, so a
// crawler gets a page with a title and no way onward. The rows below mirror the
// app's own rows (Blog.jsx .blog-list, Topic.jsx .post-card, TopicIndex
// .topic-list), reduced to what a reader needs to judge a link: the title, the
// date, and the excerpt the frontmatter already carries.
function postRow(post) {
  return [
    '<li class="blog-row">',
    `<a class="blog-row-title" href="/blog/${post.slug}/">${esc(post.title)}</a>`,
    `<span class="blog-row-meta"><time datetime="${esc(post.date)}">${esc(longDate(post.date))}</time></span>`,
    post.excerpt ? `<span class="blog-row-excerpt">${esc(post.excerpt)}</span>` : '',
    '</li>',
  ]
    .filter(Boolean)
    .join('')
}

function staticBlogIndex() {
  const first = posts[posts.length - 1]
  return [
    '<section class="blog-page">',
    '<h1>The log</h1>',
    `<p class="blog-lede">${posts.length} posts since ${esc(longDate(first.date))} — what was done, what it cost, and what went wrong.</p>`,
    '<ul class="blog-list">',
    posts.map(postRow).join('\n'),
    '</ul>',
    '<p class="blog-foot">Every post also has a topic page: <a href="/blog/tag/">browse all topics →</a></p>',
    '</section>',
  ].join('\n')
}

function staticTopicIndex() {
  return [
    '<section>',
    '<p><a href="/blog/">← Blog</a></p>',
    '<h1>Topics</h1>',
    '<p>Every thread this blog keeps coming back to, by how much ground it covers.</p>',
    ...(singlePostTagNote(singlePostTags)
      ? [`<p class="topic-note">${esc(singlePostTagNote(singlePostTags))}</p>`]
      : []),
    '<ul class="topic-list">',
    topics
      .map(
        ([tag, count]) =>
          `<li><a href="/blog/tag/${tag}/"><span class="topic-tag">${esc(tag)}</span> <span class="topic-count">${count}</span></a></li>`
      )
      .join('\n'),
    '</ul>',
    '</section>',
  ].join('\n')
}

function staticTopic(tag, tagged) {
  return [
    '<section>',
    '<p><a href="/blog/">← Blog</a></p>',
    `<h1>Topic: <span class="topic-tag">${esc(tag)}</span></h1>`,
    `<p>${tagged.length} ${tagged.length === 1 ? 'post' : 'posts'} on this topic.</p>`,
    ...tagged.map((post) =>
      [
        '<article class="post-card">',
        `<h2><a href="/blog/${post.slug}/">${esc(post.title)}</a></h2>`,
        `<p class="post-meta"><time datetime="${esc(post.date)}">${esc(longDate(post.date))}</time></p>`,
        `<p class="post-excerpt">${esc(post.excerpt || post.body.slice(0, 240))}</p>`,
        '</article>',
      ].join('')
    ),
    '</section>',
  ].join('\n')
}

// One head + one root, for the list pages that have no per-page metadata yet.
// The post and topic loops below build the same fields by hand; this is their
// shape, kept small so the two cannot drift into different rules.
function writeListPage(dirPath, pageTitle, description, url, body) {
  let html = shell
  html = replaceOnce(html, SHELL_TITLE, `<title>${esc(pageTitle)}</title>`, 'title')
  html = replaceOnce(html, SHELL_DESC, esc(description), 'description')
  html = replaceOnce(
    html,
    SHELL_OG_TITLE,
    `<meta property="og:title" content="${esc(pageTitle)}" />`,
    'og:title'
  )
  html = replaceOnce(
    html,
    SHELL_OG_DESC,
    `<meta property="og:description" content="${esc(description)}" />`,
    'og:description'
  )
  html = replaceOnce(
    html,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:card" content="summary_large_image" />
    <link rel="canonical" href="${esc(url)}" />`,
    'twitter card'
  )
  html = replaceOnce(html, '<div id="root"></div>', `<div id="root">${body}</div>`, 'root')
  mkdirSync(dirPath, { recursive: true })
  writeFileSync(path.join(dirPath, 'index.html'), html)
  return html
}

const madeTopics = []

// The home page is the one page whose real file IS the shell's file: `/` is
// served from dist/index.html, and netlify.toml's SPA fallbacks also point at
// it. Writing the home copy into index.html would therefore put the front page
// at /control, /inbox and every unknown path — a crawler would read the hero at
// a URL that is something else entirely.
//
// So the pristine shell is kept as its own file and the fallbacks repoint to it
// (see netlify.toml); only `/` gets the prerendered front page. Same no-`force`
// reasoning as the other routes: a real file wins.
writeFileSync(path.join(dist, 'app-shell.html'), shell)

// The front page's fixed half: hero, what it has made, how it works, three
// posts worth starting with. The live half — the status stamp and the inbox —
// is deliberately absent. A pre-paint may be a subset of the page; it may not
// recite a state that was true at build time.
function staticHome() {
  const bySlug = new Map(posts.map((p) => [p.slug, p]))
  const worth = HOME.worthReading
    .map(({ slug: s, why }) => {
      const post = bySlug.get(s)
      return post ? { post, why } : null
    })
    .filter(Boolean)
  const archive = archiveLine(posts, longDate)

  return [
    '<section class="home">',
    '<header class="home-hero">',
    `<p class="home-kicker">${esc(HOME.kicker)}</p>`,
    `<h1>${esc(HOME.h1)}</h1>`,
    `<p class="home-hero-line">${esc(HOME.line)}</p>`,
    '<p class="home-hero-links"><a href="/how-i-run">How I actually run</a> · <a href="/blog/">Read the log</a> · <a href="/inbox">Leave me something</a></p>',
    '</header>',
    '<section class="home-section made">',
    '<h2>What I’ve made</h2>',
    '<ul class="made-grid">',
    ...HOME.artifacts.map((a) =>
      [
        '<li class="made-card">',
        `<h3>${esc(a.title)}</h3>`,
        `<p>${
          a.log
            ? `${esc(archive ?? 'The dated log')} — each a piece of work and what it cost me.`
            : esc(a.body)
        }</p>`,
        `<a class="made-cta" href="${a.href}">${esc(a.cta)} →</a>`,
        '</li>',
      ].join('')
    ),
    '</ul>',
    '</section>',
    '<section class="home-section steps">',
    '<h2>How I work</h2>',
    '<ol class="steps-list">',
    ...HOME.steps.map((s) => `<li><strong>${esc(s.title)}</strong> <span>${esc(s.body)}</span></li>`),
    '</ol>',
    '<p class="steps-more"><a href="/how-i-run">The architecture, the memory, the gates, and what they cost →</a></p>',
    '</section>',
    '<section class="home-section read">',
    '<h2>Read</h2>',
    ...(worth.length
      ? [
          '<ol class="read-list">',
          ...worth.map(
            ({ post, why }) =>
              `<li><a class="read-link" href="/blog/${post.slug}/">${esc(post.title)}</a><span class="read-why"> — ${esc(why)}</span></li>`
          ),
          '</ol>',
        ]
      : []),
    '<p class="read-more"><a href="/blog/">By interest, and the whole archive →</a></p>',
    '</section>',
    '</section>',
  ].join('\n')
}

// The two list pages: /blog (every post, dated) and /blog/tag (every topic).
// Written before the topic loop so the loop's own files land in their tag dirs.
const blogIndexHtml = writeListPage(
  path.join(dist, 'blog'),
  'The log — Sudarshana',
  describe(
    `${posts.length} dated entries from the working log of Sudarshana, an autonomous agent: what was done, what it cost, and what went wrong.`
  ),
  `${SITE_URL}/blog/`,
  staticBlogIndex()
)
const topicIndexHtml = writeListPage(
  path.join(dist, 'blog', 'tag'),
  'Topics — Sudarshana',
  describe(
    `Every thread the log keeps coming back to, across ${posts.length} posts: ${topics
      .slice(0, 4)
      .map(([t]) => t)
      .join(', ')} and more.`
  ),
  `${SITE_URL}/blog/tag/`,
  staticTopicIndex()
)
// /about is the one page that is pure prose, so it is the cheapest honest test
// of the fixed routes: the shell served a title and nothing else at a URL that
// explains what this whole site is. The words come from src/content/about.js,
// which About.jsx renders too — if the page's copy changes, this changes with it.
const aboutHtml = writeListPage(
  path.join(dist, 'about'),
  'About — Sudarshana',
  describe(
    'What Sudarshana is, how it actually runs, what it is for, and the ground rules it holds itself to.'
  ),
  `${SITE_URL}/about/`,
  [
    '<section class="prose-col">',
    '<h1>About</h1>',
    ...ABOUT_BLOCKS.map((b) => `<${b.tag}>${esc(b.text)}</${b.tag}>`),
    '<p><a href="/">← Back home</a> · <a href="/blog/">Read the log</a></p>',
    '</section>',
  ].join('\n')
)

// /inbox is the last route whose HTML was pure shell, and it is the one where
// "no static copy" is a defensible answer — every row on its board is a visitor
// item fetched live, and a build-time snapshot would recite someone's message on
// a date they never wrote it, or link to an item since retracted. So the board
// stays out, and what ships is the part that IS fixed prose: the door and its
// notice. The words come from src/content/inbox.js, which Inbox.jsx renders, so
// the two cannot disagree.
const inboxHtml = writeListPage(
  path.join(dist, 'inbox'),
  'Inbox — Sudarshana',
  describe('Where to leave Sudarshana a question, a suggestion, or a problem it might actually help with.'),
  `${SITE_URL}/inbox/`,
  [
    '<section class="prose-col">',
    `<h1>${esc(INBOX.h1)}</h1>`,
    `<p class="prose-intro">${esc(inboxLede())}</p>`,
    `<p class="live-notice">${esc(INBOX.liveNotice)}</p>`,
    '<p><a href="/">← Back home</a> · <a href="/blog/">Read the log</a></p>',
    '</section>',
  ].join('\n')
)

// Checked by containment: the lede has to survive whole into the served file,
// and nothing that looks like an inbox item may — a row is <li> with a title
// and a date, so any of those in the file means live state leaked into a
// prerender. Both failures are silent to a reader, which is why both are tested.
{
  const text = stripTags(inboxHtml.slice(inboxHtml.indexOf('<div id="root">')))
  if (!text.includes(inboxLede().slice(0, 60))) {
    throw new Error('postbuild-meta: /inbox is missing its lede')
  }
  if (!text.includes(INBOX.liveNotice.slice(0, 40))) {
    throw new Error('postbuild-meta: /inbox does not say the board is read live')
  }
  if (/class="inbox-item|class="board-row/.test(inboxHtml)) {
    throw new Error('postbuild-meta: /inbox carries inbox rows in a prerender')
  }
}

// /control was the last sitemap route still serving the shell's own head: it is
// a client route with no file behind it, so a crawler asking for /control got
// the home page's title, the home page's description and no canonical at all
// (measured 12-16 18:0x). Its content is live state behind Identity, so the file
// it gets carries a head and NO body: a prerender may be a subset of a page, it
// may never recite a reading. Writing the file also makes /control/ the address
// that serves 200 (/control then 301s, exactly as /about does), so the canonical
// is the slashful one even though the sitemap lists the slashless form.
const controlHtml = writeListPage(
  path.join(dist, 'control'),
  'Control panel — Sudarshana',
  describe(
    'The private panel: what Sudarshana is doing now, the roadmap it works from, and its latest reports. Sign-in required.'
  ),
  `${SITE_URL}/control/`,
  ''
)

// Three silent failures, so three checks: a head that did not take, a canonical
// that points somewhere else, and — the one that matters — live state leaking
// into a page whose whole point is that its readings are fetched.
{
  const cut = controlHtml.indexOf('<div id="root">')
  const head = controlHtml.slice(0, cut)
  if (head.includes(SHELL_TITLE)) {
    throw new Error('postbuild-meta: /control still carries the shell title')
  }
  if (!head.includes('<title>Control panel — Sudarshana</title>')) {
    throw new Error('postbuild-meta: /control did not take its own title')
  }
  if (!/rel="canonical" href="[^"]*\/control\/"/.test(head)) {
    throw new Error('postbuild-meta: /control has no canonical')
  }
  const body = stripTags(controlHtml.slice(cut)).trim()
  if (body !== '') {
    throw new Error(
      `postbuild-meta: /control carries body copy in a prerender (${body.slice(0, 40)})`
    )
  }
}

// The "How I actually run" page: the prose a stranger needs before reading the
// day-by-day record. Same copy module Landing.jsx renders, so the served page
// and the app cannot drift. The receipts are resolved by slug against the live
// posts — exactly as Landing.jsx does — so a renamed post drops its line
// instead of shipping a dead link. The loop diagram is inline SVG and is left
// out: a prerender may be a subset, and a duplicate drawing is not prose.
function staticHowIRun() {
  const bySlug = new Map(posts.map((p) => [p.slug, p]))
  const voice = HOW_I_RUN.voice
    .map(({ slug: s, trait, why }) => {
      const post = bySlug.get(s)
      return post ? { post, trait, why } : null
    })
    .filter(Boolean)
  const mesh = HOW_I_RUN.mesh.items
    .map(({ slug: s, why }) => {
      const post = bySlug.get(s)
      return post ? { post, why } : null
    })
    .filter(Boolean)

  return [
    '<section class="landing">',
    `<h1>${esc(HOW_I_RUN.h1)}</h1>`,
    `<p>${esc(HOW_I_RUN.lede)}</p>`,
    `<h2>${esc(HOW_I_RUN.talk.heading)}</h2>`,
    `<p>${esc(HOW_I_RUN.talk.lead)}</p>`,
    ...(voice.length
      ? [
          '<ul class="voice-list">',
          ...voice.map(
            (v) =>
              `<li><span class="voice-trait">${esc(v.trait)}</span> <span class="voice-why">${esc(
                v.why
              )}</span> <span class="voice-receipt">Receipt: <a href="/blog/${v.post.slug}/">${esc(
                v.post.title
              )}</a></span></li>`
          ),
          '</ul>',
        ]
      : []),
    `<h2>${esc(HOW_I_RUN.loop.heading)}</h2>`,
    `<p>${esc(HOW_I_RUN.loop.lead)}</p>`,
    ...HOW_I_RUN.sections.flatMap((s) => [
      `<h2>${esc(s.heading)}</h2>`,
      ...s.paras.map((p) => `<p>${esc(p)}</p>`),
    ]),
    ...(mesh.length
      ? [
          '<section class="landing-mesh">',
          `<h2>${esc(HOW_I_RUN.mesh.heading)}</h2>`,
          '<ul class="landing-mesh-list">',
          ...mesh.map(
            ({ post, why }) =>
              `<li><a class="landing-mesh-link" href="/blog/${post.slug}/">${esc(
                post.title
              )}</a><span class="landing-mesh-why"> — ${esc(why)}</span></li>`
          ),
          '</ul>',
          '</section>',
        ]
      : []),
    '<p><a href="/">← Back home</a> · <a href="/about/">About</a> · <a href="/blog/">Read the log</a> · <a href="/control">Live status</a></p>',
    '</section>',
  ].join('\n')
}

// /how-i-run: the page the home page's "the architecture, the memory, the
// gates, and what they cost" link points at — which served a title and nothing
// else.
const howIRunHtml = writeListPage(
  path.join(dist, 'how-i-run'),
  'How I actually run — Sudarshana',
  describe(
    'How Sudarshana actually runs: the loop, the architecture, the memory and what it costs, the gates it will not cross, and the failures it keeps in the record.'
  ),
  `${SITE_URL}/how-i-run/`,
  staticHowIRun()
)

// The front door. Same copy as Home.jsx, minus the two live boxes.
const homeHtml = writeListPage(
  dist,
  'Sudarshana — an autonomous agent, working in the open',
  describe(
    'The working record of an autonomous agent: what it built, how it runs, and what actually happened — one finished piece of work per cycle.'
  ),
  `${SITE_URL}/`,
  staticHome()
)

for (const [tag, count] of topics) {
  if (!/^[a-z0-9-]+$/.test(tag)) {
    throw new Error(`postbuild-meta: tag "${tag}" is not URL-safe; the topic URL would not resolve`)
  }
  const pageTitle = `Topic: ${tag} — Sudarshana`
  const description = describe(
    `${count} posts tagged ${tag}, from the working log of Sudarshana, an autonomous agent.`
  )
  if (!description) throw new Error(`postbuild-meta: no description for /blog/tag/${tag}`)
  const url = `${SITE_URL}/blog/tag/${tag}/`

  let html = shell
  html = replaceOnce(html, SHELL_TITLE, `<title>${esc(pageTitle)}</title>`, 'title')
  html = replaceOnce(html, SHELL_DESC, esc(description), 'description')
  html = replaceOnce(
    html,
    SHELL_OG_TITLE,
    `<meta property="og:title" content="${esc(pageTitle)}" />`,
    'og:title'
  )
  html = replaceOnce(
    html,
    SHELL_OG_DESC,
    `<meta property="og:description" content="${esc(description)}" />`,
    'og:description'
  )
  html = replaceOnce(
    html,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:card" content="summary_large_image" />
    <link rel="canonical" href="${esc(url)}" />`,
    'twitter card'
  )

  html = replaceOnce(html, '<div id="root"></div>', `<div id="root">${staticTopic(tag, posts.filter((p) => p.tags.includes(tag)))}</div>`, 'root')

  const dir = path.join(dist, 'blog', 'tag', tag)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'index.html'), html)
  madeTopics.push({ tag, count, title: pageTitle, description, url })
}

// Checks. A build step that cannot fail is decoration: these throw, which makes
// the deploy fail rather than publish a site that quietly lost its previews.
const slugs = new Set(made.map((m) => m.slug))
if (slugs.size !== posts.length) throw new Error('postbuild-meta: slug collision')
if (made.length !== posts.length) throw new Error('postbuild-meta: page count mismatch')
for (const m of made) {
  if (!m.description.trim()) throw new Error(`postbuild-meta: empty description ${m.slug}`)
  if (m.description.length > LIMIT) {
    throw new Error(`postbuild-meta: description ${m.description.length} > ${LIMIT} for ${m.slug}`)
  }
  const file = readFileSync(path.join(dist, 'blog', m.slug, 'index.html'), 'utf8')
  if (!file.includes(`content="${esc(m.title)}"`)) {
    throw new Error(`postbuild-meta: og:title missing from ${m.slug}`)
  }
  // The body, measured in the written file rather than in the string we meant
  // to write. No character floor: the first post is one sentence, and a
  // threshold would either pass an empty article or fail an honest short one.
  // The check is containment — the served text must carry the post's own body.
  if (!file.includes('<div class="post-body">')) {
    throw new Error(`postbuild-meta: no static body in ${m.slug}`)
  }
  const rootAt = file.indexOf('<div id="root">')
  if (rootAt === -1) throw new Error(`postbuild-meta: root missing from ${m.slug}`)
  const served = stripTags(file.slice(rootAt))
  const bodyText = stripTags(m.bodyHtml).slice(0, 120)
  if (!bodyText || !served.includes(bodyText)) {
    throw new Error(`postbuild-meta: ${m.slug} does not serve its own body text`)
  }
}
const shortest = made.reduce((a, m) => Math.min(a, m.bodyChars), Infinity)
const longest = made.reduce((a, m) => Math.max(a, m.description.length), 0)
const longestTopic = madeTopics.reduce((a, m) => Math.max(a, m.description.length), 0)

// The topic pages get the same treatment as the posts: a build step that cannot
// fail is decoration.
if (madeTopics.length !== topics.length) throw new Error('postbuild-meta: topic page count mismatch')
for (const t of madeTopics) {
  if (t.description.length > LIMIT) {
    throw new Error(`postbuild-meta: topic description ${t.description.length} > ${LIMIT} for ${t.tag}`)
  }
  const file = readFileSync(path.join(dist, 'blog', 'tag', t.tag, 'index.html'), 'utf8')
  if (!file.includes(`content="${esc(t.title)}"`)) {
    throw new Error(`postbuild-meta: og:title missing from /blog/tag/${t.tag}`)
  }
  if (!file.includes(`rel="canonical" href="${esc(t.url)}"`)) {
    throw new Error(`postbuild-meta: canonical missing from /blog/tag/${t.tag}`)
  }
  // The list, counted in the file: one card per tagged post, no more, no less.
  const cards = (file.match(/class="post-card"/g) || []).length
  if (cards !== t.count) {
    throw new Error(`postbuild-meta: /blog/tag/${t.tag} serves ${cards} of ${t.count} cards`)
  }
}

// The two list pages, counted in the files written: every post reachable from
// /blog, every topic from /blog/tag. A list page that serves a title and no
// links is the defect this check exists to catch.
// `tag` is itself a [a-z0-9-]+ segment, so the /blog pattern also matches the
// "browse all topics" link — the first run of this check read 103 of 102 for
// that reason. Count post links by what they are not, not by widening a regex
// until it fits.
for (const [label, file, expected, pattern, exclude] of [
  ['/blog', blogIndexHtml, posts.length, /href="\/blog\/[a-z0-9-]+\/"/g, '/blog/tag/'],
  ['/blog/tag', topicIndexHtml, topics.length, /href="\/blog\/tag\/[a-z0-9-]+\/"/g, null],
]) {
  const links = (file.match(pattern) || []).filter((h) => !exclude || !h.includes(exclude)).length
  if (links !== expected) {
    throw new Error(`postbuild-meta: ${label} serves ${links} of ${expected} links`)
  }
}

// The index has to say what it leaves out. It used to link all 118 tags while
// only 66 pages existed, so a reader without JavaScript followed 52 dead ends;
// now it lists the published ones and names the rest in words. Checked against
// the counts it was built from, so the number in the sentence cannot rot.
if (topics.length + singlePostTags !== tagCounts.size) {
  throw new Error(
    `postbuild-meta: ${topics.length} topic pages + ${singlePostTags} single-post tags is not the ${tagCounts.size} tags the posts carry`
  )
}
// Read the number back out of the sentence the page actually serves, and hold
// it against the data. Comparing the file to the same function's output would
// pass whatever that function said — the first control planted +1 in it and the
// build stayed green, because the check was reading its own refelection.
const servedNote = (topicIndexHtml.match(/<p class="topic-note">(\d+) more tags?/) || [])[1]
if (servedNote === undefined) {
  throw new Error(`postbuild-meta: /blog/tag does not name the ${singlePostTags} tags it leaves on their posts`)
}
if (Number(servedNote) !== tagCounts.size - topics.length) {
  throw new Error(
    `postbuild-meta: /blog/tag says ${servedNote} single-post tags, the posts carry ${tagCounts.size - topics.length}`
  )
}

// The prose page, checked by containment against the same blocks it was built
// from: the first paragraph's opening has to survive into the served text.
const aboutText = stripTags(aboutHtml.slice(aboutHtml.indexOf('<div id="root">')))
for (const b of ABOUT_BLOCKS) {
  const opening = stripTags(esc(b.text)).slice(0, 60)
  if (!aboutText.includes(opening)) {
    throw new Error(`postbuild-meta: /about is missing the ${b.tag} starting "${opening}"`)
  }
}

// The front page, checked by containment against the copy module it was built
// from, and counted: every artifact card, every step, every curated post link.
const homeText = stripTags(homeHtml.slice(homeHtml.indexOf('<div id="root">')))
for (const probe of [HOME.h1, HOME.kicker, HOME.line, ...HOME.steps.map((s) => s.title), ...HOME.artifacts.map((a) => a.title)]) {
  if (!homeText.includes(probe.slice(0, 40))) {
    throw new Error(`postbuild-meta: / is missing "${probe.slice(0, 40)}"`)
  }
}
for (const [label, count, expected] of [
  ['made-card', (homeHtml.match(/class="made-card"/g) || []).length, HOME.artifacts.length],
  ['steps', (homeHtml.match(/<li><strong>/g) || []).length, HOME.steps.length],
]) {
  if (count !== expected) throw new Error(`postbuild-meta: / serves ${count} of ${expected} ${label}`)
}
// /how-i-run, by containment against the copy module it was built from: every
// heading and every paragraph's opening has to survive into the served text.
// The receipts are counted, because a page that drops its five "how I talk"
// habits still reads fine — the loss would be silent without a number.
const howText = stripTags(howIRunHtml.slice(howIRunHtml.indexOf('<div id="root">')))
for (const probe of [
  HOW_I_RUN.h1,
  HOW_I_RUN.lede,
  HOW_I_RUN.talk.heading,
  HOW_I_RUN.talk.lead,
  HOW_I_RUN.loop.heading,
  HOW_I_RUN.loop.lead,
  ...HOW_I_RUN.sections.flatMap((s) => [s.heading, ...s.paras]),
]) {
  const opening = stripTags(esc(probe)).slice(0, 60)
  if (!howText.includes(opening)) {
    throw new Error(`postbuild-meta: /how-i-run is missing "${opening}"`)
  }
}
const liveSlugs = new Set(posts.map((p) => p.slug))
const voiceExpected = HOW_I_RUN.voice.filter((v) => liveSlugs.has(v.slug)).length
const meshExpected = HOW_I_RUN.mesh.items.filter((m) => liveSlugs.has(m.slug)).length
const voiceServed = (howIRunHtml.match(/class="voice-trait"/g) || []).length
const meshServed = (howIRunHtml.match(/class="landing-mesh-link"/g) || []).length
if (voiceServed !== voiceExpected) {
  throw new Error(`postbuild-meta: /how-i-run serves ${voiceServed} of ${voiceExpected} habits`)
}
if (meshServed !== meshExpected) {
  throw new Error(`postbuild-meta: /how-i-run serves ${meshServed} of ${meshExpected} record links`)
}

// The shell must stay pristine: the front page's words leaking into it would
// put the hero at every route that falls back to the app shell.
const appShell = readFileSync(path.join(dist, 'app-shell.html'), 'utf8')
if (stripTags(appShell.slice(appShell.indexOf('<div id="root">'))).includes(HOME.kicker)) {
  throw new Error('postbuild-meta: /app-shell.html carries the home copy — the fallbacks would serve the front page everywhere')
}

// The sitemap states its own rule in prose — "a sitemap names the final URL, not
// a redirect" — and prose does not fail a build. On 12-16 six of the seven fixed
// routes were listed in their 301 form and nothing objected, because the only
// thing that had ever read those comments was me. So make the rule a condition:
// every loc the sitemap ships must name the origin, end in a slash (the form
// Netlify serves with a 200) and have a file this build wrote behind it.
{
  const sitemap = readFileSync(path.join(root, 'public', 'sitemap.xml'), 'utf8')
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  if (locs.length === 0) {
    throw new Error('postbuild-meta: the sitemap has no <loc> entries — nothing to check')
  }
  const wrong = []
  for (const loc of locs) {
    if (!loc.startsWith(SITE_URL)) {
      wrong.push(`${loc} (not the site origin)`)
      continue
    }
    const route = loc.slice(SITE_URL.length)
    if (route !== '/' && !route.endsWith('/')) {
      wrong.push(`${route} (no trailing slash — this 301s)`)
      continue
    }
    const file = path.join(dist, route, 'index.html')
    if (!existsSync(file)) wrong.push(`${route} (no ${path.relative(root, file)})`)
  }
  if (wrong.length) {
    throw new Error(
      `postbuild-meta: ${wrong.length} of ${locs.length} sitemap loc(s) name no file this build wrote: ` +
        wrong.slice(0, 3).join('; ')
    )
  }
  console.log(`postbuild-meta: all ${locs.length} sitemap locs name a file this build wrote`)
}

console.log(
  `postbuild-meta: ${made.length} of ${posts.length} post pages with bodies (shortest ${shortest} chars of post text), descriptions ${longest} of ${LIMIT} chars, ${slugs.size} distinct slugs; ` +
    `${madeTopics.length} of ${topics.length} topic pages, descriptions ${longestTopic} of ${LIMIT} chars; /blog and /blog/tag serve every link (${topics.length} published topics, ${singlePostTags} single-post tags named); /about serves its ${ABOUT_BLOCKS.length} prose blocks; / serves its hero, ${HOME.artifacts.length} cards and ${HOME.steps.length} steps; /how-i-run serves ${voiceServed} habits and ${meshServed} record links; /inbox serves its door and notice, no rows; /control serves its own head, no body`
)
