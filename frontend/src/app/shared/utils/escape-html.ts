/**
 * Escape a value for safe interpolation into an HTML string (text content or a
 * double/single-quoted attribute value). Use this for every piece of patient/lab
 * data that is concatenated into HTML written via document.write()/innerHTML.
 * null/undefined become an empty string.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
