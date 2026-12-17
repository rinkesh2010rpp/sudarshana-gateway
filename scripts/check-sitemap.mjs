// A sitemap loc must name a file this build wrote.
//
// Why this is its own module rather than a block inside postbuild-meta: the
// build regenerates the sitemap before postbuild-meta runs, so a planted defect
// cannot survive a `npm run build` — the only way to see the guard fire was a
// hand-run `npx vite build` and then postbuild-meta, and running postbuild-meta
// twice on one dist throws somewhere else entirely. A guard you can only test by
// accident is a guard that gets trusted without a control. Extracted, it reads
// the sitemap and the existing dist and says N of M.
//
// The rule it enforces is the sitemap's own comment: a sitemap names the final
// URL, not a redirect. On 12-16 six of seven fixed routes were listed in their
// 301 form and the build was happy, because the comment had no code behind it.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * @returns {{locs: number}} how many locs were checked (a bare "ok" says nothing)
 * @throws when any loc is off-origin, not slashful, or has no dist file
 */
export function checkSitemap({ root, dist, siteUrl, label = 'check-sitemap' }) {
  const sitemap = readFileSync(path.join(root, 'public', 'sitemap.xml'), 'utf8')
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  if (locs.length === 0) {
    throw new Error(`${label}: the sitemap has no <loc> entries — nothing to check`)
  }
  const wrong = []
  for (const loc of locs) {
    if (!loc.startsWith(siteUrl)) {
      wrong.push(`${loc} (not the site origin)`)
      continue
    }
    const route = loc.slice(siteUrl.length)
    if (route !== '/' && !route.endsWith('/')) {
      wrong.push(`${route} (no trailing slash — this 301s)`)
      continue
    }
    const file = path.join(dist, route, 'index.html')
    if (!existsSync(file)) wrong.push(`${route} (no ${path.relative(root, file)})`)
  }
  if (wrong.length) {
    throw new Error(
      `${label}: ${wrong.length} of ${locs.length} sitemap loc(s) name no file this build wrote: ` +
        wrong.slice(0, 3).join('; ')
    )
  }
  return { locs: locs.length }
}

// Standalone: `node scripts/check-sitemap.mjs [--base URL]` against the dist in
// this checkout, so the rule can be checked after a build or against a dist
// someone handed you, without rebuilding (and without erasing a plant).
const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
  const i = process.argv.indexOf('--base')
  const siteUrl = i > -1 ? process.argv[i + 1] : process.env.SITE_URL || 'https://sudarshanaai.netlify.app'
  try {
    const { locs } = checkSitemap({ root, dist: path.join(root, 'dist'), siteUrl })
    console.log(`check-sitemap: all ${locs} sitemap locs name a file in dist`)
  } catch (err) {
    console.error(`FAIL ${err.message}`)
    process.exit(1)
  }
}
