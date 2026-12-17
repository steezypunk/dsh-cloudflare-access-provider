import { describe, expect, it } from 'vitest'
import {
  ENV_AUDIENCES,
  ENV_TEAM_DOMAIN,
  isCloudflareConfigured,
  issuerOf,
  jwksUrlOf,
  resolveConfig,
} from '../src/config.ts'

describe('config resolution', () => {
  it('normalizes the team domain to an origin and trims audiences', () => {
    const config = resolveConfig({
      cloudflare: {
        teamDomain: 'example.cloudflareaccess.com/some/path',
        audiences: [' one ', '', 'two'],
      },
    }, {})
    expect(config.teamDomain).toBe('https://example.cloudflareaccess.com')
    expect(config.audiences).toEqual(['one', 'two'])
    expect(config.envLocked).toEqual({ teamDomain: false, audiences: false })
    expect(isCloudflareConfigured(config)).toBe(true)
    expect(issuerOf(config)).toBe('https://example.cloudflareaccess.com')
    expect(jwksUrlOf(config)).toBe('https://example.cloudflareaccess.com/cdn-cgi/access/certs')
  })

  it('lets environment variables override and lock cordis config', () => {
    const config = resolveConfig({
      cloudflare: {
        teamDomain: 'https://ignored.example',
        audiences: ['ignored'],
      },
    }, {
      [ENV_TEAM_DOMAIN]: 'https://env.example',
      [ENV_AUDIENCES]: 'aud-a, aud-b',
    })
    expect(config.teamDomain).toBe('https://env.example')
    expect(config.audiences).toEqual(['aud-a', 'aud-b'])
    expect(config.envLocked).toEqual({ teamDomain: true, audiences: true })
  })

  it('locks an empty env var to an unconfigured provider', () => {
    const config = resolveConfig({
      cloudflare: { teamDomain: 'https://ignored.example', audiences: ['ignored'] },
    }, {
      [ENV_TEAM_DOMAIN]: '',
      [ENV_AUDIENCES]: '',
    })
    expect(config.teamDomain).toBeNull()
    expect(config.audiences).toEqual([])
    expect(isCloudflareConfigured(config)).toBe(false)
    expect(jwksUrlOf(config)).toBeNull()
  })

  it('rejects an invalid team domain', () => {
    expect(() => resolveConfig({ cloudflare: { teamDomain: 'http://[bad' } }, {}))
      .toThrow(/valid URL/)
    expect(() => resolveConfig({ cloudflare: { teamDomain: 'ftp://example.com' } }, {}))
      .toThrow(/valid URL/)
  })
})
