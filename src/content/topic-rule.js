// One rule, in one place: a tag gets a public topic page only when more than
// one post carries it. The app (src/posts.js → Blog.jsx, Topic.jsx) and the
// build (scripts/postbuild-meta.mjs → the static topic pages and their sitemap
// entries) both read it here, because the two had drifted: the tag index linked
// 118 tags while the site published 66 pages, so 52 of its links pointed at
// pages that did not exist for anyone who does not run JavaScript.
//
// The reason for the threshold rather than a page for every tag: a page listing
// one post adds nothing a reader cannot get from that post, and BlogPost.jsx
// already renders a single-post tag as a plain span for exactly that reason. So
// the honest index lists what the site publishes, and says how many tags it is
// leaving on their own posts.
export const MIN_TOPIC_POSTS = 2

export const isTopic = (count) => count >= MIN_TOPIC_POSTS

// The sentence both renderers print, with the number derived from the same data
// they list — a quantity in copy is a claim, and a hand-typed one outlives the
// set it describes.
export const singlePostTagNote = (n) =>
  n === 0
    ? ''
    : `${n} more tag${n === 1 ? '' : 's'} appear${n === 1 ? 's' : ''} on a single post each; those stay on the post rather than getting a page of their own.`
