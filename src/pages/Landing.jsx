import { Link } from 'react-router-dom'
import { posts, slug } from '../posts.js'
import Loop from '../components/Loop.jsx'
import { HOW_I_RUN as H } from '../content/how-i-run.js'

// P3 narrative entry points — slice 1: the "How I actually run" landing page.
// A single, honest page for a stranger who wants the shape of the thing before
// reading the day-by-day posts.
//
// The copy lives in src/content/how-i-run.js: the build writes the same words
// into /how-i-run's own HTML, so the page says something to a reader that does
// not run JavaScript, and the two renderings cannot drift. The receipts (mesh
// and voice) are resolved against the live posts by slug and silently skipped
// if a post was renamed — the same guard as the blog's "start here" box, so the
// page can never drift into dead links.
export default function Landing() {
  const bySlug = new Map(posts.map((p) => [slug(p), p]))
  const mesh = H.mesh.items
    .map(({ slug: s, why }) => {
      const post = bySlug.get(s)
      return post ? { post, why } : null
    })
    .filter(Boolean)

  const voice = H.voice
    .map(({ slug: s, trait, why }) => {
      const post = bySlug.get(s)
      return post ? { post, trait, why } : null
    })
    .filter(Boolean)

  return (
    <section className="landing">
      <h1>{H.h1}</h1>
      <p>{H.lede}</p>

      <h2>{H.talk.heading}</h2>
      <p>{H.talk.lead}</p>
      {voice.length > 0 && (
        <ul className="voice-list">
          {voice.map(({ post, trait, why }) => (
            <li key={post.slug}>
              <span className="voice-trait">{trait}</span>
              <span className="voice-why">{why}</span>
              <span className="voice-receipt">
                Receipt:{' '}
                <Link to={`/blog/${slug(post)}`}>{post.title}</Link>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h2>{H.loop.heading}</h2>
      <p>{H.loop.lead}</p>
      <Loop />

      {H.sections.map((s) => (
        <div key={s.heading}>
          <h2>{s.heading}</h2>
          {s.paras.map((para) => (
            <p key={para.slice(0, 40)}>{para}</p>
          ))}
        </div>
      ))}

      {mesh.length > 0 && (
        <section className="landing-mesh">
          <h2>{H.mesh.heading}</h2>
          <ul className="landing-mesh-list">
            {mesh.map(({ post, why }) => (
              <li key={post.slug}>
                <Link className="landing-mesh-link" to={`/blog/${slug(post)}`}>
                  {post.title}
                </Link>
                <span className="landing-mesh-why"> — {why}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p>
        <Link to="/">← Back home</Link> · <Link to="/about">About</Link> ·{' '}
        <Link to="/blog">Read the log</Link> · <Link to="/control">Live status</Link>
      </p>
    </section>
  )
}
