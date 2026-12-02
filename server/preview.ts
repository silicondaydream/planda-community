/**
 * Link previews: what a shop's page says about itself (Open Graph / Twitter tags, or
 * its <title>), so a pasted link turns into a card with a picture, a name and a price.
 *
 *   GET /api/preview?url=https://…
 *
 * Reads at most 512 KB of the page's head, follows up to three redirects, http(s)
 * only, never a private or local address.
 */
import { LOCALE } from '../src/data/locale'

export interface LinkPreview {
  title: string;
  image: string;
  site: string;
  price: string;
}

const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, code: string) => {
    const lower = code.toLowerCase();
    if (lower.startsWith('#x')) return safeChar(parseInt(lower.slice(2), 16)) ?? m;
    if (lower.startsWith('#')) return safeChar(parseInt(lower.slice(1), 10)) ?? m;
    return ENTITIES[lower] ?? m;
  });
}
const safeChar = (n: number) => (Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : undefined);

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    out[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? '');
  }
  return out;
}

const tidy = (s: string | undefined, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function money(amount: string, currency: string): string {
  const n = Number(amount.replace(/[^\d.]/g, ''));
  if (!amount || !Number.isFinite(n) || n <= 0) return '';
  const cur = currency.trim().toUpperCase();
  try {
    if (/^[A-Z]{3}$/.test(cur)) return new Intl.NumberFormat(LOCALE, { style: 'currency', currency: cur }).format(n);
  } catch {
    // An unknown currency code: just the number.
  }
  return `$${n.toFixed(2).replace(/\.00$/, '')}`;
}

/** Reads a page's own description of itself. `pageUrl` resolves relative images. */
export function parsePreview(html: string, pageUrl: string): LinkPreview {
  const meta: Record<string, string> = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property ?? a.name ?? a.itemprop ?? '').toLowerCase();
    const value = a.content ?? '';
    if (key && value && !(key in meta)) meta[key] = value;
  }
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];

  let image = meta['og:image:secure_url'] ?? meta['og:image'] ?? meta['og:image:url'] ?? meta['twitter:image'] ?? meta['twitter:image:src'] ?? meta.image ?? '';
  try {
    image = image ? new URL(image, pageUrl).toString() : '';
  } catch {
    image = '';
  }
  // Only https pictures: the app's pages are https, and http ones would be blocked.
  if (!image.startsWith('https://')) image = '';

  let host = '';
  try {
    host = new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    // Left blank.
  }
  const amount = meta['product:price:amount'] ?? meta['og:price:amount'] ?? meta.price ?? meta['twitter:data1'] ?? '';
  const currency = meta['product:price:currency'] ?? meta['og:price:currency'] ?? meta.pricecurrency ?? 'USD';
  const price = /\d/.test(amount) ? money(amount, currency) : '';

  return {
    title: tidy(meta['og:title'] ?? meta['twitter:title'] ?? (titleTag ? decodeEntities(titleTag) : ''), 300),
    image: image.slice(0, 2000),
    site: tidy(meta['og:site_name'] ?? host, 80),
    price,
  };
}

/** True for addresses that aren't the public internet. */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || (!h.includes('.') && !h.includes(':'))) return true;
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (h.includes(':')) return h === '::1' || h === '::' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80') || h.startsWith('::ffff:');
  return false;
}

export function checkUrl(raw: string | null): URL | null {
  if (!raw || raw.length > 2000) return null;
  try {
    const u = new URL(raw);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
    if (u.port && u.port !== '80' && u.port !== '443') return null;
    if (isPrivateHost(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

async function readHead(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let html = '';
  let bytes = 0;
  while (bytes < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    html += decoder.decode(value, { stream: true });
    // Everything a preview needs is in the head.
    if (/<\/head>/i.test(html)) break;
  }
  await reader.cancel().catch(() => {});
  return html;
}

export async function fetchPreview(raw: string | null, doFetch: typeof fetch = fetch): Promise<{ status: number; body: unknown }> {
  let url = checkUrl(raw);
  if (!url) return { status: 400, body: { error: 'That doesn’t look like a web link.' } };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await doFetch(url.toString(), {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          // Shops answer a browser-like request with their real page.
          'User-Agent': 'Mozilla/5.0 (compatible; PlandaPreview/1.0)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'Accept-Language': 'en-US,en;q=0.8',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const next = checkUrl(res.headers.get('location') ? new URL(res.headers.get('location')!, url).toString() : null);
        await res.body?.cancel().catch(() => {});
        if (!next) break;
        url = next;
        continue;
      }
      if (!res.ok || !(res.headers.get('content-type') ?? 'text/html').includes('html')) {
        await res.body?.cancel().catch(() => {});
        break;
      }
      return { status: 200, body: { url: url.toString(), ...parsePreview(await readHead(res), url.toString()) } };
    }
  } catch {
    // Timed out or unreachable: a bare card is fine.
  } finally {
    clearTimeout(timer);
  }
  const site = url.hostname.replace(/^www\./, '');
  return { status: 200, body: { url: url.toString(), title: '', image: '', site, price: '' } };
}
