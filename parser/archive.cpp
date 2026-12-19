#include "hoi4.hpp"
#include <algorithm>
#include <archive.h>
#include <archive_entry.h>
#include <fstream>
#include <memory>
#include <stdexcept>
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
  Handle h(archive_read_new(), archive_read_free);
  auto a = h.get();
  archive_read_support_filter_zstd(a);
  archive_read_support_filter_xz(a);
  archive_read_support_format_tar(a);
  archive_read_support_format_zip(a);
  check(a, archive_read_open_filename(a, p.c_str(), 1 << 18));
  bool more = stream(a, consume, 0);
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
