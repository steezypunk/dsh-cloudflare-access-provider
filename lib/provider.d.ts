import { type CordisConfig, type PluginConfig } from './config.ts';
import { type JwtVerifier } from './jwt.ts';
import type { PluginLogger } from './types.ts';
/** Stable Cordis plugin name. */
export declare const name = "cloudflare-access";
/** Connection creates Peers; ConnectionAuthentication owns credential verifiers. */
export declare const inject: string[];
export interface ConnectionTrustRequestLike {
    readonly headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>>;
    readonly method?: string | undefined;
    readonly url?: string | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly socket?: {
        readonly destroyed: boolean;
    } | undefined;
}
export interface PeerScopeLike {
    readonly id: string;
    readonly principal: {
        readonly kind: 'owner';
    };
    readonly interactions: 'answer' | 'none';
    readonly signal: AbortSignal;
    dispose(): Promise<void>;
}
export interface AuthenticationProviderLike {
    authenticate(request: ConnectionTrustRequestLike): PeerScopeLike | undefined;
}
export interface AuthenticationRegistryLike {
    register(provider: AuthenticationProviderLike): () => Promise<void>;
}
export interface ConnectionLike {
    readonly authentication: AuthenticationRegistryLike;
    createPeer(options: {
        readonly principal: {
            readonly kind: 'owner';
        };
        readonly interactions?: 'answer' | 'none';
    }): PeerScopeLike;
}
export interface PluginContextLike {
    readonly connection: ConnectionLike;
    readonly logger?: PluginLogger;
    effect(callback: () => (() => void) | Promise<void>, name?: string): void;
    get?(name: string): unknown;
}
export interface ProviderDeps {
    readonly config: PluginConfig;
    readonly verifier: JwtVerifier;
    readonly logger?: PluginLogger;
}
/** Register the Cloudflare Access credential provider and its owner Peer. */
export declare function registerProvider(ctx: PluginContextLike, deps: ProviderDeps): void;
/** Mount the Cloudflare Access provider beside Connection and ConnectionAuthentication. */
export declare function apply(ctx: PluginContextLike, config?: CordisConfig): void;
//# sourceMappingURL=provider.d.ts.map