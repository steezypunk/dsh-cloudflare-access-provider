/** JWT failure categories safe to log. */
export type JwtFailureReason = 'missing_token' | 'malformed' | 'expired' | 'invalid_signature' | 'issuer_mismatch' | 'audience_mismatch' | 'jwks_unavailable' | 'unconfigured';
export type JwtOutcome = 'valid' | 'missing' | 'invalid';
export interface JwtVerification {
    outcome: JwtOutcome;
    reason: JwtFailureReason | null;
    audienceMatched: string | null;
}
export interface PluginLogger {
    info(message: string): void;
    warn(message: string, error?: unknown): void;
}
//# sourceMappingURL=types.d.ts.map