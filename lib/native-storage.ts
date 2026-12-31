import { requireOptionalNativeModule } from "expo";

/** Android only so far; elsewhere text is stored as it is. */
const native = requireOptionalNativeModule<{
  deflate(text: string): Promise<Uint8Array>;
  inflate(data: Uint8Array): Promise<string>;
  contain(data: Uint8Array[], needle: string): Promise<boolean[]>;
  deleteOldTempFiles(maxAgeMs: number): Promise<number>;
  saveCookies(): Promise<void>;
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

/** Deletes shared downloads and photos taken for uploads, once they are old enough to be done with. */
export async function deleteOldTempFiles(maxAgeMs: number): Promise<number> {
  return (await native?.deleteOldTempFiles(maxAgeMs)) ?? 0;
}
