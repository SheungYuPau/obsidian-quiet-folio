# Contributor navigation

- Read the [English](README.md) or [Chinese](README.zh-CN.md) README before changing behavior. The package ID and compatibility come from `manifest.json` and `versions.json`.
- Start at `src/main.ts` for the public Obsidian view, commands and event cleanup. `store.ts` owns vault writes and conflict checks. Keep the pure format code separate. `text.ts`, `html.ts` and `office.ts` own fidelity decisions. `archives.ts` coordinates ZIP, TAR and the optional worker. `safety.ts` owns limits and path rules.
- Treat all documents as untrusted. Keep runtime traffic at zero. No Node, Electron, shell tools, automatic downloads, global view patches or writes on preview. Use only isolated temporary vaults and synthetic data in tests. Never read, edit or commit a real user's vault, settings, device IDs, tokens or private logs.
- Run the README command block. Update the machine-readable limits and platform tables with `node scripts/contract.mjs --update` only after reviewing the changes. Add regression cases for all write, decoding and path changes.
- Do not hand-edit `vendor/decoder.wasm` or generated bundles. Rebuild from pinned sources per [BUILD](docs/BUILD.md), verify the digest, and review the narrow 7z adapter when upgrading. Update licenses with each dependency change.
- Keep simulated and real-client outcomes separate. A green CI run never signs off Android or Windows. Publication requires a maintainer to verify the exact ZIP and digest. CI must remain read-only.
