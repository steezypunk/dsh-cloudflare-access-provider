import {
  constants,
  createPublicKey,
  verify as cryptoVerify,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto'
import {
  isCloudflareConfigured,
  issuerOf,
  jwksUrlOf,
  type PluginConfig,
} from './config.ts'
import type { JwtFailureReason, JwtVerification, PluginLogger } from './types.ts'

export type { JwtFailureReason, JwtVerification } from './types.ts'

export const JWT_HEADER = 'cf-access-jwt-assertion'

/** Seconds of clock skew accepted for exp/nbf. Origin clocks can lag Cloudflare. */
export const CLOCK_TOLERANCE_SECONDS = 30

/** Periodic JWKS refresh interval. */
export const JWKS_REFRESH_INTERVAL_MS = 10 * 60 * 1000

/** Minimum wait before retrying after an unknown key id or failed load. */
export const UNKNOWN_KID_REFRESH_COOLDOWN_MS = 30 * 1000

/** Upper bound for one JWKS fetch. */
export const JWKS_TIMEOUT_MS = 5000

const ALLOWED_ALGORITHMS = new Set([
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
])

const BASE64URL = /^[A-Za-z0-9_-]+$/

export interface JwtVerifierOptions {
  /** Test seam: replace the global fetch used for JWKS refreshes. */
  fetch?: typeof fetch
  /** Test seam: clock in milliseconds. */
  now?: () => number
  /** Seconds of exp/nbf clock skew. */
  clockToleranceSeconds?: number
  /** Minimum wait before retrying a refresh after an unknown key id. */
  unknownKidRefreshCooldownMs?: number
  /** Upper bound for one JWKS fetch. */
  jwksTimeoutMs?: number
  /** Test seam: preloaded JWKS document, loaded without a network fetch. */
  initialJwks?: unknown
  logger?: PluginLogger
}

export interface JwtVerifier {
  verify(token: string): JwtVerification
  refresh(): Promise<void>
}

interface VerificationKey {
  readonly key: KeyObject
  readonly kty: string
  readonly kid: string | undefined
  readonly alg: string | undefined
}

function invalid(reason: JwtFailureReason): JwtVerification {
  return { outcome: 'invalid', reason, audienceMatched: null }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function decodeBase64Url(segment: string): Buffer | undefined {
  if (segment.length === 0 || !BASE64URL.test(segment) || segment.length % 4 === 1) return undefined
  try {
    return Buffer.from(segment, 'base64url')
  } catch {
    return undefined
  }
}

function decodeJsonSegment(segment: string): unknown {
  const bytes = decodeBase64Url(segment)
  if (bytes === undefined) return undefined
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown
  } catch {
    return undefined
  }
}

function keySupportsAlgorithm(alg: string, kty: string): boolean {
  if (alg.startsWith('RS') || alg.startsWith('PS')) return kty === 'RSA'
  if (alg.startsWith('ES')) return kty === 'EC'
  if (alg === 'EdDSA') return kty === 'OKP'
  return false
}

function toJwk(item: Record<string, unknown>): JsonWebKey | undefined {
  if (item.kty === 'RSA') {
    if (typeof item.n !== 'string' || typeof item.e !== 'string') return undefined
    return { kty: 'RSA', n: item.n, e: item.e }
  }
  if (item.kty === 'EC') {
    if (typeof item.crv !== 'string' || typeof item.x !== 'string' || typeof item.y !== 'string') return undefined
    return { kty: 'EC', crv: item.crv, x: item.x, y: item.y }
  }
  if (item.kty === 'OKP') {
    if (typeof item.crv !== 'string' || typeof item.x !== 'string') return undefined
    return { kty: 'OKP', crv: item.crv, x: item.x }
  }
  return undefined
}

function parseJwks(document: unknown): VerificationKey[] {
  if (!isRecord(document) || !Array.isArray(document.keys)) {
    throw new Error('cloudflare access jwks is malformed')
  }
  const keys: VerificationKey[] = []
  for (const item of document.keys) {
    if (!isRecord(item) || typeof item.kty !== 'string') continue
    if (item.use !== undefined && item.use !== 'sig') continue
    const jwk = toJwk(item)
    if (jwk === undefined) continue
    try {
      keys.push({
        key: createPublicKey({ key: jwk, format: 'jwk' }),
        kty: item.kty,
        kid: typeof item.kid === 'string' ? item.kid : undefined,
        alg: typeof item.alg === 'string' ? item.alg : undefined,
      })
    } catch {
      // Ignore an unusable key; other keys in the set may still verify.
    }
  }
  if (keys.length === 0) throw new Error('cloudflare access jwks has no usable keys')
  return keys
}

function verifySignature(algorithm: string, data: Buffer, signature: Buffer, key: KeyObject): boolean {
  try {
    switch (algorithm) {
      case 'RS256':
        return cryptoVerify('RSA-SHA256', data, key, signature)
      case 'RS384':
        return cryptoVerify('RSA-SHA384', data, key, signature)
      case 'RS512':
        return cryptoVerify('RSA-SHA512', data, key, signature)
      case 'PS256':
        return cryptoVerify('sha256', data, {
          key,
          padding: constants.RSA_PKCS1_PSS_PADDING,
          saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
        }, signature)
      case 'PS384':
        return cryptoVerify('sha384', data, {
          key,
          padding: constants.RSA_PKCS1_PSS_PADDING,
          saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
        }, signature)
      case 'PS512':
        return cryptoVerify('sha512', data, {
          key,
          padding: constants.RSA_PKCS1_PSS_PADDING,
          saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
        }, signature)
      case 'ES256':
        return cryptoVerify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, signature)
      case 'ES384':
        return cryptoVerify('sha384', data, { key, dsaEncoding: 'ieee-p1363' }, signature)
      case 'ES512':
        return cryptoVerify('sha512', data, { key, dsaEncoding: 'ieee-p1363' }, signature)
      case 'EdDSA':
        return cryptoVerify(null, data, key, signature)
      default:
        return false
    }
  } catch {
    return false
  }
}

export function readAccessJwt(
  headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>>,
): string | undefined {
  if (headers instanceof Headers) {
    return headers.get(JWT_HEADER) ?? undefined
  }
  const direct = headers[JWT_HEADER] ?? headers['Cf-Access-Jwt-Assertion']
  if (typeof direct === 'string') return direct
  if (Array.isArray(direct)) {
    return direct.length === 1 && typeof direct[0] === 'string' ? direct[0] : undefined
  }
  return undefined
}

class CloudflareJwtVerifier implements JwtVerifier {
  private readonly configured: boolean
  private readonly issuer: string | null
  private readonly audiences: readonly string[]
  private readonly jwksUrl: string | null
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly clockToleranceMs: number
  private readonly unknownKidRefreshCooldownMs: number
  private readonly jwksTimeoutMs: number
  private readonly logger: PluginLogger | undefined
  private keys: VerificationKey[] = []
  private loaded = false
  private inFlight: Promise<void> | null = null
  private lastAttempt = Number.NEGATIVE_INFINITY

  constructor(config: PluginConfig, options: JwtVerifierOptions = {}) {
    this.configured = isCloudflareConfigured(config)
    this.issuer = issuerOf(config)
    this.audiences = [...config.audiences]
    this.jwksUrl = jwksUrlOf(config)
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? Date.now
    this.clockToleranceMs = (options.clockToleranceSeconds ?? CLOCK_TOLERANCE_SECONDS) * 1000
    this.unknownKidRefreshCooldownMs = options.unknownKidRefreshCooldownMs ?? UNKNOWN_KID_REFRESH_COOLDOWN_MS
    this.jwksTimeoutMs = options.jwksTimeoutMs ?? JWKS_TIMEOUT_MS
    this.logger = options.logger
    if (options.initialJwks !== undefined) {
      this.keys = parseJwks(options.initialJwks)
      this.loaded = true
      this.lastAttempt = this.now()
    }
  }

  refresh(): Promise<void> {
    const url = this.jwksUrl
    if (url === null) return Promise.resolve()
    if (this.inFlight !== null) return this.inFlight
    this.lastAttempt = this.now()
    this.inFlight = (async () => {
      try {
        this.keys = await this.loadJwks(url)
        this.loaded = true
      } catch {
        this.logger?.warn('Cloudflare Access JWKS refresh failed')
      } finally {
        this.inFlight = null
      }
    })()
    return this.inFlight
  }

  verify(token: string): JwtVerification {
    if (!this.configured) return invalid('unconfigured')
    if (token.trim() === '') return { outcome: 'missing', reason: 'missing_token', audienceMatched: null }
    const parts = token.split('.')
    if (parts.length !== 3) return invalid('malformed')
    const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string]
    const header = decodeJsonSegment(encodedHeader)
    if (!isRecord(header)) return invalid('malformed')
    if (typeof header.alg !== 'string' || !ALLOWED_ALGORITHMS.has(header.alg)) return invalid('malformed')
    const alg = header.alg
    let kid: string | undefined
    if (header.kid !== undefined) {
      if (typeof header.kid !== 'string' || header.kid === '') return invalid('malformed')
      kid = header.kid
    }
    const signature = decodeBase64Url(encodedSignature)
    if (signature === undefined) return invalid('malformed')

    if (!this.loaded) {
      this.triggerBackgroundRefresh()
      return invalid('jwks_unavailable')
    }
    const candidates = this.selectKeys(alg, kid)
    if (candidates.length === 0) {
      if (kid !== undefined) this.triggerBackgroundRefresh()
      return invalid('invalid_signature')
    }
    const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii')
    let verified = false
    for (const candidate of candidates) {
      if (verifySignature(alg, signingInput, signature, candidate.key)) {
        verified = true
        break
      }
    }
    if (!verified) return invalid('invalid_signature')

    const payload = decodeJsonSegment(encodedPayload)
    if (!isRecord(payload)) return invalid('malformed')
    return this.validateClaims(payload)
  }

  private selectKeys(alg: string, kid: string | undefined): VerificationKey[] {
    return this.keys.filter((key) => {
      if (kid !== undefined && key.kid !== kid) return false
      if (key.alg !== undefined && key.alg !== alg) return false
      return keySupportsAlgorithm(alg, key.kty)
    })
  }

  private validateClaims(payload: Record<string, unknown>): JwtVerification {
    if (this.issuer === null) return invalid('unconfigured')
    if (payload.iss !== this.issuer) return invalid('issuer_mismatch')

    const aud = payload.aud
    let matched: string | null = null
    if (typeof aud === 'string') {
      if (this.audiences.includes(aud)) matched = aud
    } else if (Array.isArray(aud)) {
      for (const entry of aud) {
        if (typeof entry === 'string' && this.audiences.includes(entry)) {
          matched = entry
          break
        }
      }
    }
    if (matched === null) return invalid('audience_mismatch')

    const nowMs = this.now()
    const exp = payload.exp
    if (typeof exp !== 'number' || !Number.isFinite(exp)) return invalid('malformed')
    if (nowMs - this.clockToleranceMs >= exp * 1000) return invalid('expired')
    if (payload.nbf !== undefined) {
      if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf)) return invalid('malformed')
      if (nowMs + this.clockToleranceMs < payload.nbf * 1000) return invalid('malformed')
    }
    return { outcome: 'valid', reason: null, audienceMatched: matched }
  }

  private triggerBackgroundRefresh(): void {
    if (this.inFlight !== null) return
    if (this.now() - this.lastAttempt < this.unknownKidRefreshCooldownMs) return
    void this.refresh()
  }

  private async loadJwks(url: string): Promise<VerificationKey[]> {
    const response = await this.fetchImpl(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(this.jwksTimeoutMs),
    })
    if (!response.ok) throw new Error(`cloudflare access jwks status ${String(response.status)}`)
    const document: unknown = await response.json()
    return parseJwks(document)
  }
}

/** Create a verifier that validates Cloudflare Access JWTs synchronously against cached JWKS. */
export function createJwtVerifier(
  config: PluginConfig,
  options: JwtVerifierOptions = {},
): JwtVerifier {
  return new CloudflareJwtVerifier(config, options)
}
