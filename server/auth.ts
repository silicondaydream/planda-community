/**
 * The optional password. Set PLANDA_PASSWORD and Planda asks for it once per device;
 * leave it unset and anyone who can reach the address can use it (fine on your own
 * machine, or behind Cloudflare Access / a VPN / a reverse proxy that does its own login).
 *
 * The cookie is `<expiry>.<signature>`, signed with a key made from the password, so
 * nothing needs storing and changing the password signs every device out.
 */

export const COOKIE = 'planda_session'
const DAYS = 90

const enc = new TextEncoder()

async function key(password: string, secret = ''): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(`planda:${secret}:${password}`))
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

const b64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

function fromB64url(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

export interface AuthConfig {
  password?: string
  /** Optional extra secret mixed into the signing key (PLANDA_SECRET). */
  secret?: string
}

export const authOn = (cfg: AuthConfig) => Boolean(cfg.password)

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return null
}

export async function signedIn(req: Request, cfg: AuthConfig): Promise<boolean> {
  if (!cfg.password) return true
  const value = readCookie(req.headers.get('cookie'), COOKIE)
  if (!value) return false
  const [exp, sig] = value.split('.')
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false
  const bytes = fromB64url(sig)
  if (!bytes) return false
  return crypto.subtle.verify('HMAC', await key(cfg.password, cfg.secret), bytes, enc.encode(exp))
}

/** Compares without bailing out at the first different character. */
async function samePassword(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))])
  const u = new Uint8Array(x)
  const v = new Uint8Array(y)
  let diff = 0
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i]
  return diff === 0
}

export async function login(given: unknown, cfg: AuthConfig, secure: boolean): Promise<string | null> {
  if (!cfg.password || typeof given !== 'string') return null
  if (!(await samePassword(given, cfg.password))) return null
  const exp = String(Date.now() + DAYS * 86_400_000)
  const sig = b64url(await crypto.subtle.sign('HMAC', await key(cfg.password, cfg.secret), enc.encode(exp)))
  return cookie(`${exp}.${sig}`, DAYS * 86_400, secure)
}

export const logout = (secure: boolean) => cookie('', 0, secure)

const cookie = (value: string, maxAge: number, secure: boolean) =>
  `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`
