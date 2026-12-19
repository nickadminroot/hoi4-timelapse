#include "pipeline.hpp"
#include <deque>
#include <fstream>
#include <future>
#include <openssl/sha.h>
namespace hoi4 {
namespace {
string digest(const string &bytes) {
  unsigned char out[32];
  if (!SHA256(reinterpret_cast<const unsigned char *>(bytes.data()),
              bytes.size(), out))
    throw std::runtime_error("SHA256 failed");
  string s;
  for (auto v : out) {
    constexpr auto digits = "0123456789abcdef";
    s += digits[v >> 4];
    s += digits[v & 15];
  }
  return s;
}
} // namespace
void analyze(const Path &input, const Names &dict, const Map &m,
             const Options &o, const FrameCallback &consume) {
  if (o.jobs < 1 || o.jobs > 32)
    throw std::runtime_error("Expected 1..32 workers");
  vector<Tags> hashes;
  if (!o.manifest.empty()) {
    std::ifstream in(o.manifest);
    string line;
    while (getline(in, line)) {
      if (!line.empty() && line.back() == '\r')
        line.pop_back();
      if (line.size() < 67 || line.substr(64, 2) != "  ")
        throw std::runtime_error("Bad SHA256 manifest");
      hashes.emplace_back(line.substr(66), line.substr(0, 64));
    }
    if (hashes.empty())
      throw std::runtime_error("Empty or missing SHA256 manifest");
  }
  // Bounded, ordered pipeline. The caller writes one frame while later frames
  // are decoded.
  using Result = std::pair<Source, Frame>;
  std::deque<std::future<Result>> jobs;
  Timeline timeline;
  auto finish = [&] {
    auto [src, f] = jobs.front().get();
    jobs.pop_front();
    timeline.step(f);
    consume(src, std::move(f));
  };
  int n = 0;
  read_saves(input, [&](string name, string bytes) {
    int k = ++n;
    jobs.push_back(std::async(
        std::launch::async,
        [&, k, name = std::move(name), bytes = std::move(bytes)]() -> Result {
          try {
            Source src{name, digest(bytes), bytes.size(), k};
            if (!hashes.empty() && (size_t(k) > hashes.size() ||
                                    hashes[k - 1] != Tags(name, src.sha256)))
              throw std::runtime_error("Manifest mismatch");
            auto f = parse_save(bytes, dict);
            assign_fronts(m, f, o.mode, o.geography);
            return {std::move(src), std::move(f)};
          } catch (std::exception &e) {
            throw std::runtime_error(name + ": " + e.what());
          }
        }));
    if (jobs.size() >= size_t(o.jobs))
      finish();
    return true;
  });
  while (!jobs.empty())
    finish();
  if (!hashes.empty() && hashes.size() != size_t(n))
    throw std::runtime_error("Manifest contains more saves than archive");
}
} // namespace hoi4
