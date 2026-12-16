// Exact canonical URLs from the public site/ HTML files. Update when publishing a new page.
// The opt-in collector may report only these paths, never request URLs or redirect aliases.
export const PUBLIC_PATHS = Object.freeze([
  '/', '/about', '/privacy', '/terms', '/blog/',
  '/blog/breathing-techniques-for-anxiety/', '/blog/future-of-breathwork-tech/',
  '/blog/nervous-system-regulation-explained/', '/blog/science-of-breathwork/',
  '/blog/why-i-built-groundapp/', '/atlas/alternate-nostril/',
  '/atlas/coherence/', '/atlas/three-part-breath/',
]);
const paths = new Set(PUBLIC_PATHS);
export function isPublicPath(path) {
  return typeof path === 'string' && paths.has(path);
}
