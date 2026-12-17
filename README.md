# Quiet Folio · 简阅

[简体中文](README.zh-CN.md) · [Install](#install) · [Try it](#try-it) · [Compatibility](#compatibility)

Open a file in an Obsidian vault, read it offline and decide whether to change it. Quiet Folio is intended for people who keep text files, saved articles, Word documents and archives alongside their notes. The controls are in Simplified Chinese and work with touch or a mouse.

For example, open `walk.html` to read an article with a local photo. Choose **编辑源码** to edit the original HTML. Or open `travel.zip`, select just `资料/观测.txt` and choose **解压所选**. Opening the archive creates no files.

**Before installing** · The same package targets Android and Windows. Neither native client has been verified yet. Try a disposable vault first. DOCX edits are limited to a single simple paragraph per new copy. There is no account, cloud renderer, system decompressor or runtime download.

![Quiet Folio reading a synthetic article with a local landscape illustration](docs/images/html-tablet.png)

*Screenshot of the built plugin in a Chromium touch viewport with a simulated Obsidian host. The outer strip and icons are test substitutes.*

## Install

1. Start with Obsidian **1.8.0 or newer**. Download `quiet-folio-1.0.0.zip` from the release assets or use a verified [local build](#build-and-test). The repository source archive is for development.
2. Close Obsidian. Extract the ZIP once, outside the vault. Copy the complete `quiet-folio` folder into `<vault>/.obsidian/plugins/`. With a custom configuration folder, replace `.obsidian` accordingly.
3. Verify that `<vault>/.obsidian/plugins/quiet-folio/manifest.json` sits directly beside `main.js` and `styles.css`. Keep `LICENSE` and `THIRD_PARTY_NOTICES.txt` together with them.
4. Reopen the vault, review and allow community plugins in **Settings → Community plugins**, then enable **简阅**. On Android, a file manager may need **Show hidden files** and access to the vault directory. Use a location you can manage. On Windows, avoid an extra `quiet-folio/quiet-folio/` nesting level.

## Try it

Use temporary files with no sensitive information.

- **Text** · Create `morning.txt` containing `rain`. Open it from Files or the command palette via **简阅 → 打开库内文件**. Choose **编辑**, replace the text with `sun`, and select **保存并备份**. Reopen the file and check that the sibling `.bak` contains `rain`. **另存副本** writes a separate file with the original extension.
- **HTML** · Put `<h1>Morning</h1><img src="./lake.png">` in `walk.html` beside a small `lake.png`. Reading view should show the heading and image. **查看源码** shows the source read-only. **编辑源码** starts an edit.
- **DOCX** · Open a document with a single, simply formatted paragraph. Choose **编辑段落 → 修改此段**, change the text and choose **另存 DOCX 副本**. Open the new file to continue. The source is untouched. A missing edit button means the document or paragraph did not pass the safety checks.
- **Archives** · Open a ZIP containing two files. Select one, review **新建目录** and tap **解压所选**. The default is a new sibling directory named after the archive. You can enter another vault-relative path using `/`. The parent folder must exist, the final folder must be new, and an existing destination is never merged.

<img src="docs/images/zip-narrow.png" width="300" alt="Archive selection on a narrow touch viewport, with no entries selected">

*Chromium test harness, 360 CSS pixels wide.*

## What is supported

| Group | Reading | Writing |
| --- | --- | --- |
| TXT, JSON/JSONL, YAML/YML, CSV/TSV, XML, TOML/INI, logs and code | Plain source with long files paged | Explicit source edit. No parsing or reformatting of values |
| Other likely text | Choose **打开库内文件** or the file menu **用简阅打开** | Same checks as known text. Suspicious files are refused |
| HTML / HTM | Static article, headings, lists, tables, code and safe raster images | Edit the original source only |
| DOCX | Body paragraphs and table text. Images and complex objects may be represented by placeholders | One simple body paragraph in a separate DOCX. No overwrite |
| ZIP | Directory first. Stored and Deflate entries | Extract checked files or folders only |
| TAR, TAR.GZ, TGZ, single GZIP | Regular files and directories, limited PAX/GNU names | Selective extraction. Gzip is decoded in memory for listing |
| RAR 4/5, 7z | Limited offline decoder, requires WebAssembly, Blob workers and verifiable CRC32 | Selective extraction, subject to method, memory and timeout limits |

The [machine-readable capability list](capabilities.json) includes all predefined extensions and byte limits. Markdown, PDF, media, Canvas and Bases retain their native views. This plugin adds no PDF export. If another handler owns an extension, use **用简阅打开** or the command palette. **查看扩展名接管情况** lists registration conflicts.

### Fidelity and safety

- UTF-8 with or without BOM supports in-place saving after a verified byte-for-byte backup. UTF-16 LE/BE with BOM supports same-encoding copies. Plausible GB18030 is a tentative read-only preview. A conflicting charset declaration, replacement characters, binary signatures or an invalid byte round trip prevent unsafe writes. Encoding detection cannot identify every ambiguous sequence.
- CRLF, LF, CR and the final newline are left under your control. Mixed line endings are preserved by line index, so the number of lines must stay the same. There is no JSON or YAML validation. Review the source before saving.
- For HTML, scripts, forms, remote content, active links, styles from the page, SVG and embedded frames are disabled. Safe PNG, JPEG, GIF and WebP data or relative vault images can display. The reader does not reproduce a live website.
- DOCX uses the existing package. A direct body paragraph must contain one supported run and one text node. Only that text is escaped and replaced. Mixed styles, fields, tables and links cannot be edited this way. Protection, revisions, signatures and other complex structures can make the entire file read-only. A copy retains other package contents, including existing relationships. Review untrusted documents before using an external Office application.
- Source changes, moves and competing edits block a save. The plugin compares disk bytes, path, modification time and the current text inside `Vault.process`. The underlying storage and sync service are outside the plugin’s transaction. Avoid editing the same file on two devices at once. **查看未保存草稿** lets you copy an interrupted draft during this session. Restarting or disabling the plugin clears in-memory drafts.
- ZIP64, encrypted or split archives, unsupported codecs, links, devices, hidden or reserved paths, and ambiguous names may be refused as a whole. The plugin rejects path traversal and normalization collisions. Extraction keeps directory structure, without reproducing ownership or permissions. Files are never opened or run automatically. Use ordinary vault folders, avoiding filesystem links or junctions.
- Defaults in MiB are 2 for text, 1 for HTML, 12 for DOCX, 20 for ZIP/TAR/GZIP and 12 for RAR/7z. Up to 512 entries, 16 MiB per file and 48 MiB total, reduced to 12 and 28 MiB for RAR/7z. Additional ratio, path, media and parser limits apply. A 20-second worker timeout protects the RAR/7z path.

## Compatibility

<!-- validation:start -->
| Target | Evidence |
| --- | --- |
| Android / HONOR Pad 9 | No native run |
| Windows | No native run |
| Linux / Obsidian 1.15.1 | Launch blocked before plugin load |
| Chromium 156 | Touch viewport with an API test double |
| Node.js 24 | API test double with temporary disk files |
<!-- validation:end -->

The manifest is a compatibility declaration. [Validation notes](docs/VALIDATION.md) describe the API doubles, native launch limitation and a short Android/Windows acceptance run. No live sync service or native Graph view has been tested.

## Recovery and FAQ

**How do I roll back?** Save or copy drafts, disable **简阅**, close Obsidian and move only `.obsidian/plugins/quiet-folio/` outside the vault. Launch again and check a Markdown note and image. To revert an update, restore the previously saved complete plugin folder. Created copies, backups and extracted files are intentionally left in place.

**How do I restore a text backup?** Close the file, pause competing sync and keep the current version under another name. Copy the matching `filename.简阅备份-….bak` file and restore the exact original name and extension. Inspect the bytes or contents before resuming sync. Backups sit in the vault and may be synced like other attachments.

**Why did extraction stop?** Check the visible message and a possible `简阅-未完成-…txt` marker in the destination. Keep the archive, inspect or move the incomplete folder, then retry to a new destination. The plugin never recursively removes a directory that might have received outside files.

**How can I report a problem?** Share the versions, file type, approximate size, steps and a redacted error. Reproduce it with a tiny synthetic sample. Keep real documents, vaults, personal paths and keys private.

## Build and test

Use Node.js 24, npm and Python 3.10+ with the standard library. Dependency installation needs access to the npm registry or a populated cache. The packaged plugin runs offline.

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

The install ZIP and SHA-256 file appear in `dist/`. [Build notes](docs/BUILD.md) explain optional browser tests and how to reproduce the bundled WebAssembly decoder. The read-only CI workflow tests pushes and pull requests. Publishing is manual.

MIT for the original project. See [LICENSE](LICENSE), [third-party notices](THIRD_PARTY_NOTICES.txt), [change history](CHANGELOG.md) and [contributor navigation](AGENTS.md).
