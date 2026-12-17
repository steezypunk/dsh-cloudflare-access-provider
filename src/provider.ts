import {
  isCloudflareConfigured,
  issuerOf,
  resolveConfig,
  type CordisConfig,
  type PluginConfig,
} from './config.ts'
import {
  JWKS_REFRESH_INTERVAL_MS,
  createJwtVerifier,
  readAccessJwt,
  type JwtVerifier,
} from './jwt.ts'
import type { JwtFailureReason, PluginLogger } from './types.ts'

/** Stable Cordis plugin name. */
export const name = 'cloudflare-access'

/** Connection creates Peers; ConnectionAuthentication owns credential verifiers. */
export const inject = ['connection', 'connection.authentication']

export interface ConnectionTrustRequestLike {
  readonly headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>>
  readonly method?: string | undefined
  readonly url?: string | undefined
  readonly signal?: AbortSignal | undefined
  readonly socket?: { readonly destroyed: boolean } | undefined
}

export interface PeerScopeLike {
  readonly id: string
  readonly principal: { readonly kind: 'owner' }
  readonly interactions: 'answer' | 'none'
  readonly signal: AbortSignal
  dispose(): Promise<void>
}

export interface AuthenticationProviderLike {
  authenticate(request: ConnectionTrustRequestLike): PeerScopeLike | undefined
}

export interface AuthenticationRegistryLike {
  register(provider: AuthenticationProviderLike): () => Promise<void>
}

export interface ConnectionLike {
  readonly authentication: AuthenticationRegistryLike
  createPeer(options: {
    readonly principal: { readonly kind: 'owner' }
    readonly interactions?: 'answer' | 'none'
  }): PeerScopeLike
}

export interface PluginContextLike {
  readonly connection: ConnectionLike
  readonly logger?: PluginLogger
  effect(callback: () => (() => void) | Promise<void>, name?: string): void
  get?(name: string): unknown
}

export interface ProviderDeps {
  readonly config: PluginConfig
  readonly verifier: JwtVerifier
  readonly logger?: PluginLogger
}

const noopLogger: PluginLogger = { info() {}, warn() {} }

const LOGGABLE_REASONS = new Set<JwtFailureReason>([
  'expired',
  'invalid_signature',
  'issuer_mismatch',
  'audience_mismatch',
  'jwks_unavailable',
  'unconfigured',
  'malformed',
])

function logReason(reason: JwtFailureReason | null): string {
  return reason !== null && LOGGABLE_REASONS.has(reason) ? reason : 'malformed'
}

function logBoot(logger: PluginLogger, input: {
  configured: boolean
  audienceCount: number
  issuer: string | null
}): void {
  logger.info('plugin initialized')
  if (input.configured && input.issuer !== null) {
    logger.info(`Cloudflare issuer configured (${input.issuer})`)
  } else {
    logger.warn('Cloudflare Access is not configured; remote requests will not be authenticated')
  }
  logger.info(`audience count ${String(input.audienceCount)}`)
}

function logDenied(logger: PluginLogger, method: string | undefined, reason: JwtFailureReason | null): void {
  logger.warn(`Access JWT rejected method=${method ?? '(unknown)'} reason=${logReason(reason)}`)
}

/** Register the Cloudflare Access credential provider and its owner Peer. */
export function registerProvider(ctx: PluginContextLike, deps: ProviderDeps): void {
  const { config, verifier } = deps
  const logger = deps.logger ?? ctx.logger ?? noopLogger
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })

  ctx.connection.authentication.register({
    authenticate(request) {
      const token = readAccessJwt(request.headers)
      if (token === undefined) return undefined
      if (!isCloudflareConfigured(config)) return undefined
      const result = verifier.verify(token)
      if (result.outcome === 'valid') return peer
      if (result.outcome === 'invalid') {
        if (result.reason === 'jwks_unavailable') {
          throw new Error('cloudflare access verification unavailable')
        }
        if (result.reason !== 'unconfigured') {
          logDenied(logger, request.method, result.reason)
        }
      }
      return undefined
    },
  })
}

/** Mount the Cloudflare Access provider beside Connection and ConnectionAuthentication. */
export function apply(ctx: PluginContextLike, config?: CordisConfig): void {
  const resolved = resolveConfig(config, process.env)
  const logger = ctx.logger ?? noopLogger
  logBoot(logger, {
    configured: isCloudflareConfigured(resolved),
    audienceCount: resolved.audiences.length,
    issuer: issuerOf(resolved),
  })
  const verifier = createJwtVerifier(resolved, { logger })
  ctx.effect(() => {
    void verifier.refresh()
    const timer = setInterval(() => {
      void verifier.refresh()
    }, JWKS_REFRESH_INTERVAL_MS)
    if (typeof timer.unref === 'function') timer.unref()
    return () => { clearInterval(timer) }
  }, 'cloudflare-access: JWKS refresh')
  registerProvider(ctx, { config: resolved, verifier, logger })
}
