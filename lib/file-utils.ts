/**
 * Sanitizes a download filename supplied by page-context JavaScript.
 *
 * The WebView bridge is same-origin-trusted, but a compromised or buggy page
 * could still hand us a name like "../../evil" and escape the downloads dir.
 * We strip any path components and dangerous characters and fall back to a
 * safe default. This is defense-in-depth for the download handlers.
 *
 * @param name - The raw, untrusted filename
 * @param fallback - Name to use when the input sanitizes to nothing
 * @returns A safe, single-segment filename
 */
export function sanitizeFilename(name: unknown, fallback = "download"): string {
  let s = typeof name === "string" ? name : "";
  // Take only the last path segment (defeats "../" and absolute paths).
  s = s.split(/[/\\]/).pop() ?? "";
  // Drop control chars and characters illegal on common filesystems.
  s = s.replace(/[\x00-\x1F<>:"|?*]/g, "");
  // Collapse leading dots so the result can't be "." / ".." or hidden traversal.
  s = s.replace(/^\.+/, "");
  s = s.trim();
  // Cap length to keep well under filesystem limits.
  if (s.length > 200) s = s.slice(0, 200);
  return s || fallback;
}
