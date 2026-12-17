/** Cloudflare Access provider configuration. */
export interface CordisConfig {
  cloudflare?: {
    teamDomain?: string | null
    audiences?: readonly string[] | string
  }
}

/** Keys locked because the corresponding environment variable exists. */
export interface EnvLockedKeys {
  teamDomain: boolean
  audiences: boolean
}

/** Runtime configuration after Env > Cordis > default merge. */
export interface PluginConfig {
  teamDomain: string | null
  audiences: string[]
  envLocked: EnvLockedKeys
}

export const ENV_TEAM_DOMAIN = 'DSH_CF_ACCESS_TEAM_DOMAIN'
export const ENV_AUDIENCES = 'DSH_CF_ACCESS_AUDIENCES'

function envPresent(env: NodeJS.Dict<string>, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(env, name)
}

function normalizeTeamDomain(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const withScheme = trimmed.includes('://') ? trimmed : `https://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(withScheme)
  } catch {
    throw new Error(`cloudflare.teamDomain is not a valid URL: ${trimmed}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`cloudflare.teamDomain is not a valid URL: ${trimmed}`)
  }
  return parsed.origin
}

function parseAudiences(raw: string | readonly string[] | undefined): string[] {
  if (raw === undefined) return []
  const parts = typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) ? [...raw] : []
  return parts
    .filter((part): part is string => typeof part === 'string')
    .map(part => part.trim())
    .filter(part => part.length > 0)
}

/**
 * Merge environment variables, Cordis config, and defaults.
 * An env var that exists (including empty string) locks that field.
 */
export function resolveConfig(
  cordis: CordisConfig | undefined = {},
  env: NodeJS.Dict<string> = process.env,
): PluginConfig {
  const teamLocked = envPresent(env, ENV_TEAM_DOMAIN)
  const audiencesLocked = envPresent(env, ENV_AUDIENCES)

  const teamDomain = teamLocked
    ? normalizeTeamDomain(env[ENV_TEAM_DOMAIN])
    : normalizeTeamDomain(cordis.cloudflare?.teamDomain)

  const audiences = audiencesLocked
    ? parseAudiences(env[ENV_AUDIENCES])
    : parseAudiences(cordis.cloudflare?.audiences)

  return {
    teamDomain,
    audiences,
    envLocked: {
      teamDomain: teamLocked,
      audiences: audiencesLocked,
    },
  }
}

/** Whether Cloudflare Access JWTs can be authenticated (fail closed when false). */
export function isCloudflareConfigured(config: PluginConfig): boolean {
  return config.teamDomain !== null && config.audiences.length > 0
}

/** JWT issuer equals the configured team domain. */
export function issuerOf(config: PluginConfig): string | null {
  return config.teamDomain
}

/** JWKS URL derived from the team domain. */
export function jwksUrlOf(config: PluginConfig): string | null {
  if (config.teamDomain === null) return null
  return `${config.teamDomain}/cdn-cgi/access/certs`
}
