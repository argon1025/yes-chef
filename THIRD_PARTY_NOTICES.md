# Third-party notices

The MIT license for yes-chef leaves third-party licenses and trademark terms unchanged.

## Desktop app

Look in `Contents/Resources/` inside the macOS app bundle or `resources/` in the Windows installation directory.

| File                                             | Contents                                                      |
| ------------------------------------------------ | ------------------------------------------------------------- |
| `LICENSE.yes-chef.txt`                           | yes-chef and its built-in plugin                              |
| `LICENSES.main.txt`                              | Packages bundled with the engine and the desktop main process |
| `view/LICENSES.view.md`                          | Packages bundled with the web UI, including Lucide icons      |
| `LICENSE.electron.txt`, `LICENSES.chromium.html` | Electron and Chromium                                         |

yes-chef distributes elkjs, a dependency of Mermaid, under the [Eclipse Public License 2.0](https://www.eclipse.org/legal/epl-2.0/). The corresponding source code is available from [elkjs 0.12.2](https://github.com/kieler/elkjs/tree/0.12.2).

The following npm packages omit a standalone license file. The MIT permission notice and warranty disclaimer in `LICENSE.yes-chef.txt` apply to each package with its respective copyright notice below.

- [react-compiler-runtime](https://github.com/facebook/react/blob/main/LICENSE) · Copyright (c) Meta Platforms, Inc. and affiliates.
- [react-remove-scroll-bar](https://github.com/theKashey/react-remove-scroll-bar/blob/7301c160fda44cb8cf2b9fdfde61efad35736196/LICENSE) · Copyright (c) 2025 Anton Korzunov <thekashey@gmail.com>

## Agents and plugins

- The app bundles the Claude Agent SDK, which is subject to [Anthropic’s terms](https://code.claude.com/docs/en/agent-sdk/overview#license).
- Users install the Claude Code and Codex executables separately. The terms of each account govern authentication and usage.
- For a marketplace plugin's license, check its repository and `package.json`.
