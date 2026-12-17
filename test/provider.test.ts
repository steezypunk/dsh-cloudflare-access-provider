import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PluginConfig } from '../src/config.ts'
import {
  apply,
  inject,
  name,
  registerProvider,
  type AuthenticationProviderLike,
  type PeerScopeLike,
  type PluginContextLike,
} from '../src/provider.ts'
import type { JwtVerifier } from '../src/jwt.ts'
import {
  AUDIENCE,
  TEAM_DOMAIN,
  jwks,
  liveClaims,
  rsaKey,
  signJwt,
  validClaims,
} from './jwt-fixture.ts'

function configured(): PluginConfig {
  return {
    teamDomain: TEAM_DOMAIN,
    audiences: [AUDIENCE],
    envLocked: { teamDomain: false, audiences: false },
  }
}

function createFakeContext() {
  const providers: AuthenticationProviderLike[] = []
  const peers: PeerScopeLike[] = []
  const disposers: Array<() => Promise<void> | void> = []
  const logs: string[] = []
  const connection = {
    authentication: {
      register(provider: AuthenticationProviderLike) {
        providers.push(provider)
        return async () => {
          const index = providers.indexOf(provider)
          if (index >= 0) providers.splice(index, 1)
        }
      },
    },
    createPeer(options: { principal: { kind: 'owner' }; interactions?: 'answer' | 'none' }): PeerScopeLike {
      const peer: PeerScopeLike = {
        id: `peer-${String(peers.length + 1)}`,
        principal: options.principal,
        interactions: options.interactions ?? 'answer',
        signal: new AbortController().signal,
        async dispose() {},
      }
      peers.push(peer)
      return peer
    },
  }
  const ctx: PluginContextLike = {
    connection,
    logger: {
      info(message) { logs.push(`info: ${message}`) },
      warn(message) { logs.push(`warn: ${message}`) },
    },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    get(service) {
      return service === 'connection' ? connection : undefined
    },
  }
  return { ctx, providers, peers, disposers, logs }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Cloudflare Access authentication provider', () => {
  const rsa = rsaKey()

  it('declares the Connection provider injections and plugin name', () => {
    expect(name).toBe('cloudflare-access')
    expect(inject).toEqual(['connection', 'connection.authentication'])
  })

  it('creates an owner peer and registers a provider that accepts a valid JWT', () => {
    const fake = createFakeContext()
    const verifier: JwtVerifier = {
      verify: vi.fn(() => ({ outcome: 'valid' as const, reason: null, audienceMatched: AUDIENCE })),
      refresh: async () => {},
    }
    registerProvider(fake.ctx, { config: configured(), verifier })
    expect(fake.peers).toHaveLength(1)
    expect(fake.peers[0]?.principal).toEqual({ kind: 'owner' })
    expect(fake.providers).toHaveLength(1)
    const provider = fake.providers[0]!
    const request = { headers: { 'cf-access-jwt-assertion': 'token' }, method: 'POST' }
    expect(provider.authenticate(request)).toBe(fake.peers[0])
  })

  it('falls through when the assertion header is absent or the provider is unconfigured', () => {
    const fake = createFakeContext()
    const verify = vi.fn(() => ({ outcome: 'valid' as const, reason: null, audienceMatched: AUDIENCE }))
    registerProvider(fake.ctx, { config: configured(), verifier: { verify, refresh: async () => {} } })
    const provider = fake.providers[0]!
    expect(provider.authenticate({ headers: {} })).toBeUndefined()
    expect(verify).not.toHaveBeenCalled()

    const unconfigured = createFakeContext()
    registerProvider(unconfigured.ctx, {
      config: { teamDomain: null, audiences: [], envLocked: { teamDomain: false, audiences: false } },
      verifier: { verify, refresh: async () => {} },
    })
    expect(unconfigured.providers[0]!.authenticate({ headers: { 'cf-access-jwt-assertion': 'token' } }))
      .toBeUndefined()
    expect(verify).not.toHaveBeenCalled()
  })

  it('returns undefined and logs only the category for an invalid JWT', () => {
    const fake = createFakeContext()
    const token = signJwt(rsa, validClaims({ iss: 'https://other.example' }))
    const verifier = {
      verify: () => ({ outcome: 'invalid' as const, reason: 'issuer_mismatch' as const, audienceMatched: null }),
      refresh: async () => {},
    }
    registerProvider(fake.ctx, { config: configured(), verifier })
    expect(fake.providers[0]!.authenticate({ headers: { 'cf-access-jwt-assertion': token }, method: 'GET' }))
      .toBeUndefined()
    expect(fake.logs).toContain('warn: Access JWT rejected method=GET reason=issuer_mismatch')
    expect(fake.logs.join('\n')).not.toContain(token)
  })

  it('throws when JWKS verification is unavailable so no other provider success means 503', () => {
    const fake = createFakeContext()
    registerProvider(fake.ctx, {
      config: configured(),
      verifier: {
        verify: () => ({ outcome: 'invalid', reason: 'jwks_unavailable', audienceMatched: null }),
        refresh: async () => {},
      },
    })
    expect(() => fake.providers[0]!.authenticate({
      headers: { 'cf-access-jwt-assertion': 'token' },
    })).toThrow(/verification unavailable/)
  })

  it('mounts with a prefetched JWKS and stops its refresh timer on unload', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(jwks(rsa)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const fake = createFakeContext()
    apply(fake.ctx, {
      cloudflare: { teamDomain: TEAM_DOMAIN, audiences: [AUDIENCE] },
    })
    expect(fake.peers).toHaveLength(1)
    expect(fake.providers).toHaveLength(1)
    expect(fake.disposers).toHaveLength(1)
    expect(fake.logs).toContain(`info: Cloudflare issuer configured (${TEAM_DOMAIN})`)
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalled() })
    await vi.waitFor(() => {
      const token = signJwt(rsa, liveClaims())
      expect(fake.providers[0]!.authenticate({ headers: { 'cf-access-jwt-assertion': token } }))
        .toBe(fake.peers[0])
    })
    await fake.disposers[0]!()
  })

  it('starts unconfigured without failing activation', () => {
    const fake = createFakeContext()
    const saved = {
      team: process.env.DSH_CF_ACCESS_TEAM_DOMAIN,
      aud: process.env.DSH_CF_ACCESS_AUDIENCES,
    }
    delete process.env.DSH_CF_ACCESS_TEAM_DOMAIN
    delete process.env.DSH_CF_ACCESS_AUDIENCES
    try {
      apply(fake.ctx, {})
      expect(fake.logs).toContain('warn: Cloudflare Access is not configured; remote requests will not be authenticated')
      expect(fake.peers).toHaveLength(1)
    } finally {
      if (saved.team === undefined) delete process.env.DSH_CF_ACCESS_TEAM_DOMAIN
      else process.env.DSH_CF_ACCESS_TEAM_DOMAIN = saved.team
      if (saved.aud === undefined) delete process.env.DSH_CF_ACCESS_AUDIENCES
      else process.env.DSH_CF_ACCESS_AUDIENCES = saved.aud
    }
  })
})
