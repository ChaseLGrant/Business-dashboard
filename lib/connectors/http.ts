// Small fetch helper with retries/backoff for connector calls. Credentials never leave the server.
export async function getJson<T = any>(url: string, init: RequestInit = {}, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, init);
      if (r.status === 429 || r.status >= 500) { last = new Error(`${r.status} ${await r.text()}`); await sleep(500 * 2 ** i); continue; }
      const body = await r.text();
      if (!r.ok) throw new Error(`${r.status} ${body.slice(0, 500)}`);
      return JSON.parse(body) as T;
    } catch (e) {
      last = e;
      if (e instanceof Error && /^4\d\d /.test(e.message)) throw e; // don't retry client errors
      await sleep(500 * 2 ** i);
    }
  }
  throw last;
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const toUnix = (d: string) => Math.floor(Date.parse(d + "T00:00:00Z") / 1000);
