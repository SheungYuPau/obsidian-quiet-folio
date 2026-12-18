# Reading large local files in 1.1.1

[English quick start](../README.md#reading-a-large-file) · [中文操作步骤](../README.zh-CN.md#怎样读大文件) · [Validation](VALIDATION.md)

An ordinary text file is never refused because its total length passed a preset read limit. The plugin needs an accurate non-negative byte count from the host, representable as a safe JavaScript integer. It also needs access to the bytes and an available text decoder. These requirements matter on Android, where a file manager, a storage provider and the host WebView can have different permissions. A device or provider can still decline a file or buffer more data than the plugin requests.

## Evidence behind the design

- In the [public Obsidian declarations](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts), `Vault.read` and `cachedRead` return a complete string. `Vault.readBinary(TFile)` and `DataAdapter.readBinary(path)` return a complete `ArrayBuffer`. None takes an offset or exposes a stream in the 1.8.7, 1.12.3 and 1.16.0 declaration snapshots checked here. Reading the whole value and splitting it afterwards cannot bound peak allocation. The [API discussion](https://forum.obsidian.md/t/add-api-support-for-reading-and-writing-binary-by-chunks-or-streaming/77384) provides background.
- `Vault.getResourcePath(file)` produces a URI for the browser engine. The API makes no guarantee about byte ranges, response headers or access to a given file type. Use that API, as suggested in [Obsidian's release notes](https://obsidian.md/changelog/2023-05-03-desktop-v1.2.8/). No platform filesystem paths are assembled. [Capacitor's documentation](https://capacitorjs.com/docs/v8/basics/utilities) explains WebView-local file URLs.
- A [community report on Android](https://forum.obsidian.md/t/bug-report-android-the-local-resource-server-ignores-the-end-of-a-range-request-and-its-own-headers-say-otherwise/117513) describes a response that continues past its advertised range. This is a reason to cap consumption in the reader. It does not establish how every client behaves. Tests intercept synthetic responses entirely inside a development browser.
- The user-selected fallback uses standard [File](https://developer.mozilla.org/en-US/docs/Web/API/File) and [Blob.slice](https://developer.mozilla.org/en-US/docs/Web/API/Blob/slice) APIs. This gives the reader offsets when the host cannot supply a stream. A picker only exposes the selected snapshot. Its file name and length cannot prove vault identity.

## From a file click to a page

1. `src/main.ts` handles the registered extension, the file menu and the command picker through the same FileView. `store.ts` checks the actual vault object, safe path, size and modification time. A small text file at or below 1 MiB keeps the existing read-only preview and bounded full-file checks.
2. Above 1 MiB, `local.ts` accepts only a local URI returned for this file. Android requires the same localhost origin and the Capacitor file prefix. Desktop requires the host's `app:` protocol and the local app resource form. Both check the decoded vault path suffix. A same-origin object URL is also supported. Credentials, redirects, referrers, user-supplied URLs, servers on custom ports and remote origins are excluded. There is no upload or external request.
3. The first request asks for a byte range. A 206 response must identify the requested start, cover its end and report the correct total length. Read just the requested bytes and cancel the reader. On an ambiguous 200 response without Content-Range, discard the response and retry without Range. Reuse a sequential stream where possible. Backward jumps can require a fresh scan. Forward scans skip bytes as they arrive and yield periodically. Closing the view or reloading aborts work. A single local operation with 15 seconds of no progress times out. There is no deadline for the whole document.
4. `pages.ts` assigns about 64,000 input bytes to a page and requests at most four extra bytes per side. Adjust the cut for UTF-8 continuations, UTF-16 surrogate pairs and CRLF. Keep interior U+FEFF characters. GB18030 guesses are read-only. A legacy seek scans from a known boundary and caches at most 512 offsets. If the first page was ASCII, a later invalid UTF-8 page can offer a GB18030 retry. A successful page never vouches for the whole file.
5. `pager.ts` keeps just the current text page mounted. A failed decode keeps the last good page in view. A changed stamp or a vault modification, rename or deletion event blocks navigation. Same-length, same-time changes that generate no event may evade the preview check. Close and reopen after a sync. Only explicit editing loads a complete fresh vault snapshot, compares displayed text, and reruns the encoding and write protections.
6. If the local resource is unavailable, a plain-text file within the 2 MiB editing budget can fall back to a checked full read. Larger text and oversized HTML offer **选择本地原文件**. Select a local copy with the same name and length. The plugin cannot force the host to display a system picker. If permissions or WebView policy block both routes, that client cannot read the file through this plugin. The picker never enables writing.

## Memory boundaries

`LIMIT.pageAfter` selects a read strategy. `LIMIT.textEdit` is a separate full-editor and output size budget. The [capability file](../capabilities.json) encodes a missing total text ceiling as `textReadTotalBytes: null`. The pager keeps the first page, the visible page and bounded data for the current operation. With a byte-stream reader it supplies buffers up to 64,008 bytes. Older WebViews choose their own chunk sizes. A sequential response that would retain more than four page widths of leftover data switches to the picker. Browser internals and provider caches remain outside this budget.

Text editing, exact backups and `Vault.process` require complete values. Never concatenate visible pages into an editor or save a partial file. A changed output above 2 MiB, or above 1 MiB for HTML, is refused before writing. The draft remains in the active editor.

A full HTML syntax tree and layout have different costs from plain-text reading. Up to 1 MiB, rebuild a restricted article and divide dense layouts by text length or element count. A page boundary can repeat a list or table wrapper and affect visual numbering. Above 1 MiB, lay out only the first source page and let **查看完整源码** show the complete paged source. The picker cannot prove a relative image path, so it omits those images. The HTML renderer never executes markup or uses a document URL as a request target. DOCX and archive limits are independent of this path.

## 中文说明

公开的库读取接口只能返回整段字符串或完整字节数组。简阅优先使用宿主为当前文件生成的本地资源地址，不拼接系统路径，也不用文档内的链接发起请求。安卓端仅接受同源的本地文件地址。下载、外发、系统命令和账号都不参与读取。

页面按字节定位，边缘最多各多读 4 字节，避免把中文、表情或 CRLF 切开。读取某一页失败时仍可查看上一张成功显示的页面。GB18030 仅供试读，跳到远处可能需要从已有边界向前扫描。检查到外部改动后请重读。如果另一个程序改写了内容、大小和时间戳都没变化且没有通知，预览无法保证立即识别。

本地顺序流回读时可能需要重新扫描，点 **关闭** 可中止等待。单次读取连续 15 秒无进展会超时。宿主不能可靠提供内容时，2 MiB 以内的纯文本还可走受限整读。其他情况可点 **选择本地原文件**，由系统授予对所选文件的只读访问。只能核对名称和大小，不能证明它就是库内原件。系统不允许选取、文件未落地或权限不足时，仍可能无法打开。宿主自己的缓存和内存开销不由插件控制。
