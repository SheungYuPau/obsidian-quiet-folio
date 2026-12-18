# Changelog

## 1.1.1 · Pre-release

- Highlight common code and configuration files in read-only pages and supported native textareas.
- Open `.sha256` and `.sha256sum` files as plain text. The plugin does not compute hashes or follow listed paths.
- Keep HTML previews inert. Offer explicit confirmation before requesting a trusted file in the system's default application.

## 1.1.0 · Pre-release candidate

- Remove the 2 MiB read ceiling for plain text. Above 1 MiB, read one page at a time, with previous, next and jump controls. The current page stays in view on decoding failure.
- Use only a host-provided local resource or an explicitly selected file. When a local stream is unavailable, an editable text up to 2 MiB can use the existing bounded read. The system file picker is always read-only.
- Require a fresh complete snapshot before editing from a page. Keep the 2 MiB editing budget, byte checks, backups and conflict handling. Never save just the visible page.
- Split dense HTML layouts. Above 1 MiB, show a labelled static opening excerpt and offer the full paged source read-only. Keep DOCX, archive and extraction safety limits.
- Add boundary, transport, sparse-offset, touch, cancellation, backup and external-change regressions. The plugin ID and minimum host version are unchanged. Android and Windows still require native acceptance.

## 1.0.0

Initial manual-install build, with Simplified Chinese controls and English and Chinese documentation.

- Read-only default views for common plain text and manually selected unknown text.
- Explicit editing with encoding, newline, backup and concurrent-change checks.
- Static offline HTML with bounded local raster images and a separate source editor.
- DOCX body preview and a single simple paragraph edit saved to a new copy.
- Selective extraction of ZIP, TAR and GZIP, plus limited RAR and 7z through a local isolated decoder.
- Reproducible build, pinned checks, synthetic test fixtures, touch-viewport tests and package lifecycle checks.

Android and Windows native client sign-off remains open. See [validation notes](docs/VALIDATION.md).
