#include "hoi4.hpp"
#include <algorithm>
#include <archive.h>
#include <archive_entry.h>
#include <cerrno>
#include <fstream>
#include <memory>
#include <stdexcept>
#include <zstd.h>
namespace hoi4 {
namespace fs = std::filesystem;
namespace {
constexpr size_t max_bytes = 512u << 20;
using Handle = std::unique_ptr<archive, decltype(&archive_read_free)>;
void check(archive *a, int status) {
  if (status < ARCHIVE_OK) {
    auto msg = archive_error_string(a);
    throw std::runtime_error(msg ? msg : "Archive read error");
  }
}
string read_member(archive *a, archive_entry *entry) {
  auto length = archive_entry_size(entry);
  if (length < 0 || size_t(length) > max_bytes)
    throw std::runtime_error("Invalid member size");
  string b(length, 0);
  size_t off = 0;
  while (off < b.size()) {
    auto got = archive_read_data(a, b.data() + off, b.size() - off);
    if (got <= 0) {
      check(a, got);
      throw std::runtime_error("Short archive entry");
    }
    off += got;
  }
  return b;
}
bool stream(archive *a, const SaveCallback &consume, int level) {
  archive_entry *entry;
  for (;;) {
    int status = archive_read_next_header(a, &entry);
    if (status == ARCHIVE_EOF)
      break;
    check(a, status);
    if (archive_entry_filetype(entry) != AE_IFREG)
      continue;
    string name = archive_entry_pathname(entry);
    if (name.ends_with(".hoi4")) {
      if (!consume(name, read_member(a, entry)))
        return false;
    } else if (!level && name.ends_with(".zip")) {
      auto data = read_member(a, entry);
      Handle inner(archive_read_new(), archive_read_free);
      auto h = inner.get();
      archive_read_support_format_zip(h);
      check(h, archive_read_open_memory(h, data.data(), data.size()));
      if (!stream(h, consume, 1))
        return false;
      check(h, archive_read_close(h));
    }
  }
  return true;
}
// libarchive's built-in zstd filter uses the default 128 MiB window limit.
// Feed it uncompressed tar blocks so we can bound the history at 512 MiB.
struct ZstdSource {
  std::ifstream file;
  std::unique_ptr<ZSTD_DCtx, decltype(&ZSTD_freeDCtx)> decoder{
      ZSTD_createDCtx(), ZSTD_freeDCtx};
  vector<char> compressed = vector<char>(ZSTD_DStreamInSize());
  vector<char> plain = vector<char>(ZSTD_DStreamOutSize());
  ZSTD_inBuffer in{compressed.data(), 0, 0};
  size_t remaining = 1;

  explicit ZstdSource(const Path &path) : file(path, std::ios::binary) {
    if (!file)
      throw std::runtime_error("Cannot open " + path.string());
    if (!decoder || ZSTD_isError(ZSTD_DCtx_setParameter(
                        decoder.get(), ZSTD_d_windowLogMax, 29)))
      throw std::runtime_error("Cannot initialize Zstandard decoder");
  }

  static la_ssize_t read(archive *a, void *ctx, const void **block) {
    auto &s = *static_cast<ZstdSource *>(ctx);
    *block = s.plain.data();
    ZSTD_outBuffer out{s.plain.data(), s.plain.size(), 0};
    while (!out.pos) {
      if (s.in.pos == s.in.size) {
        s.file.read(s.compressed.data(), s.compressed.size());
        if (s.file.bad()) {
          archive_set_error(a, EIO, "Cannot read Zstandard archive");
          return -1;
        }
        s.in.pos = 0;
        s.in.size = s.file.gcount();
        if (!s.in.size && !s.remaining)
          return 0;
      }
      s.remaining = ZSTD_decompressStream(s.decoder.get(), &out, &s.in);
      if (ZSTD_isError(s.remaining)) {
        archive_set_error(a, EINVAL, "%s", ZSTD_getErrorName(s.remaining));
        return -1;
      }
      if (!s.in.size && !out.pos && s.remaining) {
        archive_set_error(a, EINVAL, "Truncated Zstandard archive");
        return -1;
      }
    }
    return out.pos;
  }
};
bool one(const Path &p, const SaveCallback &consume) {
  if (p.extension() == ".hoi4") {
    auto n = fs::file_size(p);
    if (n > max_bytes)
      throw std::runtime_error("Save larger than 512 MiB");
    std::ifstream file(p, std::ios::binary);
    string data(n, 0);
    if (!file.read(data.data(), n))
      throw std::runtime_error("Short read: " + p.string());
    return consume(p.filename().string(), std::move(data));
  }
  std::unique_ptr<ZstdSource> zstd;
  Handle h(archive_read_new(), archive_read_free);
  auto a = h.get();
  archive_read_support_format_tar(a);
  archive_read_support_format_zip(a);
  if (p.extension() == ".zst") {
    zstd = std::make_unique<ZstdSource>(p);
    check(a,
          archive_read_open(a, zstd.get(), nullptr, ZstdSource::read, nullptr));
  } else {
    archive_read_support_filter_zstd(a);
    archive_read_support_filter_xz(a);
    check(a, archive_read_open_filename(a, p.c_str(), 1 << 18));
  }
  bool more = stream(a, consume, 0);
  // Tar stops at a zero header. Finish the Zstd frame and verify its trailer
  // on full scans, but preserve early exit for a single requested save.
  if (more && zstd) {
    const void *block;
    la_ssize_t n;
    while ((n = ZstdSource::read(a, zstd.get(), &block)) > 0) {
    }
    check(a, int(n));
  }
  check(a, archive_read_close(a));
  return more;
}
} // namespace
void read_saves(const Path &input, const SaveCallback &consume) {
  int count = 0;
  auto next = [&](string name, string bytes) {
    ++count;
    return consume(std::move(name), std::move(bytes));
  };
  if (!fs::is_directory(input))
    one(input, next);
  else if (fs::exists(input / "saves.tar.zst"))
    one(input / "saves.tar.zst", next);
  else {
    vector<Path> items;
    for (auto &e : fs::directory_iterator(input))
      if (e.is_regular_file() &&
          (e.path().extension() == ".zip" || e.path().extension() == ".hoi4"))
        items.push_back(e.path());
    std::sort(items.begin(), items.end());
    for (auto &p : items)
      if (!one(p, next))
        break;
  }
  if (!count)
    throw std::runtime_error("No .hoi4 entries in " + input.string());
}
} // namespace hoi4
