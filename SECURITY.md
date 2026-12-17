# Security Policy

## This plugin does not replace Cloudflare Access

`dsh-cloudflare-access` registers a DSH 0.3 authentication provider that verifies `Cf-Access-Jwt-Assertion` at the DeepSeek Harness Origin and returns an owner Peer when the JWT is valid. It is an additional authentication layer, not an IdP.

Recommended deployment:

```text
Internet
   |
   v
Cloudflare Access
   |
   v
Cloudflare Proxy
   |
   v
Origin Network Controls
   |
   v
Reverse Proxy
   |
   v
DeepSeek Harness
   |
   v
dsh-cloudflare-access
```

- Keep the Origin reachable only from Cloudflare or an equivalent trusted ingress.
- Keep DSH `--trusted-host` and Connection's Host/Origin source checks enabled.
- Do not expose the DSH Origin to the public internet merely because this plugin is installed.
- A valid Access JWT never authorizes an arbitrary Host or Origin.
- On a trusted remote host, a valid Access JWT authenticates the request through the Connection authentication provider. Loopback without a JWT still requires DSH's official Token URL.

## Token handling

- Only `Cf-Access-Jwt-Assertion` is trusted.
- Cookies are not used as Origin identity.
- Logs never contain JWTs, assertion headers, cookies, credentials, or API keys.
- JWKS responses are fetched only from the configured team domain's `/cdn-cgi/access/certs`.

## Reporting

If you believe you have found a vulnerability, open a private security advisory on [steezypunk/dsh-cloudflare-access-provider](https://github.com/steezypunk/dsh-cloudflare-access-provider/security/advisories/new). Do not file a public issue with a working exploit.
