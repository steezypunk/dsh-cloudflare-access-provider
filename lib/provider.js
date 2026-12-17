import { isCloudflareConfigured, issuerOf, resolveConfig, } from "./config.js";
import { JWKS_REFRESH_INTERVAL_MS, createJwtVerifier, readAccessJwt, } from "./jwt.js";
/** Stable Cordis plugin name. */
export const name = 'cloudflare-access';
/** Connection creates Peers; ConnectionAuthentication owns credential verifiers. */
export const inject = ['connection', 'connection.authentication'];
const noopLogger = { info() { }, warn() { } };
const LOGGABLE_REASONS = new Set([
    'expired',
    'invalid_signature',
    'issuer_mismatch',
    'audience_mismatch',
    'jwks_unavailable',
    'unconfigured',
    'malformed',
]);
function logReason(reason) {
    return reason !== null && LOGGABLE_REASONS.has(reason) ? reason : 'malformed';
}
function logBoot(logger, input) {
    logger.info('plugin initialized');
    if (input.configured && input.issuer !== null) {
        logger.info(`Cloudflare issuer configured (${input.issuer})`);
    }
    else {
        logger.warn('Cloudflare Access is not configured; remote requests will not be authenticated');
    }
    logger.info(`audience count ${String(input.audienceCount)}`);
}
function logDenied(logger, method, reason) {
    logger.warn(`Access JWT rejected method=${method ?? '(unknown)'} reason=${logReason(reason)}`);
}
/** Register the Cloudflare Access credential provider and its owner Peer. */
export function registerProvider(ctx, deps) {
    const { config, verifier } = deps;
    const logger = deps.logger ?? ctx.logger ?? noopLogger;
    const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } });
    ctx.connection.authentication.register({
        authenticate(request) {
            const token = readAccessJwt(request.headers);
            if (token === undefined)
                return undefined;
            if (!isCloudflareConfigured(config))
                return undefined;
            const result = verifier.verify(token);
            if (result.outcome === 'valid')
                return peer;
            if (result.outcome === 'invalid') {
                if (result.reason === 'jwks_unavailable') {
                    throw new Error('cloudflare access verification unavailable');
                }
                if (result.reason !== 'unconfigured') {
                    logDenied(logger, request.method, result.reason);
                }
            }
            return undefined;
        },
    });
}
/** Mount the Cloudflare Access provider beside Connection and ConnectionAuthentication. */
export function apply(ctx, config) {
    const resolved = resolveConfig(config, process.env);
    const logger = ctx.logger ?? noopLogger;
    logBoot(logger, {
        configured: isCloudflareConfigured(resolved),
        audienceCount: resolved.audiences.length,
        issuer: issuerOf(resolved),
    });
    const verifier = createJwtVerifier(resolved, { logger });
    ctx.effect(() => {
        void verifier.refresh();
        const timer = setInterval(() => {
            void verifier.refresh();
        }, JWKS_REFRESH_INTERVAL_MS);
        if (typeof timer.unref === 'function')
            timer.unref();
        return () => { clearInterval(timer); };
    }, 'cloudflare-access: JWKS refresh');
    registerProvider(ctx, { config: resolved, verifier, logger });
}
//# sourceMappingURL=provider.js.map