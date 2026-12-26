#include "binary.hpp"
#include "geo.hpp"
#include <charconv>
#include <cmath>
#include <fstream>
#include <sstream>
#include <unordered_map>
namespace hoi4 {
namespace fs = std::filesystem;
namespace {
string contents(const Path &p) {
  std::ifstream file(p, std::ios::binary | std::ios::ate);
  if (!file)
    throw std::runtime_error("Cannot read " + p.string());
  string b(file.tellg(), 0);
  file.seekg(0);
  if (!file.read(b.data(), b.size()))
    throw std::runtime_error("Short read " + p.string());
  return b;
}
// Lexer for the small subset of Clausewitz script used by map data and national
// definitions.
vector<string> words(View s) {
  vector<string> v;
  if (s.starts_with("\xef\xbb\xbf"))
    s.remove_prefix(3);
  while (!s.empty()) {
    if (s[0] == '#') {
      s.remove_prefix(std::min(s.size(), s.find('\n')));
      continue;
    }
    if ((unsigned char)s[0] <= 32) {
      s.remove_prefix(1);
      continue;
    }
    if (s[0] == '"') {
      s.remove_prefix(1);
      auto n = s.find('"');
      if (n == View::npos)
        throw std::runtime_error("Unclosed quoted string in map");
      v.emplace_back(s.substr(0, n));
      s.remove_prefix(n + 1);
      continue;
    }
    auto n = std::clamp(s.find_first_of("# \t\r\n{}=\""), size_t(1), s.size());
    v.emplace_back(s.substr(0, n));
    s.remove_prefix(n);
  }
  return v;
}
struct Layers {
  vector<Path> dirs;
  Path get(string path, bool required = true) const {
    for (auto i = dirs.rbegin(); i != dirs.rend(); ++i)
      if (fs::exists(*i / path))
        return *i / path;
    if (required)
      throw std::runtime_error("Map file missing: " + path);
    return {};
  }
  map<string, Path> files(string path) const {
    map<string, Path> result;
    for (auto &d : dirs) {
      if (fs::exists(d / "descriptor.mod")) {
        auto w = words(contents(d / "descriptor.mod"));
        for (size_t i = 2; i < w.size(); ++i)
          if (w[i - 2] == "replace_path" &&
              (w[i] == path || w[i] == path + "/"))
            result.clear();
      }
      if (fs::is_directory(d / path))
        for (auto &e : fs::directory_iterator(d / path))
          if (e.path().extension() == ".txt")
            result[e.path().filename().string()] = e.path();
    }
    return result;
  }
};
template <class F> void rows(const Path &p, F handle) {
  if (p.empty())
    return;
  std::ifstream in(p);
  string s;
  while (getline(in, s)) {
    if (s.starts_with("\xef\xbb\xbf"))
      s.erase(0, 3);
    if (s.empty() || s[0] == '#' || s.find(';') == string::npos)
      continue;
    vector<string> row;
    std::istringstream line(s);
    string col;
    while (getline(line, col, ';'))
      row.push_back(col);
    try {
      handle(row);
    } catch (std::exception &e) {
      throw std::runtime_error(p.string() + ": " + s + " (" + e.what() + ")");
    }
  }
}
void read_states(Map &m, const Layers &l) {
  for (auto &[filename, p] : l.files("history/states")) {
    auto w = words(contents(p));
    int depth = 0, id = 0;
    bool blocked = false;
    vector<int> prov;
    for (size_t i = 0; i < w.size(); ++i) {
      if (w[i] == "{")
        ++depth;
      if (w[i] == "}")
        --depth;
      if (depth != 1 || i + 2 >= w.size() || w[i + 1] != "=")
        continue;
      if (w[i] == "id")
        id = std::stoi(w[i + 2]);
      if (w[i] == "impassable")
        blocked = w[i + 2] == "yes";
      if (w[i] == "provinces" && w[i + 2] == "{")
        for (size_t j = i + 3; j < w.size() && w[j] != "}"; ++j)
          prov.push_back(std::stoi(w[j]));
    }
    if (!id && prov.empty())
      continue;
    if (!id || prov.empty() || !m.states.insert(id).second)
      throw std::runtime_error("Invalid or duplicate state in " + p.string());
    for (int n : prov) {
      if (!m.provinces.contains(n) || m.provinces.at(n).state)
        throw std::runtime_error("Unknown or duplicate province " +
                                 std::to_string(n) + " in " + p.string());
      auto &a = m.provinces.at(n);
      a.state = id;
      a.blocked = blocked;
    }
  }
}
int palette(string type, double x, double y, double z) {
  if (type == "HSV" || type == "hsv") {
    auto channel = [&](int i) {
      double k = std::fmod(i + x * 6, 6.);
      return 255 * z * (1 - y * std::clamp(std::min(k, 4 - k), 0., 1.));
    };
    return int(round(channel(1))) + 256 * int(round(channel(3))) +
           65536 * int(round(channel(5)));
  }
  return (int(x) * 256 + int(y)) * 256 + int(z);
}
void read_colors(Map &m, const Path &file) {
  auto w = words(contents(file));
  int depth = 0;
  string tag;
  for (size_t i = 0; i < w.size(); ++i) {
    if (w[i] == "{") {
      if (!depth && i >= 2)
        tag = w[i - 2];
      ++depth;
    } else if (w[i] == "}")
      --depth;
    else if (depth == 1 && w[i] == "color" && i + 6 < w.size() &&
             w[i + 1] == "=" && w[i + 3] == "{")
      m.colors[tag] = palette(w[i + 2], std::stod(w[i + 4]),
                              std::stod(w[i + 5]), std::stod(w[i + 6]));
  }
}
struct Pixels {
  int w, h;
  vector<int> cells;
  int at(int x, int y) const { return cells[y * w + x]; }
  int at(Point p) const {
    return at(std::clamp(int(p.x), 0, w - 1), std::clamp(int(p.y), 0, h - 1));
  }
  Pixels(Map &m, const Path &path) {
    auto b = contents(path);
    auto d = b.data();
    if (b.size() < 54 || !b.starts_with("BM") || read<int16_t>(d + 28) != 24 ||
        read<int32_t>(d + 30) != 0)
      throw std::runtime_error("Expected uncompressed 24-bit BMP: " +
                               path.string());
    w = read<int32_t>(d + 18);
    int raw = read<int32_t>(d + 22);
    auto offset = read<uint32_t>(d + 10);
    if (w < 1 || w > 65536 || !raw || raw > 32768 || raw < -32768)
      throw std::runtime_error("Bad BMP dimensions");
    h = std::abs(raw);
    int stride = (w * 3 + 3) & ~3;
    if (offset + size_t(stride) * h > b.size() || int64_t(w) * h > 200000000)
      throw std::runtime_error("Invalid BMP size");
    m.width = w;
    m.height = h;
    cells.resize(w * h);
    vector<int> rgb(1 << 24, -1);
    for (auto &[id, a] : m.provinces) {
      if (a.rgb < 0 || a.rgb > 0xffffff || rgb[a.rgb] != -1)
        throw std::runtime_error("Invalid or duplicate color on province " +
                                 std::to_string(id));
      rgb[a.rgb] = id;
    }
    struct Mean {
      int n = 0;
      double x = 0, y = 0;
    };
    vector<Mean> centers(m.provinces.rbegin()->first + 1);
    for (int y = 0; y < h; ++y) {
      auto row = (const unsigned char *)d + offset +
                 stride * (raw < 0 ? y : h - 1 - y);
      for (int x = 0; x < w; ++x, row += 3) {
        int id = rgb[row[0] + 256 * row[1] + 65536 * row[2]];
        if (id < 0)
          throw std::runtime_error("Unknown BMP color at " + std::to_string(x) +
                                   "," + std::to_string(y));
        cells[y * w + x] = id;
        auto &c = centers[id];
        c.n++;
        c.x += x + .5;
        c.y += y + .5;
      }
    }
    for (auto &[id, a] : m.provinces) {
      auto &c = centers[id];
      a.pixels = c.n;
      if (c.n)
        a.center = {c.x / c.n, c.y / c.n};
      else if (a.land)
        throw std::runtime_error("No pixels in land province " +
                                 std::to_string(id));
    }
  }
};
void boundaries(Map &m, const Pixels &img, const std::set<Pair> &blocked) {
  // Split a province pair into connected pieces before joining sides. A pair
  // can touch in multiple places.
  map<Pair, vector<Segment>> chunks;
  int n = m.provinces.rbegin()->first + 1;
  geo::Dsu land(n), basins(n);
  vector<bool> eligible(n), lake(n);
  for (auto &[id, p] : m.provinces) {
    eligible[id] = p.land && !p.blocked;
    lake[id] = p.lake;
  }
  auto add = [&](int a, int b, Segment edge) {
    if (a == b)
      return;
    // An inland lake may be split between game provinces (e.g. Saimaa).
    // Require a shared pixel edge. Keep open sea tiles separate.
    if (lake[a] && lake[b])
      basins.join(a, b);
    if (!eligible[a] || !eligible[b])
      return;
    edge.positive = a;
    if (a > b)
      std::swap(a, b);
    if (blocked.contains({a, b}))
      return;
    land.join(a, b);
    chunks[{a, b}].push_back(edge);
  };
  for (int y = 0; y < img.h; ++y)
    for (int x = 0; x < img.w; ++x) {
      int a = img.at(x, y);
      add(a, img.at(x ? x - 1 : img.w - 1, y), {x, y, 0, 1});
      if (y)
        add(a, img.at(x, y - 1), {x, y, 1, 0});
    }
  for (auto &[id, p] : m.provinces)
    if (eligible[id])
      p.landmass = land.find(id);
  for (auto &[pair, edges] : chunks) {
    geo::Dsu groups(edges.size());
    std::unordered_map<int, int> vertices;
    for (size_t j = 0; j < edges.size(); ++j)
      geo::ends(edges[j], img.w, [&](int v) {
        auto [it, newv] = vertices.emplace(v, j);
        if (!newv)
          groups.join(j, it->second);
      });
    for (auto &[v, unused] : vertices) {
      int x = v % img.w, y = v / img.w;
      for (int row : {y - 1, y})
        if (row >= 0 && row < img.h) {
          for (int col : {x ? x - 1 : img.w - 1, x}) {
            int id = img.at(col, row);
            if (!m.provinces.at(id).land) {
              id = basins.find(id);
              auto &shore = m.shores[v];
              if (std::find(shore.begin(), shore.end(), id) == shore.end())
                shore.push_back(id);
            }
          }
        }
    }
    map<int, int> index;
    for (size_t j = 0; j < edges.size(); ++j) {
      auto [it, newgroup] = index.emplace(groups.find(j), m.borders.size());
      if (newgroup)
        m.borders.push_back({pair.first, pair.second, {}});
      auto &list = m.borders[it->second].segments;
      auto s = edges[j];
      if (!list.empty()) {
        auto &p = list.back();
        if (p.positive == s.positive && p.x + p.dx == s.x &&
            p.y + p.dy == s.y && ((p.dx == 0) == (s.dx == 0))) {
          p.dx += s.dx;
          p.dy += s.dy;
          continue;
        }
      }
      list.push_back(s);
    }
  }
}
} // namespace
Map load_map(const Path &game, const vector<Path> &mods) {
  Layers l{{game}};
  for (auto &p : mods) {
    if (!fs::is_directory(p))
      throw std::runtime_error("Missing mod directory: " + p.string());
    l.dirs.push_back(p);
  }
  map<string, string> files = {{"definitions", "definition.csv"},
                               {"provinces", "provinces.bmp"},
                               {"adjacencies", "adjacencies.csv"}};
  auto def = l.get("map/default.map", false);
  if (!def.empty()) {
    auto w = words(contents(def));
    for (size_t i = 2; i < w.size(); ++i)
      if (w[i - 1] == "=" && files.contains(w[i - 2]))
        files[w[i - 2]] = w[i];
  }
  Map m;
  rows(l.get("map/" + files["definitions"]), [&](auto &c) {
    int i = std::stoi(c[0]);
    if (i == 0)
      return;
    if (i < 0 || i > 1000000 || m.provinces.contains(i))
      throw std::runtime_error("Invalid province ID");
    // Some mod maps have an extra delimiter between RGB and the province
    // type. Only shift a recognizable type and coastal flag together.
    if (c.size() >= 9 && c[4].empty() &&
        (c[5] == "land" || c[5] == "lake" || c[5] == "sea") &&
        (c[6] == "true" || c[6] == "false"))
      c.erase(c.begin() + 4);
    auto &p = m.provinces[i];
    p.id = i;
    p.land = c.at(4) == "land";
    p.lake = c.at(4) == "lake";
    p.continent = std::stoi(c.at(7));
    p.rgb = (std::stoi(c.at(1)) * 256 + std::stoi(c.at(2))) * 256 +
            std::stoi(c.at(3));
  });
  if (m.provinces.empty())
    throw std::runtime_error("Empty province table");
  read_states(m, l);
  auto countries = l.files("common/countries");
  for (auto name : {"colors.txt", "cosmetic.txt"})
    if (countries.contains(name))
      read_colors(m, countries.at(name));
  // Optional script hints. A malformed mod definition should not prevent
  // reading a save or using its map. No script or Lua code is executed.
  for (auto dir : {"common/ideas", "common/technologies",
                   "common/national_focus", "common/dynamic_modifiers"})
    for (auto &[filename, file] : l.files(dir)) {
      try {
        read_national_script(m.national_rules, words(contents(file)));
      } catch (const std::runtime_error &) {
        continue;
      }
    }
  Pixels img(m, l.get("map/" + files["provinces"]));
  auto xy = [&](auto &c) {
    return Point{std::stod(c.at(2)), img.h - std::stod(c.at(4))};
  };
  rows(l.get("map/unitstacks.txt", false), [&](auto &c) {
    if (c.at(1) != "0")
      return;
    int id = std::stoi(c[0]);
    Point p = xy(c);
    if (m.provinces.contains(id) && img.at(p) == id)
      m.provinces.at(id).center = p;
  });
  rows(l.get("map/buildings.txt", false), [&](auto &c) {
    if (c.at(1) != "air_base")
      return;
    int state = std::stoi(c[0]);
    auto p = xy(c);
    int id = img.at(p);
    if (m.provinces.at(id).state == state) {
      m.airports[state] = p;
      m.airport_province[state] = id;
    }
  });
  std::set<Pair> blocked;
  rows(l.get("map/" + files["adjacencies"], false), [&](auto &c) {
    if (c.size() > 2 && c[2] == "impassable") {
      int a = std::stoi(c[0]), b = std::stoi(c[1]);
      blocked.insert(std::minmax(a, b));
    }
  });
  boundaries(m, img, blocked);
  return m;
}
} // namespace hoi4
