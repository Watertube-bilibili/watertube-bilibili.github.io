#!/usr/bin/env bash
# Build a dedicated, small ZIP/GZIP codec. No Emscripten ports or network at runtime.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
work=${BUILD_DIR:-$(mktemp -d)}
mkdir -p "$work"
cd "$work"
tarball=libdeflate-1.27.tar.gz
if [[ ! -e "$tarball" ]]; then
  curl -fsSL https://github.com/ebiggers/libdeflate/archive/refs/tags/v1.27.tar.gz -o "$tarball"
fi
echo "ba2050017be82bac2b18b0bb0e27f1991fc2365cbe5ad5582e05371c617ab1cb  $tarball" | sha256sum -c -
tar -xzf "$tarball"
cd libdeflate-1.27
patch -s -o - lib/deflate_compress.c < "$src/continuation.patch" > lib/webzip.c
emcc -O3 -flto -DNDEBUG lib/webzip.c lib/crc32.c lib/utils.c \
  -sEXPORTED_FUNCTIONS=_malloc,_free,_libdeflate_alloc_compressor,_libdeflate_deflate_compress,_libdeflate_free_compressor,_libdeflate_crc32,_webzip_more \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8 -sMODULARIZE -sEXPORT_ES6 -sALLOW_MEMORY_GROWTH \
  -sMAXIMUM_MEMORY=128MB -sENVIRONMENT=worker,node -sFILESYSTEM=0 -sDYNAMIC_EXECUTION=0 \
  -o "$src/../vendor/deflate.js"
chmod 644 "$src/../vendor/deflate.wasm"
