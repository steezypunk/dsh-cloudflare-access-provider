import { describe, expect, it, vi } from 'vitest'
import {
  createJwtVerifier,
  readAccessJwt,
  JWT_HEADER,
} from '../src/jwt.ts'
import type { PluginConfig } from '../src/config.ts'
import {
  AUDIENCE,
  NOW_MS,
  NOW_SECONDS,
  TEAM_DOMAIN,
  ecKey,
  jwks,
  rsaKey,
  signJwt,
  validClaims,
} from './jwt-fixture.ts'

function configured(overrides: Partial<PluginConfig> = {}): PluginConfig {
  return {
    teamDomain: TEAM_DOMAIN,
    audiences: [AUDIENCE],
    envLocked: { teamDomain: false, audiences: false },
    ...overrides,
  }
}

describe('synchronous Cloudflare Access JWT verifier', () => {
  const rsa = rsaKey()
  const ec = ecKey()

  function verifierWith(...keys: ReturnType<typeof rsaKey>[]) {
    return createJwtVerifier(configured(), {
      now: () => NOW_MS,
      initialJwks: jwks(...keys),
    })
  }

  it('accepts a valid RS256 token and reports the matched audience', () => {
    const result = verifierWith(rsa).verify(signJwt(rsa, validClaims()))
    expect(result).toEqual({ outcome: 'valid', reason: null, audienceMatched: AUDIENCE })
  })

  it('accepts a valid ES256 token and an array audience', () => {
    const token = signJwt(ec, validClaims({ aud: ['other-aud', AUDIENCE] }))
    const result = verifierWith(ec).verify(token)
    expect(result).toEqual({ outcome: 'valid', reason: null, audienceMatched: AUDIENCE })
  })

  it('rejects a wrong signature', () => {
    const other = rsaKey('other')
    const token = signJwt(other, validClaims())
    expect(verifierWith(rsa).verify(token)).toMatchObject({ outcome: 'invalid', reason: 'invalid_signature' })
  })

  it('rejects a tampered payload', () => {
    const token = signJwt(rsa, validClaims())
    const [header, , signature] = token.split('.') as [string, string, string]
    const tampered = Buffer.from(JSON.stringify(validClaims({ sub: 'attacker' }))).toString('base64url')
    expect(verifierWith(rsa).verify(`${header}.${tampered}.${signature}`))
      .toMatchObject({ outcome: 'invalid', reason: 'invalid_signature' })
  })

  it('applies 30 seconds of clock tolerance to exp and nbf', () => {
    const verifier = verifierWith(rsa)
    expect(verifier.verify(signJwt(rsa, validClaims({ exp: NOW_SECONDS - 20 }))).outcome).toBe('valid')
    expect(verifier.verify(signJwt(rsa, validClaims({ exp: NOW_SECONDS - 31 }))))
      .toMatchObject({ outcome: 'invalid', reason: 'expired' })
    expect(verifier.verify(signJwt(rsa, validClaims({ nbf: NOW_SECONDS + 20 }))).outcome).toBe('valid')
    expect(verifier.verify(signJwt(rsa, validClaims({ nbf: NOW_SECONDS + 31 }))))
      .toMatchObject({ outcome: 'invalid', reason: 'malformed' })
  })

  it('rejects issuer and audience mismatches', () => {
    const verifier = verifierWith(rsa)
    expect(verifier.verify(signJwt(rsa, validClaims({ iss: 'https://other.cloudflareaccess.com' }))))
      .toMatchObject({ outcome: 'invalid', reason: 'issuer_mismatch' })
    expect(verifier.verify(signJwt(rsa, validClaims({ aud: 'another-aud' }))))
      .toMatchObject({ outcome: 'invalid', reason: 'audience_mismatch' })
  })

  it('rejects malformed tokens and disallowed algorithms', () => {
    const verifier = verifierWith(rsa)
    expect(verifier.verify('')).toMatchObject({ outcome: 'missing', reason: 'missing_token' })
    expect(verifier.verify('not-a-jwt')).toMatchObject({ outcome: 'invalid', reason: 'malformed' })
    expect(verifier.verify('a.b.c')).toMatchObject({ outcome: 'invalid', reason: 'malformed' })
    const unsigned = [
      Buffer.from(JSON.stringify({ alg: 'none', kid: rsa.kid })).toString('base64url'),
      Buffer.from(JSON.stringify(validClaims())).toString('base64url'),
      'c2ln',
    ].join('.')
    expect(verifier.verify(unsigned)).toMatchObject({ outcome: 'invalid', reason: 'malformed' })
    expect(verifier.verify(signJwt(rsa, validClaims({ exp: undefined }))))
      .toMatchObject({ outcome: 'invalid', reason: 'malformed' })
  })

  it('returns unconfigured when team domain or audiences are missing', () => {
    const verifier = createJwtVerifier(configured({ teamDomain: null }), {
      now: () => NOW_MS,
      initialJwks: jwks(rsa),
    })
    expect(verifier.verify(signJwt(rsa, validClaims()))).toMatchObject({
      outcome: 'invalid',
      reason: 'unconfigured',
    })
  })

  it('fetches JWKS on refresh and verifies afterwards', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(jwks(rsa)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    const verifier = createJwtVerifier(configured(), { now: () => NOW_MS, fetch: fetchMock })
    expect(verifier.verify(signJwt(rsa, validClaims()))).toMatchObject({
      outcome: 'invalid',
      reason: 'jwks_unavailable',
    })
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1) })
    await verifier.refresh()
    expect(verifier.verify(signJwt(rsa, validClaims()))).toEqual({
      outcome: 'valid',
      reason: null,
      audienceMatched: AUDIENCE,
    })
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${TEAM_DOMAIN}/cdn-cgi/access/certs`)
  })

  it('refreshes in the background on an unknown key id', async () => {
    const rotated = rsaKey('rsa-2')
    let now = NOW_MS
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(jwks(rsa, rotated)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    const verifier = createJwtVerifier(configured(), {
      now: () => now,
      fetch: fetchMock,
      initialJwks: jwks(rsa),
    })
    now += 31_000
    expect(verifier.verify(signJwt(rotated, validClaims()))).toMatchObject({
      outcome: 'invalid',
      reason: 'invalid_signature',
    })
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1) })
    await vi.waitFor(() => {
      expect(verifier.verify(signJwt(rotated, validClaims())).outcome).toBe('valid')
    })
  })

  it('keeps existing keys when a refresh fails', async () => {
    const logs: string[] = []
    const verifier = createJwtVerifier(configured(), {
      now: () => NOW_MS,
      logger: { info() {}, warn(message) { logs.push(message) } },
      fetch: vi.fn(async () => new Response('nope', { status: 503 })),
      initialJwks: jwks(rsa),
    })
    await verifier.refresh()
    expect(logs).toContain('Cloudflare Access JWKS refresh failed')
    expect(verifier.verify(signJwt(rsa, validClaims())).outcome).toBe('valid')
  })
})

describe('Cloudflare assertion header reader', () => {
  it('reads node and Fetch header shapes', () => {
    const headers = new Headers()
    headers.set('Cf-Access-Jwt-Assertion', 'from-fetch')
    expect(readAccessJwt(headers)).toBe('from-fetch')
    expect(readAccessJwt({ [JWT_HEADER]: 'from-node' })).toBe('from-node')
    expect(readAccessJwt({ 'Cf-Access-Jwt-Assertion': 'from-title' })).toBe('from-title')
    expect(readAccessJwt({ [JWT_HEADER]: ['single'] })).toBe('single')
    expect(readAccessJwt({ [JWT_HEADER]: ['one', 'two'] })).toBeUndefined()
    expect(readAccessJwt({})).toBeUndefined()
  })
})
