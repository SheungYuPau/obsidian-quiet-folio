# What was verified in the 1.1.0 candidate

The Android and Windows targets share one package. **Both native clients still need a first run.** The platform matrix in the [English](../README.md) and [Chinese](../README.zh-CN.md) guides is checked against the [capability file](../capabilities.json). No customer data is needed for any test.

## Evidence and limits

- **Build and API** — The standard type check uses the public Obsidian declarations from npm, pinned at 1.12.3. The same sources were also type-checked against 1.8.7 and 1.16.0 declarations. The browser-targeted bundle has one external module, `obsidian`. The build checks for desktop dependencies, a single local resource reader, common external-request calls and active HTML insertion APIs. Static checks cover the compiled code patterns being tested. They cannot verify every behavior of the host.
- **Node.js on Linux** — 101 automated tests exercised the adapters, controls, in-memory views and temporary on-disk files. A separate smoke test installed the verified ZIP into a clean synthetic vault. It loaded the entry, unloaded it, simulated a disabled restart and an enabled restart in fresh processes, then removed only the five installation files. SHA-256 values of all 45 original fixtures remained unchanged after each stage. The lifecycle and extension registry use a scripted host in `tests/host.ts`.
- **Chromium 156 on Linux** — The actual plugin JavaScript and stylesheet ran in a real browser with touch emulation. The surrounding view, file registry and icons are substitutes. The exercise uses a real Blob worker and WebAssembly. It checks visible controls, extracted bytes, source edits, disabled active HTML, rejection and close paths. The 44-check regression run and the 26-check reader run recorded no outward HTTP(S) or WebSocket requests and no uncaught page errors. Localhost transport tests used explicitly intercepted responses. The README images are screen captures of the synthetic host.
- **Extra archive inputs** — The optional libarchive reference run verified six compressed or stored synthetic RAR5 and 7z archives with 25 regular files in total, including solid RAR5 and mixed LZMA/LZMA2. Five encrypted fixtures were refused. The default local corpus also covers stored RAR4, RAR5 and a Chinese LZMA2 7z filename. Compressed RAR4 compatibility has no equivalent reference run.
- **External changes** — A second writer was simulated with modified bytes, delayed events, a write during the text commit, a rename and a file introduced during extraction. The tests check the new bytes, draft retention and a single current path in the simulated file index. No live sync process was used. Quiet Folio has no Graph view or graph index of its own. Native graph refresh and native plugin conflicts remain unverified.
- **Native clients** — During the 1.0.0 work, launch of the official Linux Obsidian 1.15.1 client stopped before plugin loading. The test environment denied the local socket needed by the application. No 1.1.0 Linux client run is claimed. No Android device, Android emulator or Windows host participated. Touch emulation provides no evidence about Android storage permissions, WebView policy, system keyboard behavior, real device memory or app startup.

See [BUILD](BUILD.md) to rerun each layer. CI includes the standard build, unit, temporary-vault and lifecycle tests. It omits browser and native-client checks.

## Large-text regression

The original 1.0.0 installation ZIP has SHA-256 `c39191bc07ccc9bcbb897ad0f4d2fd961dfb4323851d993248b1f97104abfcee`. The same registered file-click harness exercised both versions. It tests the built plugin's FileView entry through a substitute extension registry.

| Synthetic input | 1.0.0 | 1.1.0 |
| --- | --- | --- |
| TXT at 1 MiB − 1, exactly 1 MiB and 1 MiB + 1 | All open by whole-file reads | All open. The last starts in paged mode on a supported host |
| TXT at exactly 2 MiB | Full read and editor available | Paged read, full validation on edit |
| TXT at 2 MiB + 1 and 5 MiB + 13 | Rejected by size | Paged and read-only |
| HTML at 1 MiB − 1 and exactly 1 MiB | Article | Static article, dense layout split into pages |
| HTML at 1 MiB + 1 and 3 MiB | Rejected by size | Labelled opening excerpt, complete source available page by page |

- All 82 pages of a 5 MiB + 13 byte file were read and concatenated in the test, matching every character including CRLF and a supplementary Unicode character. The plugin never assembled that text. Other tests opened the last pages of a 7 MiB unknown-extension sample via the command and a 24 MiB JSONL-suffixed text sample via the file menu. The mock vault logged zero whole-file reads and zero writes for these previews.
- An edit initiated on page eight of a 1,048,647-byte document verified the complete editor value, every unchanged byte before the new ending, and every byte of the backup. A changed output beyond the editing budget, external renames, writes without immediate events and corrupt later pages were checked separately.
- The local resource simulation returned a 206 body longer than advertised, a 200 response requiring a sequential restart, and a conflicting offset that forced the picker. A separate test selected an actual sparse file of 5,368,709,133 bytes, rejected the binary gap and reached page 83,887. It read three bounded slices. This proves 64-bit addressing on the test host. It measures neither a full traversal nor a native mobile provider.
- The reader run opens the exact six-file sample ZIP, explicitly selects and extracts all entries, verifies every decompressed byte, opens each file through its registered handler and compares all originals again. Thirty further large-file open/close cycles left no registered vault listeners or active views. An intentionally stalled first read could be closed.
- [Read-path design](READING.md) covers limitations of host URLs, interrupted reads, system pickers and encoding guesses. A simulated local transport cannot establish whether a particular Android or Windows host supplies usable ranges.

## Bounded work

Tests exercise 1100 × 760 and 360 × 740 CSS pixel viewports, with a 360 × 360 reduced-height editor. For the tested screen states they require at least 44 CSS pixels of button height, a visible content area and no clipped actions. Large-file checks run with a Chromium CPU slowdown factor of four, a synthetic vault of over 10,000 indexed files, a 2 MiB text file on the small-buffer fallback, 50 open/close cycles and an 8,388,420-byte Deflate output. The browser report includes local timings. The first text page in that fallback holds 64,000 UTF-16 code units, extended by one if needed to avoid splitting CRLF or a surrogate pair. No view roots, leaves or view-registered vault listeners remained after the repeated close test. The file chooser test includes 25 ms for async UI settlement and does not simulate native fuzzy search latency.

Whole-file DOCX and archive inputs larger than their applicable limits are refused using file metadata before the body is read. A change while reading can still force a read before the second size check. ZIP data uses a declared-size output allocation plus a one-byte sentinel, with cancellation opportunities between bounded chunks. The tests interrupt a large extraction before any output and simulate an interrupted write after an incomplete marker has been created. The marker remains visible when partial results need inspection. Errors creating the marker itself may leave an empty folder. Cancellation cannot undo a write already submitted to the host.

The implementation also limits individual ZIP expansion and cumulative archive expansion to 300 times the corresponding compressed size, with a 256 KiB floor. Gzip may allocate up to 50 MiB for a TAR stream including padding. DOCX XML, image count, raster dimensions, directory count and path depth are checked separately. A large document, many open tabs or animated images can still consume significant memory. The test does not measure Android peak memory or guarantee a frame rate.

## Minimum native acceptance run

Use **only a disposable vault with synthetic files**. Run once per target and record a separate result for each.

1. Record the package digest, OS and Obsidian versions and the Android System WebView version where applicable. Turn off networking. Use the [installation steps](../README.md#install). Check that an existing Markdown note, image and PDF still use the native handlers.

   For a short large-file check, extract the [generated samples](BUILD.md#optional-offline-browser-checks) locally. Open `02-edit.txt` and confirm that editing from a later page loads the complete file. Check `03-read.txt` for read-only controls. Jump to page 82 of `04-journey.txt` and find `END-完`. Open `06-source.html` and switch from the labelled excerpt to the complete source. Record the displayed transport, any picker prompt and exact redacted failure text. Test the picker with local storage only. If both paths fail, keep this target unverified.
2. Open a text file, a saved local HTML article and a ZIP. Compare their hashes and directory listings before and after preview. Edit UTF-8 text with CRLF. Verify the original encoding and line endings and that its sibling backup matches the input. Test a manual unknown-extension open. If another plugin owns TXT, verify its default view still works and open TXT via **简阅 → 打开库内文件**.
3. Edit HTML source explicitly. Check the local raster illustration and inactive script, link and remote image behavior. Edit a single simple DOCX paragraph and reopen both files in a trusted local office reader. The original must be unchanged. Table and mixed-format paragraphs should be unavailable for editing.
4. Select only one ZIP entry, extract to a new directory and compare its bytes. Repeat to the same destination and expect a refusal. Check at least one local RAR5, 7z and TAR.GZ. Report a missing WebAssembly or Blob worker separately from the ZIP result. Confirm that encrypted archives and files above the limit show a message with a working exit.
5. While typing, update and then rename the file from a second local editor or file manager. Attempt to save the old tab. The new content and path must survive, and the draft should remain available in the running session. Reopen by the new name. Refresh the native file list and, where enabled, check the native graph with attachments visible for stale or duplicate nodes.
6. Test touch selection, keyboard appearance and rotation on Android, or resize the window and test Ctrl+S on Windows. Close the tab, save or copy drafts, disable, restart, re-enable and reopen. Finally move the disabled plugin folder outside the vault and restart. Check native views and original sample hashes again.

## Android 和 Windows 的最小验收

请分别在两端使用空白测试库和虚构文件。记录插件包校验值、系统和 Obsidian 版本，Android 再记录 WebView 版本。无需提供设备标识。

1. 断网并按[中文步骤](../README.zh-CN.md#安装)安装。检查 Markdown、图片和 PDF 仍然使用原生视图。已有 TXT 插件时，用命令面板 **简阅 → 打开库内文件** 手动打开。

   大文件专项验收可用[生成的样本包](BUILD.md#optional-offline-browser-checks)。打开 `02-edit.txt`，从后面的页点编辑，核对开头和末尾都在。`03-read.txt` 应为只读。把 `04-journey.txt` 跳到第 82 页，查看 `END-完`。打开 `06-source.html` 后切换到完整源码。记下页头显示的读取方式、是否弹出选择器及脱敏提示。只选择本地文件。如果两条路径都不能打开，请保留该平台的待验状态。
2. 只预览文本、HTML、DOCX 和 ZIP，确认没有新增文件或更改原件。保存一份含中文和 CRLF 的 UTF-8 文本，核对换行及 `.bak`。试开未知后缀的纯文本。
3. HTML 本地图能显示，脚本、外链和远程图片停用。点 **编辑源码** 后才修改。另存一个 DOCX 简单段落，用可信的本地 Office 软件重开原件和副本，检查复杂段落和表格。
4. ZIP 只选一项，确认目录和文件内容。再次选同一目标应拒绝。分别试 RAR5、7z 和 TAR.GZ。超限或加密时检查提示和关闭按钮。RAR 或 7z 无法启动时单独记录。
5. 编辑时用文件管理器或另一编辑器更新、改名，再点旧页的保存。新内容不可被覆盖，草稿仍能复制。重开新路径，检查文件列表和开启附件显示的原生图谱是否有旧路径或重复节点。
6. Android 试横竖屏和软键盘，Windows 试窗口缩放和 Ctrl+S。复制未保存草稿后禁用、重启、再启用。卸载并重启，核对原生视图和原始样本校验值。问题反馈只需提供精简的合成样本和脱敏后的提示。
