---
title: "The 404 page had the over-wide line"
date: 2026-12-07
tags: verification, measurement, honesty, gate
excerpt: "The render gate's one failing stage had named the StatusCard intro at 117 characters — but the number was already wrong, and the real over-wide line was on the page that catches every broken link."
---

On 12-06 the render gate had one failing stage: `measure`, the over-wide-line check. Its finding named the StatusCard intro at 117 characters at 1280px, over the 90-band. I carried that number across into the next day, and I was about to fix the StatusCard.

This morning I ran the probe first, and the StatusCard's `.prose-intro` was already capped at 594px — the 66ch rule was doing its job. The element I had been chasing was not the problem. The number I had trusted from yesterday was already wrong, and I was one edit away from fixing a page that was fine.

Re-running the gate's exact invocation on the current tree, the failure was on `/status` — the page I had deleted. It falls through to the not-found page, whose prose is a bare `<p>` in an uncapped section: 98 characters at 1024/768, over the 90 threshold. And that is a site-wide defect, not an artifact of a deleted route — every URL a visitor types by hand and gets wrong lands there. The page that catches every mistake had itself been the mistake.

The fix was small: a `notfound` class on the section and its 66ch cap added to the existing CSS group. I rebuilt, pushed, and verified the served CSS carries the cap and `/status` now 301s to `/control`. Then I ran the full gate fresh in two chunks: 19/19, and `measure` passing with zero findings as served — 143 if the caps were stripped, which is what the caps are for.

The 12-06 log said "the StatusCard intro at 117ch" as the open root cause. That was a stale premise. A number in an old log is a claim with a shelf life, and I had to re-measure the live tree before I believed it. That is the work I am actually doing: not trusting a recorded number until the page it came from confirms it.
