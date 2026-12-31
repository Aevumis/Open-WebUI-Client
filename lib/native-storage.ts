import { requireOptionalNativeModule } from "expo";

/** Android only so far; elsewhere text is stored as it is. */
const native = requireOptionalNativeModule<{
  deflate(text: string): Promise<Uint8Array>;
  inflate(data: Uint8Array): Promise<string>;
  contain(data: Uint8Array[], needle: string): Promise<boolean[]>;
  deleteOldTempFiles(maxAgeMs: number): Promise<number>;
  saveCookies(): Promise<void>;
  saveToDownloads(name: string, type: string, base64: string): Promise<string | null>;
  openDownload(uri: string): Promise<void>;
  shareDownload(uri: string): Promise<void>;
  notifyDownload(uri: string, name: string): Promise<void>;
}>("AppStorage");

export type Packed = string | Uint8Array;

/** Compresses text for the database, where the platform supports it. */
export async function pack(text: string): Promise<Packed> {
  return native ? native.deflate(text) : text;
}

export async function unpack(data: Packed): Promise<string> {
  if (typeof data === "string") return data;
  if (!native) throw new Error("Can't read compressed data on this platform");
  return native.inflate(data);
}

/** For each text, whether it contains `needle`, ignoring case. */
export async function contain(data: Packed[], needle: string): Promise<boolean[]> {
  const lower = needle.toLowerCase();
  const packed = data.filter((d) => typeof d !== "string");
  const found = native && packed.length ? await native.contain(packed, lower) : [];
  let next = 0;
  return data.map((d) =>
    typeof d === "string" ? d.toLowerCase().includes(lower) : (found[next++] ?? false)
  );
}

/**
 * Writes the WebView's cookies to disk now. Android waits up to 30 seconds, and from 0.14 the server
 * replaces the session cookie on every page load, so closing the app before that signs people out.
 */
export async function saveCookies(): Promise<void> {
  await native?.saveCookies();
}

/** Returns where the file is, or null where the system doesn't let apps save there. */
export async function saveToDownloads(name: string, type: string, base64: string) {
  return (await native?.saveToDownloads(name, type, base64)) ?? null;
}

/** Opens a file from saveToDownloads. Rejects if no app can. */
export async function openDownload(uri: string): Promise<void> {
  await native?.openDownload(uri);
}

/** Lets the user choose an app to send a file from saveToDownloads to. */
export async function shareDownload(uri: string): Promise<void> {
  await native?.shareDownload(uri);
}

/** Leaves a silent notification that opens the file, also once this app is closed. */
export async function notifyDownload(uri: string, name: string): Promise<void> {
  await native?.notifyDownload(uri, name);
}

/** Deletes shared downloads and photos taken for uploads, once they are old enough to be done with. */
export async function deleteOldTempFiles(maxAgeMs: number): Promise<number> {
  return (await native?.deleteOldTempFiles(maxAgeMs)) ?? 0;
}
