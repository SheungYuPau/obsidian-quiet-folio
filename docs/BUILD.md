# Reproducing Quiet Folio 1.1.1

Use a clean checkout with LF line endings. This project needs no credentials. It does not use an existing Obsidian vault to build or test.

## Standard build

Use Node.js 24, npm and Python 3.10 or newer with the standard library including lzma and zlib. Python must be accessible as `python3` on Linux and `python` on Windows. The pre-release build used Node.js 24.19.0, npm 11.9.0 and Python 3.12.14 on Linux x86_64. Keep the lockfile intact. Dependencies need the npm registry on the first install, or use `--offline` with a populated cache. Keep optional dependencies enabled so esbuild can select the correct platform binary.

Run these commands at the repository root.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm run format:check
node scripts/contract.mjs
npm run build
npm test
npm run package
npm run verify
node scripts/smoke-install.mjs
```

The build compiles `src/worker.ts` and embeds it in the CommonJS entry `src/main.ts` with esbuild. Obsidian provides the sole runtime module, `obsidian`. The project does not redistribute the host application. All tests generate synthetic inputs inside `.test/`. Test runs may leave multiple temporary vaults there. They can be removed after review.

`dist/quiet-folio-1.1.1.zip` contains a single `quiet-folio/` folder with `manifest.json`, `main.js`, `styles.css`, `LICENSE` and `THIRD_PARTY_NOTICES.txt`. The matching `.zip.sha256` lists its SHA-256. The packaging script fixes member order, timestamps, permissions and compression settings. It compares the entire archive against a fresh reconstruction. A second checker using Python zipfile verifies names, member order, bytes, CRCs, manifest and file modes. The smoke test re-verifies the ZIP, extracts it to a fresh temporary vault and exercises its entry across separate processes.

To compare two independently built archives, run `sha256sum dist/quiet-folio-1.1.1.zip` on Linux or `Get-FileHash -Algorithm SHA256 dist/quiet-folio-1.1.1.zip` in PowerShell. Compare against an independently obtained digest for the release being installed.

## Optional offline browser checks

Use a disposable development environment with [Playwright for Python](https://playwright.dev/python/) and Chromium. Playwright 1.62.0 and Chromium 154.0.8037.57 were used for the pre-release run. Installing these tools can use the network. The subsequent exercise loads local JavaScript and synthetic inputs with browser networking disabled. It uses the actual bundle and a simulated Obsidian API. Run after the standard build.

```sh
python3 -m pip install playwright==1.62.0
python3 -m playwright install chromium
python3 tests/browser.py
python3 tests/reader-ui.py
```

A local browser executable can be passed via `--chrome`. To check bytes from a freshly extracted test package, provide `--installed PATH_TO_EXTRACTED_QUIET_FOLIO_FOLDER`. `--out` selects a new, private test directory. For the main regression run the default is `.test/browser/`. Read `report.json` there for the bundle digest, assertions, viewport dimensions, timings and screenshots. Do not publish the generated scripts, harness or scratch vault.

The reader run produces `.test/reader/reader.json`. It uses synthetic text in a real browser plus a simulated host. Playwright fulfils mock localhost responses inside an offline context without starting a server. The default file-picker case creates a temporary 9 MiB sparse file with text at its edges. Pass `--sparse` **only on a local filesystem that supports sparse files** to check offsets past 4 GiB using a 5 GiB logical file. Both variants leave a binary gap. Neither represents a complete text of that size.

To generate the optional native acceptance pack, choose a new path. To compare an original 1.0.0 bundle with the same near-limit fixtures, point `--baseline` at the older extracted plugin directory. Keep the old installation separate.

```sh
python3 tests/read_samples.py .test/samples.zip
python3 tests/reader-ui.py --sample-zip .test/samples.zip --out .test/reader-pack
python3 tests/reader-ui.py --baseline --installed PATH_TO_1_0_0_FOLDER --out .test/baseline
```

The reader script first compares the supplied sample ZIP with the exact synthetic inputs it can regenerate, then exercises the installed plugin's ZIP and file-opening actions. Keep real vaults out of these tests.

After fetching the pinned upstream source as described below, `python3 tests/browser.py --libarchive .test/wasi/libarchive-3.8.11` includes extra synthetic RAR5 and 7z fixtures. The test reads only the named reference archives and compares each extracted file against regenerated data. See the [RAR5 test definitions](https://github.com/libarchive/libarchive/blob/v3.8.11/libarchive/test/test_read_format_rar5.c) and [7z test definitions](https://github.com/libarchive/libarchive/blob/v3.8.11/libarchive/test/test_read_format_7zip.c). These upstream fixtures are not distributed here.

## Rebuilding the optional decoder

Normal builds use the checked-in `vendor/decoder.wasm`. `scripts/build.mjs` verifies its SHA-256 and its limited table of host imports. The decoder digest, unchanged since 1.0.0, is `19d036947a119703389716ec7b6476473a3758431479204beb493d66ecfb6898`.

To reproduce it, use a fresh checkout on x86_64 Linux with bash, curl, tar, xz, make, sha256sum, standard build utilities and Node.js. Start with a new, empty build directory and a path without spaces. Allow room for the extracted compiler. The first step downloads public release tarballs if absent, verifies fixed SHA-256 values and installs static libraries under the scratch directory only. No sudo or system package installation is needed by the two scripts.

```sh
mkdir -p .test/wasi
bash scripts/prepare-wasm.sh .test/wasi
bash scripts/link-wasm.sh .test/wasi
sha256sum vendor/decoder.wasm
npm run build
npm test
```

Pinned inputs are [wasi-sdk 35](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-35), [libarchive 3.8.11](https://github.com/libarchive/libarchive/releases/tag/v3.8.11), [XZ 5.8.5](https://github.com/tukaani-project/xz/releases/tag/v5.8.5) and [zlib 1.4](https://github.com/madler/zlib/releases/tag/v1.4). Only selected archive readers and decompression support are linked. The WebAssembly reactor uses memory inputs and outputs. No filesystem path, network, system clock, host shell or native extraction function is supplied to this decoder. The maximum linear memory is 96 MiB. This is not a cap on the entire app's memory use.

`scripts/seven.c` includes one pinned upstream translation unit to retrieve per-file CRCs and, when unambiguous, CRCs from one-stream folders. It depends on libarchive internals. Review it against upstream declarations before changing the pin. `src/rar.ts` independently reads RAR checksums. `src/decoder.ts` compares them to the actual decoded bytes. Unknown or unsupported metadata can reject an entire archive. Treat a changed binary as a code change. Review the sources, rebuild twice, refresh notices and update the expected hash only after verification.

## Dependencies, documentation and release

[parse5](https://github.com/inikulin/parse5) parses inactive HTML, [saxes](https://github.com/lddubeau/saxes) parses OOXML and [pako](https://github.com/nodeca/pako) handles bounded Deflate. Precise dependency resolutions and registry integrity values live in [package-lock.json](../package-lock.json). Third-party notices travel with the binary. [MITNC-1.0 with project rider R1](../LICENSE) applies only to covered original project material. Keep the complete license and restrictions when redistributing. Bundled components retain their own permissions and attribution requirements as recorded in [THIRD_PARTY_NOTICES.txt](../THIRD_PARTY_NOTICES.txt).

Use [the official sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin) for manifest and release conventions. Keep `package.json`, its lockfile, `manifest.json`, `versions.json`, changelog and both READMEs aligned. Review `src/safety.ts` and `scripts/contract.mjs`, then regenerate the capability list and platform tables with `node scripts/contract.mjs --update`. Only change a client verification status after obtaining evidence from that client.

The [read-only workflow](../.github/workflows/ci.yml) checks pushes and pull requests. The Actions are pinned by commit and credentials are not persisted. The workflow never uploads a release. A maintainer must verify the exact ZIP, keep its digest and identify unverified platforms when publishing. Source code and the installation package are separate artifacts.

[English README](../README.md) · [中文说明](../README.zh-CN.md) · [Validation](VALIDATION.md)
