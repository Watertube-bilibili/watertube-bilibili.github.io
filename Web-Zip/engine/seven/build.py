#!/usr/bin/env python3
"""Rebuild Web Zip's memory-only 7-Zip 26.06 port with Emscripten 7.0.5."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
import os

HERE = Path(__file__).resolve().parent
VENDOR = HERE.parents[1] / 'vendor'
ARCHIVE = VENDOR / 'source/7z2606-src.tar.xz'
DIGEST = 'a4e374c8f864f51df48c2cfd0e1413ec3b2ea030deae852d6a655402ebb61ac4'
MODULES = {
    'C': '''7zCrc 7zCrcOpt 7zStream Aes AesOpt Alloc Bcj2 Bcj2Enc Bra Bra86
        BraIA64 CpuArch Delta LzFind Lzma2Dec Lzma2DecMt Lzma2Enc LzmaDec
        LzmaEnc MtCoder MtDec Ppmd7 Ppmd7Enc Ppmd7Dec Sha256 Sha256Opt SwapBytes
        BwtSort HuffEnc Ppmd8 Ppmd8Dec Ppmd8Enc Sha1 Sha1Opt Sort Xxh64 Xz XzDec XzEnc XzIn
        XzCrc64 XzCrc64Opt ZstdDec''',
    'CPP/Common': '''CRC Sha1Prepare XzCrc64Init DynLimBuf IntToString LzFindPrepare MyString MyVector MyWindows
        Sha256Prepare StringConvert StringToInt UTFConvert Wildcard''',
    'CPP/Windows': 'PropVariant PropVariantConv PropVariantUtils TimeUtils',
    'CPP/7zip/Common': '''CreateCoder CWrappers InBuffer InOutTempBuffer FilterCoder
        LimitedStreams OffsetStream MethodId MethodProps OutBuffer ProgressUtils PropId
        StreamObjects StreamUtils UniqBlocks''',
    'CPP/7zip/Archive/Common': '''CoderMixer2 DummyOutStream HandlerOut InStreamWithCRC
        ItemNameUtils OutStreamWithCRC ParseProperties FindSignature''',
    'CPP/7zip/Archive/7z': '''7zCompressionMode 7zDecode 7zEncode 7zExtract
        7zFolderInStream 7zHandler 7zHandlerOut 7zHeader 7zIn 7zOut
        7zProperties 7zSpecStream 7zUpdate''',
    'CPP/7zip/Archive': 'ArHandler CpioHandler',
    'CPP/7zip/Archive/Zip': 'ZipAddCommon ZipHandler ZipHandlerOut ZipIn ZipItem ZipOut ZipUpdate ZipRegister',
    'CPP/7zip/Archive/Cab': 'CabBlockInStream CabHandler CabHeader CabIn CabRegister',
    'CPP/7zip/Archive/Iso': 'IsoHandler IsoHeader IsoIn IsoRegister',
    'CPP/7zip/Compress': '''Bcj2Coder Bcj2Register BcjCoder BcjRegister BranchMisc
        BranchRegister ByteSwap CopyCoder CopyRegister DeltaFilter
        Lzma2Decoder Lzma2Encoder Lzma2Register LzmaDecoder LzmaEncoder
        LzmaRegister PpmdDecoder PpmdEncoder PpmdRegister
        Deflate64Register DeflateEncoder ImplodeDecoder LzxDecoder PpmdZip
        QuantumDecoder ShrinkDecoder XzDecoder XzEncoder ZstdDecoder
        BitlDecoder BZip2Encoder BZip2Crc BZip2Decoder BZip2Register DeflateDecoder
        DeflateRegister LzOutWindow''',
    'CPP/7zip/Crypto': '7zAes 7zAesRegister MyAes MyAesReg HmacSha1 Pbkdf2HmacSha1 WzAes ZipCrypto ZipStrong',
}

def build(work):
    root = work / '7zip-26.06'
    root.mkdir(parents=True, exist_ok=True)
    if sha256(ARCHIVE.read_bytes()).hexdigest() != DIGEST:
        raise ValueError('7-Zip 26.06 source checksum mismatch')
    run(['tar', '-xJf', ARCHIVE, '-C', root], check=True)
    # The WebAssembly build uses the upstream memory-only branch for multi-stream codecs.
    header = root / 'CPP/7zip/Common/InOutTempBuffer.h'
    header.chmod(0o644)
    header.write_text(header.read_text().replace('#define USE_InOutTempBuffer_FILE',
        '// Web Zip, 2026-12-29: memory only. No temporary files.'))
    sources = [root / folder / (name + ('.c' if folder == 'C' else '.cpp'))
               for folder, names in MODULES.items() for name in names.split()]
    sources.append(HERE / 'browser.cpp')
    if not all(p.is_file() for p in sources):
        raise FileNotFoundError([str(p) for p in sources if not p.is_file()])
    flags = ['-DNDEBUG','-DZ7_ST','-DZ7_ZIP_LZFSE_DISABLE',
             '-I' + str(root / 'CPP'), '-fwasm-exceptions', '-ffile-prefix-map=' + str(root) + '=.']
    if os.environ.get('LTO') == '1':
        flags.append('-flto')
    profile = os.environ.get('OPT', '-O3')
    binary = os.environ.get('SEVEN_JS', str(VENDOR / 'seven.js'))
    fingerprint = sha256((DIGEST + str(flags) + str(profile) + header.read_text()).encode()).hexdigest()[:12]
    cache = work / ('obj-' + fingerprint)
    cache.mkdir(exist_ok=True)

    def compile_object(src):
        cpp = src.suffix == '.cpp'
        obj = cache / (src.stem + '.o')
        if not obj.exists() or src.parent == HERE:
            compiler = ['em++', '-std=c++17', '-fno-rtti'] if cpp else ['emcc']
            opt = '-Oz' if cpp and src.stem not in ['7zAes','MyAes','7zFolderInStream'] else profile
            run([*compiler, *flags, opt, '-c', src, '-o', obj], check=True)
        return obj

    with ThreadPoolExecutor(int(os.environ.get('JOBS', '2'))) as pool:
        objects = list(pool.map(compile_object, sources))
    run(['em++', *objects, *flags, '-O2', '--no-entry', '-sMODULARIZE', '-sEXPORT_ES6',
         '-sEXPORTED_FUNCTIONS=_malloc,_free', '-sEXPORTED_RUNTIME_METHODS=HEAPU8',
         '-sENVIRONMENT=worker,node','-sDYNAMIC_EXECUTION=0','-sFILESYSTEM=0',
         '-sALLOW_MEMORY_GROWTH', '-sINITIAL_MEMORY=16MB', '-sSTACK_SIZE=2MB',
         '-sMAXIMUM_MEMORY=768MB','-sABORTING_MALLOC=0','-o', binary], check=True)
    Path(binary).with_suffix('.wasm').chmod(0o644)
    boot = Path(binary).with_name('bootstrap.wasm')
    run(['emcc', '-Oz', '-flto', '-sSTANDALONE_WASM', '--no-entry', '-sFILESYSTEM=0',
         '-sINITIAL_MEMORY=4MB', '-sSTACK_SIZE=64KB', '-sMALLOC=none',
         '-I' + str(root / 'C'), HERE / 'bootstrap.c', root / 'C/LzmaDec.c', '-o', boot], check=True)
    boot.chmod(0o644)

if __name__ == '__main__':
    if 'BUILD_DIR' in os.environ:
        build(Path(os.environ['BUILD_DIR']).resolve())
    else:
        with TemporaryDirectory() as tmp:
            build(Path(tmp))
