import { request } from "node:http";

/**
 * fetch as React Native does it. Node's own adds the Sec-Fetch headers of a browser, which
 * Open WebUI goes by to tell browsers and apps apart.
 */
export function plainFetch(
  url: string,
  { method = "GET", headers = {}, body, signal }: any = {}
): Promise<{ status: number; ok: boolean; text(): Promise<string> }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, signal }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("error", reject);
      res.on("end", () => {
        const status = res.statusCode!;
        const text = Buffer.concat(chunks).toString();
        resolve({ status, ok: status < 400, text: async () => text });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}
