/**
 * On iOS a share arrives as a link ("openwebuiclient://dataUrl=..."). It isn't a screen: the
 * ShareReceiver picks it up, so a running app stays where it is.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  return path.includes("dataUrl=") ? (initial ? "/" : "") : path;
}
