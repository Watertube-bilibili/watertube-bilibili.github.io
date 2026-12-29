"""Produce a length-prefixed, single-stream LZMA build payload."""
from sys import stdin, stdout
import lzma

source = stdin.buffer.read()
packed = lzma.compress(source, format=lzma.FORMAT_ALONE, preset=9 | lzma.PRESET_EXTREME)
# Keep the properties and end marker. The 7-Zip SDK decoder receives an
# explicit uncompressed length instead of the LZMA-alone unknown-length field.
block = len(source).to_bytes(4, 'little') + packed[:5] + packed[13:]
if len(source) > 2 ** 21 or len(block) > 2 ** 20:
    raise ValueError('Embedded data exceeds bootstrap capacity')
stdout.buffer.write(block)
