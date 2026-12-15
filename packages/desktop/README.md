# yes-chef desktop

[Electron](src/main.ts) starts Core in the main process. The window uses the same local HTTP API as the browser. The desktop host handles notifications and [profile encryption](src/secret-box.ts). If OS encryption is unavailable at startup, the app warns you and stores secrets in plain text.

## Development

Complete [local setup](../../AGENT.md#local-development), then stop `pnpm dev` and quit any installed instance. Run one command per terminal from the repository root. Electron starts its own engine.

```sh
pnpm --filter @yes-chef/view dev
YES_CHEF_HOME="$(mktemp -d)" pnpm --filter @yes-chef/desktop dev
```

## Smoke test

Run these commands from the repository root on Apple silicon. For Intel Macs, use `--x64` and `release/mac/`.

```sh
pnpm build:desktop
cd packages/desktop
YES_CHEF_HOME="$(mktemp -d)" pnpm exec electron dist/main.js --smoke
pnpm run pack --arm64
YES_CHEF_HOME="$(mktemp -d)" "release/mac-arm64/Yes Chef.app/Contents/MacOS/Yes Chef" --smoke
```

[`SMOKE OK`](src/smoke.ts) covers the local API, HTML, built-in tools, and CLI. The check uses an empty data directory and skips real agents and Telegram. The startup release check can contact GitHub.

## Packaging

- [The build script](scripts/build.ts) bundles Core and the Claude Agent SDK. Users install the agent CLIs separately.
- [Electron Builder](electron-builder.ts) copies the web UI, CLI, `chef-core`, and [license notices](../../THIRD_PARTY_NOTICES.md). The CLI launcher needs Electron's `RunAsNode` fuse.
- From the repository root, `pnpm --filter @yes-chef/desktop run dist` creates installers under `packages/desktop/release/`. Neither `pack` nor `dist` publishes a release.
- macOS builds are ad-hoc signed, without an Apple certificate or notarization. Windows builds are unsigned. If your OS blocks a downloaded app, verify its source and integrity before [opening it](../../README.md#quick-start). You can build from reviewed source instead.
