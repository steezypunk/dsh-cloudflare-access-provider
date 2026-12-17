# Changelog

## 3.0.0

- Reimplement the plugin as a DSH `0.3.0+` authentication provider on `ctx.connection.authentication`. Requires `@deepseek-ai/dsh-client-connection` `^0.3.0-rc.3` and `@deepseek-ai/cordis` `~4.2.1`.
- A valid Cloudflare Access JWT now selects a shared owner Peer for all HTTP and WebSocket requests admitted by DSH Connection. Remove the old webServer register/upgrade/fallback wrappers, admission monkey-patching, privileged method allowlist, `/orchestrator` special case, and `ordinary` auth mode.
- Prefetch and cache Cloudflare JWKS at activation, verify JWTs synchronously with `node:crypto`, refresh every 10 minutes, refresh in the background on unknown `kid`, and keep previous keys when a refresh fails. Drop the `jose` dependency.
- Keep the Web client `connection.isLoopback` capability shim with `dsh.client.immediately: true` so remote Settings enable Host persistence.
- Keep `DSH_CF_ACCESS_TEAM_DOMAIN` and `DSH_CF_ACCESS_AUDIENCES` with environment locking. Remove `DSH_CF_ACCESS_ORDINARY_MODE`.
- Remove the DSH 0.2.x compatibility layer, upstream fork metadata, old openspec/docs, and legacy tests.
