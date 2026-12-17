# AGENTS.md

本仓库是 DeepSeek Harness 的 out-of-tree **Profile Bundle + Web Client** 插件，不是 DSH 本体，也不是独立 IdP。

## DeepSeek Harness plugin development

Before changing plugin code, read https://dsh.pub/develop-plugin.md completely. Follow the pinned
runtime contract and verification boundaries there; this repository's own security, testing, and
release rules remain authoritative.

## 必须保持的约束

- 目标 DSH 版本是 `0.3.0-rc.3` 起（peers `@deepseek-ai/dsh-client-connection` `^0.3.0-rc.3`、`@deepseek-ai/cordis` `~4.2.1`）。不再兼容 0.2.x。
- 身份仍在 Cloudflare Access。本插件只在 Origin 再验证 `Cf-Access-Jwt-Assertion`。
- Host 通过 `ctx.connection.authentication.register(provider)` 注册认证 Provider，`export const inject = ['connection', 'connection.authentication']`。不要包装 `webServer.register` / `connection.admit` / `requestRejection`。
- Provider 用 `ctx.connection.createPeer({ principal: { kind: 'owner' } })` 创建共享 owner Peer，并在 JWT 有效时同步返回它。JWT 缺失或无效返回 `undefined`，让 DSH Token Provider 处理（loopback 仍走官方 token/Cookie）。JWKS 不可用时抛出错误，使无其他 Provider 成功时返回 503。
- `authenticate(request)` 是同步接口。不得返回 Promise。JWKS 必须在启动时预取并缓存，用 `node:crypto` 同步验签，后台定时刷新；刷新失败保留旧 key。未知 `kid` 时后台刷新（带 cooldown）。
- Host/Origin/`trustedHosts` 来源策略由 DSH Connection 统一执行。不要伪造 loopback Host，不要自己实现来源栅栏。
- Server 是唯一授权裁决者。Client 只做 `connection.isLoopback` 的 capability enablement，不读 Cookie、不验 JWT。`dsh.client.immediately` 必须为 `true`，`dsh.client.inject` 必须包含 `@deepseek-ai/dsh-client-connection`。
- 不 import DSH 内部模块。运行时零第三方依赖。
- 日志只记录原因类别，不得记录 token、`Cf-Access-Jwt-Assertion`、Cookie、凭据。
- unload 必须可逆：Provider 注册与 Peer 归插件 ctx 生命周期管理；刷新定时器用 `ctx.effect` 清理；Client 恢复 `connection.isLoopback`。

## 交付形态

- Host：`exports["."]` → `lib/index.js`，`inject = ['connection', 'connection.authentication']`。
- Client：`exports["./client"]` → 预构建的 `lib/client.js`（`window.__ModuleLoader__.load` factory）。
- Bundle：`dsh.bundle.patch` → `cordis.patch.yml`，行 `name` 必须等于 npm 包名 `dsh-cloudflare-access`。
- Git / 社区安装依赖已提交的 `lib/`，不要把运行时产物重新 gitignore 掉。

## 验证

```sh
pnpm test
pnpm typecheck
pnpm build
pnpm pack:check
```

兼容性矩阵只写实测过的 DSH 版本。当前 target 是 `0.3.0-rc.3`（已对照该 tag 的源码扩展点和 npm 包类型；本仓库 CI 不启动 DSH 进程）。
