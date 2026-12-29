// Decode only the small build-time payloads inside Web-Zip.html. No file,
// network, host imports or general-purpose allocator. LzmaDec.c is from the
// public-domain 7-Zip LZMA SDK bundled with the corresponding 7-Zip sources.
#include <stdint.h>
#include "LzmaDec.h"

static uint32_t probs[8192];
static Byte input[1024 * 1024];
static Byte output[2 * 1024 * 1024];
static void *reserve(ISzAllocPtr p, size_t size) { return size <= sizeof(probs) ? probs : NULL; }
static void release(ISzAllocPtr p, void *ptr) {}
static const ISzAlloc alloc = { reserve, release };

__attribute__((export_name("input")))
Byte *input_address(void) { return input; }

// Length prefix (little endian) followed by 5 LZMA properties and a stream
// with an end marker. Check all lengths before returning a view to JS.
__attribute__((export_name("unpack")))
Byte *unpack(size_t n) {
    if (n < 14 || n > sizeof(input)) return NULL;
    size_t length = input[0] | (unsigned)input[1] << 8 |
        (unsigned)input[2] << 16 | (unsigned)input[3] << 24;
    if (!length || length > sizeof(output)) return NULL;
    size_t size = length, used = n - 9;
    ELzmaStatus status;
    SRes result = LzmaDecode(output, &size, input + 9, &used, input + 4, 5,
        LZMA_FINISH_END, &status, &alloc);
    if (result != SZ_OK || size != length || used != n - 9 || status != LZMA_STATUS_FINISHED_WITH_MARK)
        return NULL;
    return output;
}
