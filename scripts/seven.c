/*
 * Compile the pinned upstream translation unit once. The public libarchive entry API
 * does not expose a 7z folder's CRC. Only a one-stream folder can provide a file CRC.
 * Revalidate this narrow adapter every time the pinned libarchive version changes.
 * Inclusion preserves the complete original copyright header in upstream source.
 */
#include "archive_read_support_format_7zip.c"

int qf_seven_digest(struct archive *reader, uint32_t *expected, int has_bytes) {
    struct archive_read *context = (struct archive_read *)reader;
    struct _7zip *seven = context->format->data;
    if (!seven || !seven->entry) return -6;
    const struct _7zip_entry *item = seven->entry;
    if (item->attr & 0x400u) return -3; /* FILE_ATTRIBUTE_REPARSE_POINT */
    *expected = 0;
    if (!(item->flg & HAS_STREAM)) return has_bytes ? -6 : 0;
    const struct _7z_stream_info *info = &seven->si;
    const size_t stream = item->ssIndex;
    if (stream >= info->ss.unpack_streams || !info->ss.digestsDefined || !info->ss.digests)
        return -6;
    if (info->ss.digestsDefined[stream]) {
        *expected = info->ss.digests[stream];
        return 0;
    }
    if (item->folderIndex < info->ci.numFolders && info->ci.folders) {
        const struct _7z_folder *folder = &info->ci.folders[item->folderIndex];
        if (folder->numUnpackStreams == 1 && folder->digest_defined) {
            *expected = folder->digest;
            return 0;
        }
    }
    return has_bytes ? -6 : 0;
}
