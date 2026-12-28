// One archive per worker. Only memory buffers cross the WebAssembly boundary.
#include <archive.h>
#include <archive_entry.h>
#include <emscripten.h>
#include <locale.h>
#include <string.h>
#include <time.h>

#define API EMSCRIPTEN_KEEPALIVE
static struct archive *handle;
static struct archive_entry *entry;

API const char *error_text(void) {
    return handle ? archive_error_string(handle) : NULL;
}

API int open_reader(const void *buf, size_t len, int allow_raw) {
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
        archive_read_support_format_7zip(handle);
        archive_read_support_format_tar(handle);
        archive_read_support_format_rar(handle);
        archive_read_support_format_rar5(handle);
    }
    int status = archive_read_open_memory(handle, buf, len);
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
    Module['onChunk'](HEAPU8.slice(p, p + n));
});
static la_ssize_t output(struct archive *a, void *ctx, const void *buf, size_t len) {
    push_bytes(buf, len);
    return (la_ssize_t)len;
}

API int open_writer(const char *format, const char *level) {
    setlocale(LC_ALL, "C.UTF-8");
    handle = archive_write_new();
    if (!handle) return -1;
    if (!strcmp(format, "7z")) {
        if (archive_write_set_format_7zip(handle) != ARCHIVE_OK ||
            archive_write_set_format_option(handle, NULL, "compression-level", level) != ARCHIVE_OK)
            return -1;
    } else {
        if (archive_write_set_format_pax_restricted(handle) != ARCHIVE_OK) return -1;
        int code = ARCHIVE_OK;
        if (!strcmp(format, "tar.gz"))
            code = archive_write_add_filter_gzip(handle);
        else if (!strcmp(format, "tar.bz2"))
            code = archive_write_add_filter_bzip2(handle);
        else if (!strcmp(format, "tar.xz"))
            code = archive_write_add_filter_xz(handle);
        else if (!strcmp(format, "tar.zst"))
            code = archive_write_add_filter_zstd(handle);
        else if (strcmp(format, "tar")) return -1;

        if (code != ARCHIVE_OK) return -1;
        if (strcmp(format, "tar") &&
            archive_write_set_filter_option(handle, NULL, "compression-level", level) != ARCHIVE_OK)
            return -1;
    }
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
