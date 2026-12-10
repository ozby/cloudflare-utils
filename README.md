# cloudflare

Cloudflare package workspace for Ozby projects.

## Packages

- `@ozby/wrangler-sync` — sync Pulumi stack outputs into Wrangler TOML/JSONC binding IDs and custom-domain routes.
- `@ozby/cloudflare` — Worker-native helpers for contact forms, Cloudflare Email Sending, Turnstile validation, preview Wrangler config, and deploy plans.

## Install from GitHub Packages

Add to `.npmrc`:

```ini
@ozby:registry=https://npm.pkg.github.com
```

Then install only the package you need:

```sh
bun add @ozby/cloudflare
bun add @ozby/wrangler-sync
```

## Development

```sh
bun install
bun run typecheck
bun run test
bun run build
bun run release:check
```

Releases are managed by Changesets from the workspace root.
