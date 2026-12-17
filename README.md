# dsh-cloudflare-access

Cloudflare Access authentication provider for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 0.3+.

This is a dual-face **Profile Bundle + Web Client** plugin. It does not replace Cloudflare Access or ship a login page, password store, MFA, session table, or Cloudflare API client. Identity stays in Cloudflare Access. The plugin registers an `AuthenticationProvider` with DSH Connection so a valid `Cf-Access-Jwt-Assertion` at the Origin selects an owner Peer for the request.

## Requirements

- DeepSeek Harness **0.3.0** line. Plugin `3.0.x` targets `0.3.0-rc.3` and peers `@deepseek-ai/dsh-client-connection` `^0.3.0-rc.3`, `@deepseek-ai/cordis` `~4.2.1`.
- A DSH **Web** profile behind a Cloudflare Access application.
- The Origin reachable only from Cloudflare Access or an equivalent trusted ingress.

Version `3.0.0` is a rewrite for the DSH 0.3 authentication provider architecture. It removes all DSH 0.2.x support, route wrapping, method allowlists, and monkey-patching.

## Architecture

DSH 0.3 moves credential verification into `ctx.connection.authentication`. Connection owns request-source checks (`Host`, `Origin`, `sec-fetch-site`, `trustedHosts`) and asks registered providers for a live Peer. WebServer uses the selected Peer for both HTTP routes and WebSocket upgrades.

This plugin:

- exports `inject = ['connection', 'connection.authentication']`
- creates one shared owner Peer with `ctx.connection.createPeer({ principal: { kind: 'owner' } })`
- registers `{ authenticate(request) }` and returns that Peer when `Cf-Access-Jwt-Assertion` verifies
- returns `undefined` when the header is absent or invalid, so DSH's built-in Token provider can authenticate loopback or Cookie sessions
- throws when the JWKS cache is unavailable and no verification is possible, so Connection returns 503 if no other provider succeeds

`authenticate()` is synchronous. The plugin prefetches and caches the Cloudflare JWKS, verifies the compact JWT synchronously with `node:crypto` (RSA, RSA-PSS, ECDSA, EdDSA), and refreshes keys in the background every 10 minutes. An unknown `kid` triggers a background refresh with a 30-second cooldown. A failed refresh keeps the previous keys.

The Web client face only flips `connection.isLoopback` to `true` while mounted so remote Settings enable Host persistence. It does not read cookies, verify JWTs, or make authorization decisions. The server remains the authority. `dsh.client.immediately` is `true` so the module is prefetched before Settings reads `remote.$host.isLoopback`.

## Install

```sh
dsh plugin --profile web add dsh-cloudflare-access
```

Or pin a Git commit:

```sh
dsh plugin --profile web add github:steezypunk/dsh-cloudflare-access-provider#<full-40-char-sha>
```

The Git tree ships committed `lib/index.js` and `lib/client.js`, so installation does not need TypeScript or esbuild.

Uninstall:

```sh
dsh plugin --profile web remove dsh-cloudflare-access
```

## Configure

Add the DSH public origin to a Cloudflare Access application and copy its **Audience** (`aud`) and team domain. Forward `Host`, `Origin`, and `Cf-Access-Jwt-Assertion` to DSH. Do not strip the assertion header and do not treat the `CF_Authorization` cookie as Origin identity.

Environment variables take precedence over Cordis config and lock that field:

| Variable | Meaning |
| --- | --- |
| `DSH_CF_ACCESS_TEAM_DOMAIN` | Team domain or issuer, for example `https://example.cloudflareaccess.com` (scheme is optional) |
| `DSH_CF_ACCESS_AUDIENCES` | Comma-separated Access application audiences |

Issuer and JWKS URL are derived after the team domain is normalized to an HTTP(S) origin:

```text
issuer = <origin>
JWKS   = <origin>/cdn-cgi/access/certs
```

Profile overlay config is used when the matching environment variable is unset:

```yaml
cloudflare:
  teamDomain: https://example.cloudflareaccess.com
  audiences:
    - your-access-application-aud
```

Missing team domain or audiences does not prevent startup. The provider stays unconfigured and does not authenticate requests, so remote protected routes are refused unless another provider (such as DSH Token) accepts them.

## Run

Keep DSH's trusted-host fence enabled. `--trusted-host` still feeds the Connection `trustedHosts` list:

```sh
dsh --profile web --trusted-host dsh.example.com
```

systemd example:

```ini
[Service]
Environment=DSH_CF_ACCESS_TEAM_DOMAIN=https://example.cloudflareaccess.com
Environment=DSH_CF_ACCESS_AUDIENCES=your-access-application-aud
ExecStart=/usr/bin/dsh --profile web --trusted-host dsh.example.com
```

The listen address belongs to DSH's `webserver` row. DSH rejects an unspecified address such as `0.0.0.0`; use a concrete interface address and keep the Origin behind Cloudflare.

Confirm the bundle is composed:

```sh
dsh --profile web --dump-config
```

The output should show the `dsh-cloudflare-access` bundle layer and the row `id: cloudflare-access`.

## Security model

A remote request must pass both:

1. DSH Connection's Host/Origin/Fetch-Metadata source fence and configured `trustedHosts`.
2. A valid Cloudflare Access JWT: signature, `iss`, `aud`, `exp`, and optional `nbf`, with 30 seconds of clock skew.

A valid JWT never authorizes an arbitrary Host or Origin. Loopback requests without a valid JWT fall through to DSH's official Token launch-token/Cookie flow, so `SSH tunnel -> localhost -> DSH` keeps working. A valid Access JWT selects an owner Peer, which DSH RemoteAccess treats as the Host owner across HTTP and WebSocket streams.

Keep the Origin reachable only from Cloudflare. Installing this plugin is not a reason to expose DSH directly to the public internet. Logs record only failure categories such as `expired`, `invalid_signature`, or `audience_mismatch`, never token, header, cookie, or credential material.

## Compatibility

| Plugin | DSH | Peers |
| --- | --- | --- |
| `3.0.x` | `0.3.0-rc.3` target, `0.3.x` line | `@deepseek-ai/dsh-client-connection` `^0.3.0-rc.3`, `@deepseek-ai/cordis` `~4.2.1` |

Other DSH releases are not claimed until the matrix is updated after verification.

## Development

```sh
pnpm install
pnpm test
pnpm typecheck
pnpm build
pnpm pack:check
```

`pnpm build` regenerates `lib/index.js`, declarations, and the browser factory `lib/client.js`. Commit `lib/` with source changes; CI checks that it matches a fresh build.

## License

MIT
