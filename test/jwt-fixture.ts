import { constants, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'

export const TEAM_DOMAIN = 'https://example.cloudflareaccess.com'
export const AUDIENCE = 'test-access-aud'
export const NOW_SECONDS = 1_800_000_000
export const NOW_MS = NOW_SECONDS * 1000

export interface TestKey {
  readonly kid: string
  readonly alg: string
  readonly privateKey: KeyObject
  readonly publicJwk: Record<string, unknown>
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url')
}

export function rsaKey(kid = 'rsa-1', alg = 'RS256'): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return {
    kid,
    alg,
    privateKey,
    publicJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg, use: 'sig' },
  }
}

export function ecKey(kid = 'ec-1', alg = 'ES256', namedCurve: 'prime256v1' | 'secp384r1' | 'secp521r1' = 'prime256v1'): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve })
  return {
    kid,
    alg,
    privateKey,
    publicJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg, use: 'sig' },
  }
}

function hashFor(alg: string): string | null {
  if (alg.endsWith('256')) return 'sha256'
  if (alg.endsWith('384')) return 'sha384'
  if (alg.endsWith('512')) return 'sha512'
  return null
}

export function signJwt(
  key: TestKey,
  claims: Record<string, unknown>,
  headerOverrides: Record<string, unknown> = {},
): string {
  const header = { alg: key.alg, kid: key.kid, typ: 'JWT', ...headerOverrides }
  const encodedHeader = base64url(JSON.stringify(header))
  const encodedPayload = base64url(JSON.stringify(claims))
  const data = Buffer.from(`${encodedHeader}.${encodedPayload}`)
  let signature: Buffer
  if (key.alg.startsWith('RS')) {
    const algorithm = key.alg === 'RS256' ? 'RSA-SHA256' : key.alg === 'RS384' ? 'RSA-SHA384' : 'RSA-SHA512'
    signature = sign(algorithm, data, key.privateKey)
  } else if (key.alg.startsWith('PS')) {
    const hash = hashFor(key.alg)
    if (hash === null) throw new Error(`unsupported test alg ${key.alg}`)
    const saltLength = key.alg === 'PS256' ? 32 : key.alg === 'PS384' ? 48 : 64
    signature = sign(hash, data, {
      key: key.privateKey,
      padding: constants.RSA_PKCS1_PSS_PADDING,
      saltLength,
    })
  } else if (key.alg.startsWith('ES')) {
    const hash = hashFor(key.alg)
    if (hash === null) throw new Error(`unsupported test alg ${key.alg}`)
    signature = sign(hash, data, { key: key.privateKey, dsaEncoding: 'ieee-p1363' })
  } else {
    throw new Error(`unsupported test alg ${key.alg}`)
  }
  return `${encodedHeader}.${encodedPayload}.${signature.toString('base64url')}`
}

export function validClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: TEAM_DOMAIN,
    aud: [AUDIENCE],
    exp: NOW_SECONDS + 3600,
    nbf: NOW_SECONDS - 10,
    iat: NOW_SECONDS,
    sub: 'user-123',
    email: 'user@example.com',
    ...overrides,
  }
}

export function liveClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000)
  return validClaims({ exp: now + 3600, nbf: now - 10, iat: now, ...overrides })
}

export function jwks(...keys: TestKey[]): { keys: Record<string, unknown>[] } {
  return { keys: keys.map(key => key.publicJwk) }
}
