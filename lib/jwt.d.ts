import { type PluginConfig } from './config.ts';
import type { JwtVerification, PluginLogger } from './types.ts';
export type { JwtFailureReason, JwtVerification } from './types.ts';
export declare const JWT_HEADER = "cf-access-jwt-assertion";
/** Seconds of clock skew accepted for exp/nbf. Origin clocks can lag Cloudflare. */
export declare const CLOCK_TOLERANCE_SECONDS = 30;
/** Periodic JWKS refresh interval. */
export declare const JWKS_REFRESH_INTERVAL_MS: number;
/** Minimum wait before retrying after an unknown key id or failed load. */
export declare const UNKNOWN_KID_REFRESH_COOLDOWN_MS: number;
/** Upper bound for one JWKS fetch. */
export declare const JWKS_TIMEOUT_MS = 5000;
export interface JwtVerifierOptions {
    /** Test seam: replace the global fetch used for JWKS refreshes. */
    fetch?: typeof fetch;
    /** Test seam: clock in milliseconds. */
    now?: () => number;
    /** Seconds of exp/nbf clock skew. */
    clockToleranceSeconds?: number;
    /** Minimum wait before retrying a refresh after an unknown key id. */
    unknownKidRefreshCooldownMs?: number;
    /** Upper bound for one JWKS fetch. */
    jwksTimeoutMs?: number;
    /** Test seam: preloaded JWKS document, loaded without a network fetch. */
    initialJwks?: unknown;
    logger?: PluginLogger;
}
export interface JwtVerifier {
    verify(token: string): JwtVerification;
    refresh(): Promise<void>;
}
export declare function readAccessJwt(headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>>): string | undefined;
/** Create a verifier that validates Cloudflare Access JWTs synchronously against cached JWKS. */
export declare function createJwtVerifier(config: PluginConfig, options?: JwtVerifierOptions): JwtVerifier;
//# sourceMappingURL=jwt.d.ts.map