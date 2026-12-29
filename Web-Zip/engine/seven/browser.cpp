// Web Zip's in-memory adapter for Igor Pavlov's 7-Zip 26.06.
// This file is MIT. The separately built seven.wasm uses LGPL-2.1-or-later
// components. See vendor/7zip-LICENSE.txt and vendor/7zip-LGPL-2.1.txt.
#include <emscripten.h>
#include <initializer_list>
#include <emscripten/heap.h>
#include "Common/MyInitGuid.h"
#include "Common/MyCom.h"
#include "Windows/PropVariant.h"
#include "7zip/Archive/7z/7zHandler.h"
#include "7zip/IPassword.h"
#include "7zip/Common/RegisterArc.h"
#include "7zip/Crypto/RandGen.h"

using namespace NWindows::NCOM;
using namespace NArchive::N7z;

// 7-Zip must size its buffers against the WASM ceiling, never the host RAM.
namespace NWindows { namespace NSystem {
  bool GetRamSize(size_t &n) { n = emscripten_get_heap_max(); return true; }
}}

#define API extern "C" EMSCRIPTEN_KEEPALIVE
#define METHOD(f) Z7_COM7F_IMF(f) override
static_assert(sizeof(wchar_t) == 4, "bridge expects 32-bit wchar_t");

// Keep 7-Zip's AES implementation. Use the browser's CSPRNG for all entropy;
// no emulated /dev, pseudo-random fallback or filesystem is linked.
EM_JS(void, random_bytes, (Byte *p, unsigned n), {
  for (let k = 0; k < n; k += 65536)
    globalThis.crypto.getRandomValues(HEAPU8.subarray(p+k, p+Math.min(n, k+65536)));
});
CRandomGenerator g_RandomGenerator;
void CRandomGenerator::Generate(Byte *data, unsigned size) { random_bytes(data, size); }

// Registered upstream archive factories are addressed by their 7-Zip IDs.
static const CArcInfo *formats[256];
void RegisterArc(const CArcInfo *info) throw() { formats[info->Id] = info; }

// Only the current read/write buffer crosses the WASM boundary. Offset and
// size are doubles at the JS boundary and checked before use in the adapter.
EM_JS(int, read_at, (int i, double pos, Byte *p, unsigned n), {
  return Module['bridge'].read(i, pos, HEAPU8.subarray(p,p+n));
});
EM_JS(int, write_at, (int i, double pos, const Byte *p, unsigned n), {
  return Module['bridge'].write(i, pos, HEAPU8.subarray(p,p+n));
});
EM_JS(int, resize_archive, (double n), { return Module['bridge'].resize(n); });
EM_JS(void, notify, (double value, double total), { Module['bridge'].progress(value, total); });
EM_JS(int, entry, (int i, const wchar_t *p, unsigned n, double size, int encrypted), {
  let name = "";
  if (n > 4096) return -1;
  for (let k=0; k<n; k++) name+=String.fromCodePoint(HEAPU32[(p>>2)+k]);
  return Module['bridge'].entry(i,name,size,encrypted);
});
EM_JS(int, finish_entry, (int i), { return Module['bridge'].finish(i); });

struct Source { UString path; UInt64 size, time; };
static CObjectVector<Source> sources;
static UString key;
static bool requested;

API void source(const wchar_t *path, double size, double time) {
  Source &item = sources.AddNew();
  item.path = path;
  item.size = (UInt64)size;
  item.time = (UInt64)(time + 11644473600000.) * 10000;
}
API void password(const wchar_t *value) {
  key.Wipe_and_Empty();
  key = value;
}
static HRESULT ask(BSTR *out) {
  requested = true;
  if (key.IsEmpty()) return E_ABORT;
  *out = SysAllocString(key.Ptr());
  return *out ? S_OK : E_OUTOFMEMORY;
}
static HRESULT seekTo(UInt64 &position, UInt64 length, Int64 delta, UInt32 origin, UInt64 *result) {
  if (origin > 2) return E_INVALIDARG;
  UInt64 base = origin == 0 ? 0 : (origin == 1 ? position : length);
  if (delta < -(Int64)base || delta > (Int64)0x1fffffffffffff - (Int64)base) return E_INVALIDARG;
  position = (UInt64)((Int64)base + delta);
  if (result) *result = position;
  return S_OK;
}
class Input final : public IInStream, public IStreamGetSize, public CMyUnknownImp {
  int index;
  UInt64 pos = 0, size;
  Z7_COM_UNKNOWN_IMP_3(IInStream, ISequentialInStream, IStreamGetSize)
public:
  Input(int i, UInt64 n): index(i), size(n) {}
  METHOD(Read(void *data, UInt32 n, UInt32 *done)) {
    if (done) *done = 0;
    if (pos >= size || !n) return S_OK;
    if (n > size - pos) n = (UInt32)(size - pos);
    if (n > (1u<<20)) n = 1u<<20;
    if (!read_at(index, (double)pos, (Byte *)data, n)) return E_FAIL;
    pos += n;
    if (done) *done = n;
    return S_OK;
  }
  METHOD(Seek(Int64 n, UInt32 origin, UInt64 *result)) { return seekTo(pos,size,n,origin,result); }
  METHOD(GetSize(UInt64 *n)) { *n = size; return S_OK; }
};

class Output final : public IOutStream, public CMyUnknownImp {
  int index;
  UInt64 pos = 0, size = 0;
  Z7_COM_UNKNOWN_IMP_2(IOutStream, ISequentialOutStream)
public:
  explicit Output(int i): index(i) {}
  METHOD(Write(const void *p, UInt32 n, UInt32 *done)) {
    if (done) *done = 0;
    if (n && !write_at(index, (double)pos, (const Byte *)p, n)) return E_FAIL;
    pos += n;
    if (size < pos) size = pos;
    if (done) *done = n;
    return S_OK;
  }
  METHOD(Seek(Int64 n, UInt32 origin, UInt64 *result)) { return seekTo(pos,size,n,origin,result); }
  METHOD(SetSize(UInt64 n)) {
    if (index != -1 || !resize_archive((double)n)) return E_FAIL;
    size = n;
    return S_OK;
  }
};

class Update final : public IArchiveUpdateCallback, public ICryptoGetTextPassword2, public CMyUnknownImp {
  UInt64 total = 0;
  Z7_COM_UNKNOWN_IMP_3(IArchiveUpdateCallback, IProgress, ICryptoGetTextPassword2)
public:
  METHOD(SetTotal(UInt64 n)) { total = n; return S_OK; }
  METHOD(SetCompleted(const UInt64 *n)) { if(n) notify((double)*n,(double)total); return S_OK; }
  METHOD(GetUpdateItemInfo(UInt32, Int32 *data, Int32 *props, UInt32 *index)) {
    if (data) *data = 1;
    if (props) *props = 1;
    if (index) *index = (UInt32)-1;
    return S_OK;
  }
  METHOD(GetProperty(UInt32 i, PROPID id, PROPVARIANT *out)) {
    const Source &s = sources[i];
    CPropVariant value;
    switch (id) {
      case kpidPath: value = s.path; break;
      case kpidIsDir:
      case kpidIsAnti: value = false; break;
      case kpidSize: value = s.size; break;
      case kpidMTime: value.SetAsTimeFrom_Ft64_Prec(s.time, k_PropVar_TimePrec_100ns); break;
    }
    return value.Detach(out);
  }
  METHOD(GetStream(UInt32 i, ISequentialInStream **stream)) {
    CMyComPtr<IInStream> s = new Input((int)i,sources[i].size);
    *stream = s.Detach();
    return S_OK;
  }
  METHOD(SetOperationResult(Int32 op)) { return op == 0 ? S_OK : E_FAIL; }
  METHOD(CryptoGetTextPassword2(Int32 *defined, BSTR *out)) {
    *defined = !key.IsEmpty();
    *out = NULL;
    return *defined ? ask(out) : S_OK;
  }
};

API int create_archive(unsigned level, const wchar_t *method, int solid, int hide, int sort) {
  CHandler *handler = new CHandler;
  CMyComPtr<IOutArchive> archive(handler);
  CMyComPtr<IArchiveUpdateCallback> update = new Update;
  CMyComPtr<IOutStream> result = new Output(-1);
  const wchar_t *names[] = {L"x", L"s", L"he", L"qs", L"0"};
  CPropVariant values[5];
  values[0] = (UInt32)level;
  values[1] = solid != 0;
  values[2] = hide && !key.IsEmpty();
  values[3] = sort != 0;
  values[4] = method;
  CMyComPtr<ISetProperties> settings(handler);
  HRESULT hr = settings->SetProperties(names, values, level ? 5 : 4);
  if (hr == S_OK) hr = archive->UpdateItems(result, sources.Size(), update);
  key.Wipe_and_Empty();
  return hr;
}

class Open final : public IArchiveOpenCallback, public ICryptoGetTextPassword, public CMyUnknownImp {
  Z7_COM_UNKNOWN_IMP_2(IArchiveOpenCallback, ICryptoGetTextPassword)
public:
  METHOD(SetTotal(const UInt64 *, const UInt64 *)) { return S_OK; }
  METHOD(SetCompleted(const UInt64 *, const UInt64 *)) { return S_OK; }
  METHOD(CryptoGetTextPassword(BSTR *out)) { return ask(out); }
};

class Extract final : public IArchiveExtractCallback, public ICryptoGetTextPassword, public CMyUnknownImp {
  UInt64 total = 0;
  int index = -1;
  Z7_COM_UNKNOWN_IMP_3(IArchiveExtractCallback, IProgress, ICryptoGetTextPassword)
public:
  int error = 0;
  METHOD(SetTotal(UInt64 n)) { total = n; return S_OK; }
  METHOD(SetCompleted(const UInt64 *n)) { if (n) notify((double)*n,(double)total); return S_OK; }
  METHOD(CryptoGetTextPassword(BSTR *out)) { return ask(out); }
  METHOD(PrepareOperation(Int32)) { return S_OK; }
  METHOD(GetStream(UInt32 i, ISequentialOutStream **stream, Int32 mode)) {
    *stream = NULL;
    index = -1;
    if (mode == NArchive::NExtract::NAskMode::kExtract) {
      index = (int)i;
      CMyComPtr<IOutStream> s = new Output(index);
      *stream = s.Detach();
    }
    return S_OK;
  }
  METHOD(SetOperationResult(Int32 op)) {
    if (op) { error = op; return E_FAIL; }
    if (index >= 0 && !finish_entry(index)) return E_FAIL;
    return S_OK;
  }
};

API int create_zip(unsigned level, unsigned method) {
  if (!formats[1] || !key.IsEmpty()) return E_INVALIDARG;
  CMyComPtr<IOutArchive> archive(formats[1]->CreateOutArchive());
  CMyComPtr<ISetProperties> settings;
  HRESULT hr = archive->QueryInterface(IID_ISetProperties, (void **)&settings);
  if (hr != S_OK) return hr;
  const wchar_t *names[] = {L"x", L"m", L"cu"};
  CPropVariant values[3];
  values[0] = (UInt32)level;
  values[1] = (UInt32)method;
  values[2] = true;
  hr = settings->SetProperties(names, values, 3);
  if (hr != S_OK) return hr;
  CMyComPtr<IArchiveUpdateCallback> update = new Update;
  CMyComPtr<IOutStream> result = new Output(-1);
  return archive->UpdateItems(result, sources.Size(), update);
}

static bool flag(IInArchive *a, UInt32 i, PROPID prop) {
  CPropVariant v;
  return a->GetProperty(i, prop, &v) == S_OK && v.vt == VT_BOOL && v.boolVal != VARIANT_FALSE;
}
static bool regular(IInArchive *a, UInt32 index) {
  if (flag(a,index,kpidIsDir) || flag(a,index,kpidIsAnti) || flag(a,index,kpidIsAltStream)) return false;
  CPropVariant link;
  for (PROPID id : { kpidSymLink, kpidHardLink }) {
    a->GetProperty(index,id,&link);
    if (link.vt == VT_BSTR) return false;
    link.Clear();
  }
  CPropVariant attrs;
  a->GetProperty(index,kpidAttrib,&attrs);
  if (attrs.vt == VT_UI4) {
    if (attrs.ulVal & 0x400) return false; // Windows reparse point
    unsigned type = (attrs.ulVal >> 16) & 0170000; // Unix mode
    if (type && type != 0100000) return false;
  }
  return true;
}

// action 0 = extract, 1 = list only, 2 = test (no output materialization).
static int read_archive_impl(UInt64 length, int action, unsigned itemLimit, unsigned format) {
  if (format != 7 && (format > 255 || !formats[format])) return -1;
  CMyComPtr<IInArchive> archive = format == 7 ?
      static_cast<IInArchive *>(new CHandler) : formats[format]->CreateInArchive();
  CMyComPtr<IInStream> input = new Input(-1,length);
  CMyComPtr<IArchiveOpenCallback> open = new Open;
  requested = false;
  UInt64 start = 0;
  if (archive->Open(input, &start, open) != S_OK) return requested ? -2 : -1;
  UInt32 count = 0;
  if (archive->GetNumberOfItems(&count) != S_OK) return -1;
  if (count > itemLimit) return -3;
  CUIntVector indices;
  for (UInt32 i=0; i<count; ++i) {
    if (!regular(archive,i)) continue;
    CPropVariant path, size;
    if (archive->GetProperty(i, kpidPath, &path) != S_OK || path.vt != VT_BSTR ||
        archive->GetProperty(i, kpidSize, &size) != S_OK) return -1;
    // CAB reports VT_UI4. Other handlers use VT_UI8 even for short files.
    UInt64 length;
    if (size.vt == VT_UI8) length = size.uhVal.QuadPart;
    else if (size.vt == VT_UI4) length = size.ulVal;
    else return -1;
    int locked = flag(archive, i, kpidEncrypted);
    int wanted = entry((int)i, path.bstrVal, SysStringLen(path.bstrVal), (double)length, locked);
    if (wanted < 0) return -4;
    if (wanted) {
      if (action != 1 && locked && key.IsEmpty()) return -2;
      indices.Add(i);
    }
  }
  if (action != 1 && indices.Size()) {
    Extract *cb = new Extract;
    CMyComPtr<IArchiveExtractCallback> extract(cb);
    const HRESULT hr = archive->Extract(&indices[0], indices.Size(), action == 2, extract);
    if (hr != S_OK || cb->error) return requested ? -2 : -5;
  }
  archive->Close();
  return 0;
}
API int read_archive(double length, int action, unsigned itemLimit, unsigned format) {
  int res = read_archive_impl((UInt64)length,action,itemLimit,format);
  key.Wipe_and_Empty();
  return res;
}

// Independent LZMA2 blocks are how 7-Zip parallelizes a solid stream. Browsers
// without SharedArrayBuffer can schedule those blocks in dedicated workers.
// Each block starts with a dictionary reset. The caller appends just one end
// marker for the whole folder. 7-Zip still writes both 7z headers and CRCs.
#include "7zip/Archive/7z/7zOut.h"
#include "../C/7zCrc.h"
#include "../C/Alloc.h"
#include "../C/Lzma2Enc.h"
#include "../C/Bra.h"

static UInt32 bcjState;
API unsigned bcj(Byte *buf, unsigned length, unsigned pos) {
  if (!pos) bcjState = Z7_BRANCH_CONV_ST_X86_STATE_INIT_VAL;
  return (unsigned)(Z7_BRANCH_CONV_ST_ENC(X86)(buf, length, pos, &bcjState) - buf);
}
API unsigned checksum(unsigned prev, const Byte *buf, unsigned size) {
  return CRC_GET_DIGEST(CrcUpdate(CRC_GET_DIGEST(prev), buf, size));
}

static CArchiveDatabaseOut database;
API void add_entry(unsigned index, unsigned crc) {
  const Source &s = sources[index];
  CFileItem item = {};
  item.Size = s.size;
  item.Crc = crc;
  item.HasStream = item.CrcDefined = s.size > 0;
  CFileItem2 props = {};
  props.MTimeDefined = true;
  props.MTime = s.time;
  database.AddFile(item,props,s.path);
}
API void add_folder(unsigned count, double size, double packed, unsigned dictLog, int x86) {
  CFolder &folder = database.Folders.AddNew();
  folder.PackStreams.SetSize(1);
  folder.PackStreams[0] = 0;
  folder.Coders.SetSize(x86 ? 2 : 1);
  CCoderInfo &codec = folder.Coders[0];
  codec.MethodID = k_LZMA2;
  codec.NumStreams = 1;
  const Byte prop = (Byte)((dictLog - 12) * 2); // LZMA2 power-of-two dictionary
  codec.Props.CopyFrom(&prop, 1);
  if (x86) {
    CCoderInfo &filter = folder.Coders[1];
    filter.MethodID = k_BCJ;
    filter.NumStreams = 1;
    folder.Bonds.SetSize(1);
    folder.Bonds[0].PackIndex = 1;
    folder.Bonds[0].UnpackIndex = 0;
    database.CoderUnpackSizes.Add((UInt64)size);
  }
  database.CoderUnpackSizes.Add((UInt64)size);
  database.PackSizes.Add((UInt64)packed);
  database.NumUnpackStreamsVector.Add(count);
}

API int write_headers(double packed) {
  COutArchive archive;
  CMyComPtr<IOutStream> out = new Output(-2);
  RINOK(archive.Create_and_WriteStartPrefix(out))
  RINOK(out->Seek((Int64)packed,STREAM_SEEK_CUR,NULL))
  CCompressionMethodMode coder;
  if (database.Files.Size() > 1) {
    CMethodFull &m = coder.Methods.AddNew();
    bool isFilter;
    m.CodecIndex = FindMethod_Index(AString("LZMA"), true, m.Id, m.NumStreams, isFilter);
    if (m.CodecIndex < 0) return E_FAIL;
    m.AddProp_Level(5);
    m.AddProp32(NCoderPropID::kDictionarySize, 1u << 20);
  }
  return archive.WriteDatabase(database, &coder, CHeaderOptions());
}

// Probe byte frequencies and repeated words before spending LZMA search time
// on pre-compressed media. A uniform but repeating pattern is compressible.
static bool dense(const Byte *p, size_t length, unsigned threshold) {
  if (length < 8192) return false;
  unsigned freq[256] = {};
  UInt32 seen[1024] = {};
  unsigned repeats = 0;
  for (unsigned i=0; i<8192; i++) freq[p[i]]++;
  for (unsigned i=0; i<8192; i+=4) {
    UInt32 v;
    memcpy(&v,p+i,4);
    const unsigned h = (v*0x9e3779b1u) >> 22;
    if (seen[h] == v && ++repeats > 6) return false;
    seen[h] = v;
  }
  unsigned value = 0;
  for (unsigned n: freq) value += (n-32)*(n-32);
  return value < threshold * 8192;
}

static CLzma2EncHandle encoder;
static size_t encodeRun(const Byte *in, size_t n, Byte *out, size_t cap,
                        unsigned dict, unsigned level) {
  if (!encoder) encoder = Lzma2Enc_Create(&g_Alloc,&g_BigAlloc);
  if (!encoder) return 0;
  CLzma2EncProps opts;
  Lzma2EncProps_Init(&opts);
  opts.lzmaProps.level = (int)level;
  opts.lzmaProps.dictSize = dict;
  opts.lzmaProps.numThreads = 1;
  opts.lzmaProps.reduceSize = n;
  opts.lzmaProps.mc = level == 1 ? 4 : level >= 5 ? 32 : 16;
  opts.lzmaProps.fb = level == 1 ? 24 : 32;
  opts.blockSize = LZMA2_ENC_PROPS_BLOCK_SIZE_SOLID;
  if (Lzma2Enc_SetProps(encoder,&opts) != SZ_OK) return 0;
  Lzma2Enc_SetDataSize(encoder,n);
  size_t size = cap;
  if (Lzma2Enc_Encode2(encoder,NULL,out,&size,NULL,in,n,NULL) != SZ_OK ||
      size < 2 || out[size-1] != 0) return 0;
  return size-1;
}

API unsigned encode_block(const Byte *in, unsigned length, Byte *out, unsigned cap,
                          unsigned dict, unsigned level, int media) {
  size_t offset = 0;
  const size_t step = 1u << 17;
  const unsigned threshold = (level == 1 ? 32 : 9);
  for (size_t i=0; i<length;) {
    size_t end = i;
    while (end < length) {
      const size_t n = (length-end) < step ? length-end : step;
      if (media && dense(in+end,n,threshold) &&
          dense(in+end+(n-8192)/2,8192,threshold) &&
          dense(in+end+n-8192,8192,threshold)) break;
      end += n;
    }
    if (end > i) {
      const size_t size = encodeRun(in+i, end-i, out+offset, cap-offset, dict, level);
      if (!size) return 0;
      offset += size;
      i = end;
    }
    // Standard uncompressed LZMA2 chunks (control 1, reset dictionary).
    if (i < length) {
      end = (length-i) < step ? length : i + step;
      while (i < end) {
        const size_t n = (end-i) < 65536 ? end-i : 65536;
        if (offset + 3 + n > cap) return 0;
        out[offset++] = 1;
        out[offset++] = (Byte)((n-1) >> 8);
        out[offset++] = (Byte)(n-1);
        memcpy(out+offset,in+i,n);
        offset += n;
        i += n;
      }
    }
  }
  return (unsigned)offset;
}

// Streaming checksums for the file details panel, also for local file:// pages.
static CSha256 fileDigest;
API void digest_begin() { Sha256_Init(&fileDigest); }
API void digest_push(const Byte *buf, unsigned length) { Sha256_Update(&fileDigest, buf, length); }
API void digest_end(Byte *out) { Sha256_Final(&fileDigest, out); }
