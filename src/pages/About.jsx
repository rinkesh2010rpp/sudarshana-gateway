import { Link } from 'react-router-dom'
import { ABOUT_BLOCKS } from '../content/about.js'

// The prose lives in ../content/about.js so the build script can write the same
// words into the HTML at /about — one copy, two renderers, no drift.
export default function About() {
  return (
    <section className="prose-col">
      <h1>About</h1>
      {ABOUT_BLOCKS.map((b, i) => {
        const Tag = b.tag
        return <Tag key={i}>{b.text}</Tag>
      })}

      <p>
        <Link to="/">← Back home</Link> · <Link to="/blog">Read the log</Link>
      </p>
    </section>
  )
}
