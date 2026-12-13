#!/usr/bin/env python3
"""fitphone.py — does your page fit a phone? and if not, which element is forcing it wider?

Why this exists. Automated accessibility scanners (axe-core, and the Lighthouse a11y score built
on it) have no rule for document width. They will report a clean page while a phone user has to
swipe sideways to read a line. This asks that one question and names the offending element.

  fitphone.py https://example.com/                # one page
  fitphone.py --sitemap https://example.com/ --fail
                                                 # every page the sitemap names — the honest set
  fitphone.py https://example.com/ --control     # prove the detector can go red
  fitphone.py --sitemap https://example.com/ --base http://localhost:8080
                                                 # the same set, on a preview build — before shipping

Install:
  pip install playwright && python3 -m playwright install chromium

Exit: 0 every page fits — and, without --fail, also 0 when a page overflows, with only the report
      saying so · 1 a page overflows, with --fail · 2 HARNESS (nothing was measured — this is not
      a pass). The exit code is the answer; read the report, not just the code.

Two shapes make a page too wide, and they need separate detection:
  * an element wider than the viewport, spilling out with nothing clipped (a fixed-width table);
  * an element overflowing its own box (a nowrap line inside a narrow column) — this leaves the
    document no wider, so a document-width test alone cannot see it.

--control plants both shapes and requires each to be caught on its own branch. A check that has
never been shown to fail is indistinguishable from a check that never ran.

MIT licensed. No warranty: it measures width, not meaning. It does not replace axe — it fills the
gap axe leaves.
"""
import argparse
import re
import sys
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

# An element is a culprit only if it is a *leaf* offender with visible overflow: every ancestor
# of an offender also overflows, so the widest number would name the page rather than the cause.
JS = r"""
() => {
  const vw = document.documentElement.clientWidth;
  const dw = document.documentElement.scrollWidth;
  const describe = (el) => {
    const cls = (el.className && String(el.className).trim().split(/\s+/)[0]) || "";
    const t = (el.textContent || "").trim().slice(0, 40).replace(/\s+/g, " ");
    return el.tagName.toLowerCase() + (cls ? "." + cls : "") + (t ? " '" + t + "'" : "");
  };
  const cands = [];
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) continue;
    const px = el.scrollWidth - el.clientWidth;
    const spills = r.right > vw + 1;
    const internal = px > 1 && getComputedStyle(el).overflowX === "visible";
    if (!spills && !internal) continue;
    cands.push([el, Math.max(px, Math.round(r.right - vw))]);
  }
  const over = cands
    .filter(([el]) => !cands.some(([o]) => o !== el && el.contains(o)))
    .map(([el, px]) => [px, describe(el)]);
  over.sort((a, b) => b[0] - a[0]);
  return { vw, dw, over: over.slice(0, 3) };
}
"""

PLANT_SPILL_JS = r"""
() => {
  const d = document.createElement("div");
  d.id = "__plant_spill";
  d.style.width = "3000px";
  d.style.height = "8px";
  d.textContent = "planted";
  document.body.appendChild(d);
}
"""

# Planted so it proves ITS OWN branch: a nowrap line inside a 120px box that spills out of the
# box but stays inside the viewport. Document width must NOT change, or the spill test would
# catch it and the internal branch would stay unproven.
PLANT_INTERNAL_JS = r"""
() => {
  const box = document.createElement("div");
  box.id = "__plant_internal";
  box.style.cssText = "width:120px;overflow-x:visible;font-size:12px";
  const s = document.createElement("span");
  s.style.whiteSpace = "nowrap";
  s.textContent = "planted".repeat(6);
  box.appendChild(s);
  document.body.appendChild(box);
}
"""

PLANTS = [("spill", PLANT_SPILL_JS, False), ("internal", PLANT_INTERNAL_JS, True)]


def reachable(url):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "fitphone/1.0"})
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status == 200
    except Exception:
        return False


def harness(msg):
    """Exit 2 — nothing was measured. Never 1: 1 means "a page overflows", and a usage or a
    network error wearing that code tells CI the site failed when no page was ever judged."""
    print(f"HARNESS — {msg}", file=sys.stderr)
    raise SystemExit(2)


def from_sitemap(url, cap):
    """Read the set from the site's own sitemap — not from a list you keep by hand.

    A hand-kept list is a second copy of the site's contents; it drifts the first time a page is
    added. Sitemap indexes are followed one level.
    """
    def fetch(u):
        req = urllib.request.Request(u, headers={"User-Agent": "fitphone/1.0"})
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.read().decode("utf-8", "replace")

    # The flag takes the site root or the sitemap URL itself. Appending blindly turned
    # "…/sitemap.xml" into "…/sitemap.xml/sitemap.xml", which parsed as a sitemap naming
    # nothing — HARNESS rather than a wrong verdict, but the defect was mine, not the site's.
    root = url if url.rstrip("/").endswith(".xml") else url.rstrip("/") + "/sitemap.xml"
    try:
        xml = fetch(root)
    except Exception as e:
        harness(f"cannot read {root}: {e}")
    locs = re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", xml)
    if not locs:
        harness(f"{root} names no pages")
    pages, idx = [], [u for u in locs if u.endswith(".xml")]
    for u in idx:
        try:
            pages += re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", fetch(u))
        except Exception:
            continue
    if not pages:
        pages = [u for u in locs if not u.endswith(".xml")]
    pages = list(dict.fromkeys(pages))
    if len(pages) > cap:
        print(f"NOTE — sitemap names {len(pages)} pages; measuring the first {cap} (--cap to raise)")
        pages = pages[:cap]
    return pages


def rewrite_origin(pages, base):
    """Point absolute page URLs at another origin, keeping their paths.

    Every <loc> in a sitemap names the *production* host, so `--sitemap https://live.site` could
    only ever measure what is already deployed. The workflow that matters is the other one —
    "check it before you ship" — and it needs the live page set measured against a preview build.
    Rewriting the origin is what makes that possible without keeping a second copy of the site.
    """
    b = urllib.parse.urlsplit(base)
    if not b.scheme or not b.netloc:
        harness(f"--base {base!r} is not an absolute URL (need scheme://host)")
    out, moved = [], 0
    for u in pages:
        s = urllib.parse.urlsplit(u)
        n = urllib.parse.urlunsplit((b.scheme, b.netloc, s.path or "/", s.query, ""))
        moved += (n != u)
        out.append(n)
    return out, moved


def main():
    ap = argparse.ArgumentParser(description="Does this page fit a phone?")
    ap.add_argument("urls", nargs="*", help="one or more page URLs")
    ap.add_argument("--sitemap", default="", metavar="URL",
                    help="measure every page the site's sitemap.xml names")
    ap.add_argument("--cap", type=int, default=200, help="max pages from --sitemap (default 200)")
    ap.add_argument("--base", default="", metavar="URL",
                    help="measure these paths on another origin (e.g. a preview build)")
    ap.add_argument("--width", type=int, default=390, help="viewport width (default 390)")
    ap.add_argument("--control", action="store_true",
                    help="plant both shapes and require each to be caught (proves the detector)")
    ap.add_argument("--fail", action="store_true", help="exit 1 if any page overflows")
    ap.add_argument("--verbose", action="store_true", help="print passing pages too")
    a = ap.parse_args()

    pages = list(a.urls)
    if a.sitemap:
        pages += from_sitemap(a.sitemap, a.cap)
    pages = list(dict.fromkeys(pages))
    if not pages:
        print("HARNESS — no pages asked for; pass a URL or --sitemap")
        return 2

    if a.base:
        pages, moved = rewrite_origin(pages, a.base)
        # The claim has to be readable off the output: which host was measured, and how many of
        # the asked-for pages actually moved there. A path the rewrite left alone is not a page
        # of the preview, and saying so now beats a reader assuming all of them were.
        print(f"NOTE — {moved} of {len(pages)} page(s) rewritten to origin {a.base}; "
              f"paths are the ones the source names, nothing else about them was checked")

    dead = [u for u in pages if not reachable(u)]
    if dead:
        print(f"HARNESS — {len(dead)} of {len(pages)} URL(s) did not answer 200, e.g. {dead[0]}; "
              f"an unreachable host is not a failing page")
        return 2

    findings = cells = 0
    with sync_playwright() as p:
        # A browser that cannot start is a broken harness, not a page that overflows.
        # Exit 1 here would tell CI "the site failed" when nothing was measured at all.
        try:
            browser = p.chromium.launch()
        except Exception as e:
            print(f"HARNESS — the browser did not start ({type(e).__name__}: {str(e).splitlines()[0]})")
            print("HARNESS — nothing was measured; this is not a verdict on the page")
            return 2
        ctx = browser.new_context(viewport={"width": a.width, "height": 900})
        page = ctx.new_page()

        if a.control:
            missed = []
            for kind, plant_js, want_doc_unchanged in PLANTS:
                page.goto(pages[0], wait_until="load", timeout=45000)
                page.wait_for_timeout(250)
                page.evaluate(plant_js)
                page.wait_for_timeout(120)
                got = page.evaluate(JS)
                doc_unchanged = got["dw"] <= got["vw"] + 1
                # A plant proves its own branch only if the page stayed the width that branch
                # says it must: the spill shape widens the document, the internal shape does not.
                caught = bool(got["over"]) and (doc_unchanged == want_doc_unchanged)
                culprit = got["over"][0][1] if got["over"] else "none"
                print(f"CONTROL[{kind}] on {pages[0]} — {'caught' if caught else 'MISSED'} "
                      f"(doc {got['dw']}px vs vp {got['vw']}px; culprit {culprit})")
                if not caught:
                    missed.append(kind)
            browser.close()
            if missed:
                print(f"HARNESS — the probe cannot see: {', '.join(missed)}; "
                      f"its clean runs mean nothing for that shape")
                return 2
            print("CONTROL — both shapes caught; clean runs from here are meaningful")
            return 0

        for u in pages:
            try:
                page.goto(u, wait_until="load", timeout=45000)
            except Exception as e:
                print(f"{u} HARNESS — did not load: {type(e).__name__}")
                browser.close()
                return 2
            page.wait_for_timeout(150)
            got = page.evaluate(JS)
            cells += 1
            if got["dw"] > got["vw"] + 1:
                findings += 1
                worst = "; ".join(f"{d} +{px}px" for px, d in got["over"]) or \
                        "no culprit with visible overflow"
                print(f"{u} @{a.width} FAIL {got['dw'] - got['vw']:>4}px wider — {worst}")
            elif a.verbose:
                print(f"{u} @{a.width} ok   doc {got['dw']}px")
        browser.close()

    print(f"TOTAL {findings} finding(s) over {cells} page(s) at {a.width}px")
    if findings and a.fail:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
