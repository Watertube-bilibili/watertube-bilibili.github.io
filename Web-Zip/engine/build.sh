#!/usr/bin/env bash
# Requires an activated Emscripten SDK (tested with 7.0.5), curl, make and sha256sum.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
work=${BUILD_DIR:-$(mktemp -d)}
mkdir -p "$work"
cd "$work"
prefix="$PWD/prefix"
mkdir -p "$prefix"/{lib,include}
jobs=${JOBS:-2}
export CFLAGS=-O2
export PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig"

fetch() {
  local name=$1 url=$2 sha=$3
  if [[ ! -e "$name.tar.gz" ]]; then curl -fLSs "$url/$name.tar.gz" -o "$name.tar.gz"; fi
  echo "$sha  $name.tar.gz" | sha256sum -c -
  if [[ ! -d "$name" ]]; then tar -xzf "$name.tar.gz"; fi
}
fetch zstd-1.6.0 https://github.com/facebook/zstd/releases/download/v1.6.0 2ba599ae2a257976278e7e71e998433a387bfd18aa7b78678229fd5d84f5e9b8
fetch zlib-1.4 https://zlib.net/fossils 02dd159783677a749c04adbdd02b55b8a2bcc7e054f51b76b549199a916ad584
fetch bzip2-1.0.8 https://sourceware.org/pub/bzip2 ab5a03176ee106d3f0fa90e381da478ddae405918153cca248e682cd0c4a2269
fetch xz-5.8.5 https://github.com/tukaani-project/xz/releases/download/v5.8.5 7393bd41ebac79c9817547f27b599a55db5574978f5902453f5a9e6665fec789
fetch libarchive-3.8.12 https://github.com/libarchive/libarchive/releases/download/v3.8.12 6f7a14d9988277aa115ef9b6c83a4aaae8e0ff0aa5861ed1e743dbd81f4d7454

if [[ ! -f "$prefix/lib/libz.a" ]]; then
  (cd zlib-1.4 && CHOST=wasm32-unknown-emscripten emconfigure ./configure --prefix="$prefix" --static &&
   emmake make -j"$jobs" libz.a && cp libz.a "$prefix/lib/" && cp zlib.h zconf.h "$prefix/include/")
fi
if [[ ! -f "$prefix/lib/libbz2.a" ]]; then
  (cd bzip2-1.0.8 && emmake make -j"$jobs" CC=emcc AR=emar RANLIB=emranlib CFLAGS="-O2 -Wno-deprecated-non-prototype" libbz2.a &&
   cp libbz2.a "$prefix/lib/" && cp bzlib.h "$prefix/include/")
fi
opts=(--host=wasm32-unknown-emscripten --prefix="$prefix" --disable-shared --enable-static --disable-dependency-tracking)
if [[ ! -f "$prefix/lib/liblzma.a" ]]; then
  (cd xz-5.8.5 && emconfigure ./configure "${opts[@]}" --disable-assembler --disable-threads --disable-xz \
    --disable-xzdec --disable-lzmadec --disable-lzmainfo --disable-doc --disable-scripts --disable-nls &&
    emmake make -j"$jobs" install)
fi
if [[ ! -f "$prefix/lib/libzstd.a" ]]; then
  (cd zstd-1.6.0/lib && emcc -O3 -DZSTD_DISABLE_ASM -DZSTD_MULTITHREAD_DISABLED \
    -I. -Icommon -c common/*.c compress/*.c decompress/*.c &&
    emar rcs "$prefix/lib/libzstd.a" ./*.o && cp zstd.h zstd_errors.h "$prefix/include/")
fi
export CPPFLAGS="-I$prefix/include"
export LDFLAGS="-L$prefix/lib"
if [[ ! -f "$prefix/lib/libarchive.a" ]]; then
  (cd libarchive-3.8.12 && emconfigure ./configure "${opts[@]}" --disable-bsdtar --disable-bsdcat --disable-bsdcpio \
    --disable-bsdunzip --disable-acl --disable-xattr --without-xml2 --without-expat --without-openssl --without-md \
    --with-zstd --without-lz4 --without-libb2 --with-zlib --with-lzma --with-bz2lib &&
    emmake make -j"$jobs" libarchive.la && cp .libs/libarchive.a "$prefix/lib/" && cp libarchive/{archive,archive_entry}.h "$prefix/include/")
fi

emcc -O2 "$src/archive.c" $CPPFLAGS $LDFLAGS -larchive -lzstd -llzma -lbz2 -lz \
  -sMODULARIZE -sEXPORT_ES6 -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=1024MB \
  -sEXPORTED_FUNCTIONS=_malloc,_free -sEXPORTED_RUNTIME_METHODS=ccall,UTF8ToString,HEAPU8 \
  -sENVIRONMENT=worker,node -sDYNAMIC_EXECUTION=0 -sFILESYSTEM=1 -o "$src/../vendor/archive.js"
chmod 644 "$src/../vendor/archive.wasm"
