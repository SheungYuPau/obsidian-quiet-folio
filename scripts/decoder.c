// Only memory input and memory output. No archive extraction-to-disk APIs.
#include <archive.h>
#include <archive_entry.h>
#include <locale.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define API(name) __attribute__((export_name(#name))) int name
static struct archive *reader;
static struct archive_entry *current;
static const char *path;
static unsigned char *input;
static unsigned char buf[64 * 1024];
static int64_t remain;
static int is_seven;
static uint32_t expected;
extern int qf_seven_digest(struct archive *, uint32_t *, int);

API(reserve)(unsigned len) {
    if (input || len == 0 || len > 12u * 1024u * 1024u) return 0;
    setlocale(LC_ALL, "C.UTF-8");
    input = malloc(len);
    return (int)(uintptr_t)input;
}
API(begin)(unsigned len, int seven) {
    if (!input || reader) return -1;
    reader = archive_read_new();
    if (!reader) return -1;
    if (seven) {
        is_seven = 1;
        if (archive_read_support_format_7zip(reader)) return -1;
    } else {
        if (archive_read_support_format_rar(reader) || archive_read_support_format_rar5(reader)) return -1;
    }
    return archive_read_open_memory(reader, input, len);
}
API(advance)(void) {
    int r = archive_read_next_header(reader, &current);
    if (r == ARCHIVE_EOF) return 0;
    if (r != ARCHIVE_OK || !current) return -1;
    if (archive_entry_is_encrypted(current)) return -2;
    if (archive_entry_symlink(current) || archive_entry_hardlink(current) ||
        archive_entry_sparse_count(current) || archive_entry_nlink(current)>1) return -3;
    mode_t kind = archive_entry_filetype(current);
    if (kind != AE_IFREG && kind != AE_IFDIR) return -3;
    if (!archive_entry_size_is_set(current)) return -4;
    remain = archive_entry_size(current);
    if (remain < 0 || remain > 12 * 1024 * 1024 || (kind==AE_IFDIR && remain)) return -4;
    if (is_seven) {
        int rc = qf_seven_digest(reader, &expected, remain > 0);
        if (rc) return rc;
    }
    path = archive_entry_pathname_utf8(current);
    if (!path || !*path || strlen(path) > 960) return -5;
    return kind == AE_IFDIR ? 2 : 1;
}
API(name_ptr)(void) { return (int)(uintptr_t)path; }
API(name_len)(void) { return (int)strlen(path); }
API(bytes)(void) { return (int)remain; }
API(expected_crc)(void) { return (int)expected; }
API(skip)(void) { return archive_read_data_skip(reader); }
API(read_ptr)(void) { return (int)(uintptr_t)buf; }
API(chunk)(void) {
    la_ssize_t r = archive_read_data(reader, buf, sizeof(buf));
    if (r < 0 || r > remain || (r == 0 && remain)) return -1;
    remain -= r;
    return (int)r;
}
API(finish)(void) {
    int enc = archive_read_has_encrypted_entries(reader);
    int r = archive_read_free(reader);
    return enc > 0 ? -2 : r;
}
