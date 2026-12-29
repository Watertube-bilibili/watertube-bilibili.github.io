// One archive per worker. Only memory buffers cross the WebAssembly boundary.
#include <archive.h>
#include <archive_entry.h>
#include <emscripten.h>
#include <locale.h>
#include <string.h>
#include <time.h>
#include <stdio.h>

#define API EMSCRIPTEN_KEEPALIVE
static struct archive *handle;
static struct archive_entry *entry;

API const char *error_text(void) {
    return handle ? archive_error_string(handle) : NULL;
}

// Read on demand into one scratch page. libarchive can seek back without
// copying a complete archive to WebAssembly or mounting a virtual drive.
static struct {
    unsigned char *page;
    size_t capacity;
    la_int64_t length;
    la_int64_t pos;
} input;

EM_JS(int, pull_bytes, (unsigned char *p, double offset, size_t n), {
    return Module['onRead'](HEAPU8.subarray(p,p+n),offset);
});

static la_ssize_t read_page(struct archive *a, void *ctx, const void **buf) {
    size_t n = (size_t)(input.length - input.pos);
    if (n > input.capacity) n = input.capacity;
    *buf = input.page;
    if (n && !pull_bytes(input.page, (double)input.pos, n)) return -1;
    input.pos += n;
    return (la_ssize_t)n;
}
static la_int64_t seek_page(struct archive *a, void *ctx, la_int64_t delta, int whence) {
    la_int64_t start = whence == SEEK_SET ? 0 : whence == SEEK_CUR ? input.pos : input.length;
    if (delta < -start || delta > input.length - start) return ARCHIVE_FATAL;
    return input.pos = start + delta;
}
static la_int64_t skip_bytes(struct archive *a, void *ctx, la_int64_t amount) {
    if (amount < 0) return 0;
    if (amount > input.length - input.pos) amount = input.length - input.pos;
    input.pos += amount;
    return amount;
}
API int open_reader(void *buf, size_t capacity, size_t len, int allow_raw) {
    input.page = buf;
    input.capacity = capacity;
    input.length = len;
    input.pos = 0;
    setlocale(LC_ALL, "C.UTF-8");
    handle = archive_read_new();
    if (!handle) return -1;
    archive_read_support_filter_gzip(handle);
    archive_read_support_filter_bzip2(handle);
    archive_read_support_filter_xz(handle);
    archive_read_support_filter_zstd(handle);
    if (allow_raw) {
        // Explicit single-file streams can expand to empty files or zero
        // blocks. Autodetection would reject them or interpret them as TAR.
        archive_read_support_format_raw(handle);
        archive_read_support_format_empty(handle);
    } else {
        archive_read_support_format_tar(handle);
        archive_read_support_format_rar(handle);
        archive_read_support_format_rar5(handle);
    }
    archive_read_set_seek_callback(handle, seek_page);
    int status = archive_read_open2(handle, NULL, NULL, read_page, skip_bytes, NULL);
    // Empty-stream bidding can also occur when a filter errors before its
    // first byte. Reject that case. Container probes may set benign errors.
    return allow_raw && status == ARCHIVE_OK && archive_errno(handle) ? -1 : status;
}

// 0 = EOF, 1 = regular file, 2 = directory/link/device, 3 = empty stream.
API int next_entry(void) {
    int code = archive_read_next_header(handle, &entry);
    if (code == ARCHIVE_EOF && archive_format(handle) == ARCHIVE_FORMAT_EMPTY)
        return archive_filter_code(handle, 0) != ARCHIVE_FILTER_NONE ? 3 : -1;
    if (code == ARCHIVE_EOF) return 0;
    if (code != ARCHIVE_OK) return -1;
    if (archive_entry_is_encrypted(entry)) return -2;
    if (archive_format(handle) == ARCHIVE_FORMAT_RAW &&
        archive_filter_code(handle, 0) == ARCHIVE_FILTER_NONE) return -1;
    if (archive_entry_hardlink(entry) || archive_entry_filetype(entry) != AE_IFREG)
        return 2;
    return 1;
}
API const char *entry_name(void) {
    if (archive_format(handle) == ARCHIVE_FORMAT_RAW) return NULL;
    return archive_entry_pathname_utf8(entry);
}
API double entry_size(void) {
    return archive_entry_size_is_set(entry) ? (double)archive_entry_size(entry) : -1;
}
API int read_chunk(void *buffer, int size) {
    return archive_read_data(handle, buffer, size);
}
API void close_reader(void) {
    archive_read_free(handle);
    handle = NULL;
}

EM_JS(void, push_bytes, (const unsigned char *p, size_t n), {
    Module['onChunk'](HEAPU8.subarray(p, p + n));
});
static la_ssize_t output(struct archive *a, void *ctx, const void *buf, size_t len) {
    push_bytes(buf, len);
    return (la_ssize_t)len;
}

API int open_writer(const char *format, const char *level) {
    setlocale(LC_ALL, "C.UTF-8");
    handle = archive_write_new();
    if (!handle) return -1;
    if (!strncmp(format, "tar", 3)) {
        if (archive_write_set_format_pax_restricted(handle) != ARCHIVE_OK) return -1;
    } else if (archive_write_set_format_raw(handle) != ARCHIVE_OK) return -1;

    const char *filter = !strncmp(format, "tar.", 4) ? format + 4 : format;
    int code = ARCHIVE_OK;
    if (!strcmp(filter, "gz")) code = archive_write_add_filter_gzip(handle);
    else if (!strcmp(filter, "bz2")) code = archive_write_add_filter_bzip2(handle);
    else if (!strcmp(filter, "xz")) code = archive_write_add_filter_xz(handle);
    else if (!strcmp(filter, "zst")) code = archive_write_add_filter_zstd(handle);
    else if (strcmp(filter, "tar")) return -1;
    if (code != ARCHIVE_OK) return -1;
    if (strcmp(format, "tar") &&
        archive_write_set_filter_option(handle, NULL, "compression-level", level) != ARCHIVE_OK)
        return -1;
    archive_write_set_bytes_per_block(handle, 65536);
    archive_write_set_bytes_in_last_block(handle, 1);
    return archive_write_open(handle, NULL, NULL, output, NULL);
}

API int start_file(const char *name, double size, double modified) {
    struct archive_entry *file = archive_entry_new();
    if (!file) return -1;
    archive_entry_set_pathname_utf8(file, name);
    archive_entry_set_size(file, (la_int64_t)size);
    archive_entry_set_filetype(file, AE_IFREG);
    archive_entry_set_perm(file, 0644);
    archive_entry_set_mtime(file, (time_t)modified, 0);
    int code = archive_write_header(handle, file);
    archive_entry_free(file);
    return code;
}
API int write_chunk(const void *buffer, int size) {
    return archive_write_data(handle, buffer, size);
}
API int finish_file(void) { return archive_write_finish_entry(handle); }
API int finish_writer(void) {
    int code = archive_write_close(handle);
    if (code != ARCHIVE_OK) return code;
    code = archive_write_free(handle);
    handle = NULL;
    return code;
}
