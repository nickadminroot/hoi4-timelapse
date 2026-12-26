#include "pockets.hpp"
#include "geo.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <optional>
#include <set>
#include <span>
#include <stdexcept>
#include <unordered_map>

namespace hoi4 {
namespace {
// A front can straddle a continent boundary. Compare only compatible portions,
// on both sides, even where one continuous landmass spans several continents.
using Region = std::array<int, 4>;
Region region(const Map &m, int a, int b) {
  Region result{};
  for (int i : {0, 2}) {
    auto it = m.provinces.find(i ? b : a);
    if (it != m.provinces.end()) {
      result[i] = it->second.landmass;
      result[i + 1] = it->second.continent;
    }
  }
  return result;
}

// Compatibility with maps that retained only the sorted province pair.
template <class T> int positive_province(const T &s) {
  if constexpr (requires { s.positive; })
    return s.positive;
  return 0;
}

struct Edge {
  int x, y, dx, dy; // one pixel edge, east or south, top-left origin
  int border, a, b, positive;
  Region region;
};
struct Section {
  int owner, pocket; // original front index and result index (-1 if open)
  vector<Edge> edges;
};

// Without a pixel witness a convex corner still identifies its inside cell,
// and a concave one its outside cell. Both incident edges share that province.
// For a single pair all the way around, use province positions as a last
// resort. Cast the ray north, so even a ring crossing x=0 needs no unwrapping.
int side_vote(const Map &m, const vector<Edge> &ring) {
  int vote = 0;
  for (size_t i = 0; i < ring.size(); ++i) {
    auto &e = ring[i];
    auto &f = ring[(i + 1) % ring.size()];
    int turn = e.dx * f.dy - e.dy * f.dx;
    vote += turn * (int(e.a == f.a) - int(e.b == f.b));
  }
  if (vote)
    return vote;
  auto inside = [&](int id) {
    auto it = m.provinces.find(id);
    if (it == m.provinces.end())
      return false;
    auto p = it->second.center;
    bool in = false;
    for (auto &e : ring)
      if (e.dx && e.x == int(p.x) && e.y <= p.y)
        in = !in;
    return in;
  };
  std::set<int> seen;
  for (auto &e : ring) {
    if (seen.insert(e.a).second && inside(e.a))
      ++vote;
    if (seen.insert(e.b).second && inside(e.b))
      --vote;
  }
  return vote;
}

struct Vertex {
  std::array<int, 4> out{-1, -1, -1, -1}; // clockwise E,S,W,N
  int path = -1;
};

// Half-edge traversal on a cylinder. Expand only the hostile segments, never
// the whole map. A junction in the middle of a compressed run is a vertex too.
struct Contours {
  int width;
  vector<Edge> edges;
  std::unordered_map<int, Vertex> vertices;
  // Arc 2*i follows edges[i], 2*i+1 reverses it.
  int direction(int arc) const { return edges[arc / 2].dy + 2 * (arc & 1); }
  Vertex &origin(int arc) {
    auto &e = edges[arc / 2];
    int rev = arc & 1;
    return vertices[(e.y + rev * e.dy) * width + (e.x + rev * e.dx) % width];
  }
  Contours(const Map &m, const Front &front) : width(m.width) {
    for (auto [index, a] : front.edges) {
      auto &border = m.borders.at(index);
      int b = border.a == a ? border.b : border.a;
      auto place = region(m, a, b);
      for (auto &s : border.segments) {
        int dx = s.dx > 0, dy = s.dy > 0;
        for (int k = 0; k < s.dx + s.dy; ++k) {
          int arc = int(edges.size()) * 2;
          edges.push_back({(s.x + k * dx) % width, s.y + k * dy, dx, dy, index,
                           a, b, positive_province(s), place});
          for (int i : {arc, arc + 1})
            origin(i).out[direction(i)] = i;
        }
      }
    }
  }

  template <class Emit> void walk(Emit emit) {
    vector<bool> used(edges.size() * 2);
    vector<int> path;
    for (int arc = 0; arc < int(used.size()); ++arc) {
      int current = arc;
      while (!used[current]) {
        used[current] = true;
        origin(current).path = int(path.size());
        path.push_back(current);
        auto &v = origin(current ^ 1);
        // Split the walk at repeated vertices. Spurs and bridges backtrack
        // with zero area, and two loops touching at a corner stay separate.
        if (v.path >= 0) {
          auto tail = std::span(path).subspan(v.path);
          if (tail.size() >= 4)
            emit(tail);
          size_t keep = v.path;
          for (int i : tail)
            origin(i).path = -1;
          path.resize(keep);
        }
        // Keep the face on the right, taking a U-turn only at a dead end.
        int dir = direction(current);
        for (int turn : {1, 0, 3, 2}) {
          int next = v.out[(dir + turn) % 4];
          if (next >= 0) {
            current = next;
            break;
          }
        }
      }
    }
  }
};

void split(const Map &m, const Front &f, int owner, double scale,
           vector<Pocket> &pockets, vector<Section> &lines) {
  Contours graph(m, f);
  vector<bool> closed(graph.edges.size());
  graph.walk([&](std::span<const int> arcs) {
    // -integral(y dx) is exact for an orthogonal clockwise polygon in BMP
    // coordinates. A circuit winding around the world encloses no pocket.
    int64_t area = 0;
    int winding = 0;
    for (int arc : arcs) {
      auto &e = graph.edges[arc / 2];
      int dx = (arc & 1) ? -e.dx : e.dx;
      area -= int64_t(e.y) * dx;
      winding += dx;
    }
    if (area <= 0 || winding)
      return;
    Section ring{owner, int(pockets.size()), {}};
    ring.edges.reserve(arcs.size());
    std::set<int> borders;
    int vote = 0;
    for (int arc : arcs) {
      auto e = graph.edges[arc / 2];
      if (arc & 1) {
        e.dx = -e.dx;
        e.dy = -e.dy;
      }
      // The cell at the segment's (x, y) is on the right going E or N.
      if (e.positive)
        vote += ((e.dx > 0 || e.dy < 0) == (e.positive == e.a)) ? 1 : -1;
      borders.insert(e.border);
      closed[arc / 2] = true;
      ring.edges.push_back(e);
    }
    if (!vote)
      vote = side_vote(m, ring.edges);
    string side = vote > 0 ? f.a : vote < 0 ? f.b : "";
    pockets.push_back({0,
                       side,
                       area * scale * scale,
                       -1,
                       false,
                       {borders.begin(), borders.end()}});
    lines.push_back(std::move(ring));
  });
  Section open{owner, -1, {}};
  for (size_t i = 0; i < closed.size(); ++i)
    if (!closed[i])
      open.edges.push_back(graph.edges[i]);
  if (!open.edges.empty())
    lines.push_back(std::move(open));
}

// Exact separation of closed unit intervals on the raster, with x periodic.
// The stored (x,y) is always the low endpoint, also for a reversed half-edge.
double distance2(const Section &a, const Section &b, int width, double best) {
  for (auto &s : a.edges)
    for (auto &t : b.edges) {
      if (s.region != t.region)
        continue;
      int dy =
          std::max({0, s.y - t.y - std::abs(t.dy), t.y - s.y - std::abs(s.dy)});
      if (double(dy) * dy >= best)
        continue;
      int l = s.x - t.x - std::abs(t.dx), r = t.x - s.x - std::abs(s.dx);
      int dx = std::min(std::max({0, l, r}), width + std::min(l, r));
      best = std::min(best, double(dx) * dx + double(dy) * dy);
      if (!best)
        return 0;
    }
  return best;
}
// An open front may end on the coast, a lake, a neutral border or impassable
// terrain. Only same-side, active, passable land participates in the flood
// fill. This also prevents a neutral faction member from joining two salients.
struct LandComponents {
  geo::Dsu connected;
  vector<double> area;
  // Coastal adjacency across a passable, same-side border meeting the water.
  // Traversing this graph can round a bay, but cannot cross a strait.
  map<Pair, vector<int>> coast;
  LandComponents(const Map &m, const Frame &f, double km)
      : connected(m.provinces.rbegin()->first + 1),
        area(connected.parent.size()) {
    vector<int> sides(area.size());
    map<string, int> ids;
    for (auto &[id, p] : m.provinces) {
      if (!p.land || !p.state || p.blocked)
        continue;
      auto &tag = f.controller(id, m);
      if (tag.empty())
        continue;
      auto &country = f.countries.at(tag);
      if (country.fighting)
        sides[id] =
            ids.emplace(country.side(tag), ids.size() + 1).first->second;
    }
    for (auto &border : m.borders)
      if (sides[border.a] && sides[border.a] == sides[border.b])
        connected.join(border.a, border.b);
    for (auto &[id, p] : m.provinces)
      if (sides[id])
        area[connected.find(id)] += p.pixels * km * km;
  }
  void index_coasts(const Map &m, const std::set<int> &waters) {
    if (waters.empty())
      return;
    for (auto &border : m.borders) {
      int a = border.a, b = border.b;
      if (connected.find(a) != connected.find(b))
        continue;
      for (auto &s : border.segments)
        geo::ends(s, m.width, [&](int v) {
          if (auto it = m.shores.find(v); it != m.shores.end())
            for (int water : it->second)
              if (waters.contains(water)) {
                coast[{water, a}].push_back(b);
                coast[{water, b}].push_back(a);
              }
        });
    }
  }
  bool follows(const Map &m, int a, int b, int water, double max_px) {
    if (a == b)
      return true;
    if (connected.find(a) != connected.find(b))
      return false;
    // Bounded distance along the bank, to avoid joining distant shores of
    // a large sea tile just because their land is connected far inland.
    map<int, double> dist{{a, 0}};
    std::set<std::pair<double, int>> todo{{0, a}};
    while (!todo.empty()) {
      auto [d, u] = *todo.begin();
      todo.erase(todo.begin());
      if (u == b)
        return true;
      Point p = m.provinces.at(u).center;
      for (int v : coast[{water, u}]) {
        Point q = m.provinces.at(v).center;
        double dx = std::abs(q.x - p.x);
        double length = d + std::hypot(std::min(dx, m.width - dx), q.y - p.y);
        if (length <= max_px && (!dist.contains(v) || dist.at(v) > length)) {
          if (dist.contains(v))
            todo.erase({dist.at(v), v});
          dist[v] = length;
          todo.emplace(length, v);
        }
      }
    }
    return false;
  }
  double surface(const Section &s, bool a) {
    std::set<int> roots;
    for (auto &e : s.edges)
      roots.insert(connected.find(a ? e.a : e.b));
    double total = 0;
    for (int root : roots)
      total += area[root];
    return total;
  }
};
struct Tip {
  int x, y, water;
  const Edge *edge;
};
vector<Tip> ends_at_water(const Map &m, const Section &s) {
  std::unordered_map<int, const Edge *> ends;
  for (auto &e : s.edges)
    for (int k : {0, 1}) {
      int v = (e.y + k * e.dy) * m.width + (e.x + k * e.dx) % m.width;
      if (!ends.emplace(v, &e).second)
        ends.erase(v);
    }
  vector<Tip> result;
  for (auto &[v, e] : ends)
    if (auto w = m.shores.find(v); w != m.shores.end())
      for (int id : w->second)
        result.push_back({v % m.width, v / m.width, id, e});
  return result;
}

// A third belligerent may interrupt a continuous front on the same flank.
// Follow actual combat pixels of that country between the two endpoints.
// Never absorb this country's contacts or assign its units to another pair.
double interruption(const Map &m, LandComponents &land,
                    const vector<Front> &fronts, const vector<Section> &lines,
                    const Section &a, const Section &b, double limit) {
  const auto &f = fronts[a.owner];
  const double inf = std::numeric_limits<double>::infinity();
  auto nodes = [&](const Edge &e) -> Pair {
    return {e.y * m.width + e.x,
            (e.y + e.dy) * m.width + (e.x + e.dx) % m.width};
  };
  auto ends = [&](const Section &s) {
    map<int, const Edge *> result;
    for (auto &e : s.edges) {
      auto [u, v] = nodes(e);
      for (int k : {u, v})
        if (!result.emplace(k, &e).second)
          result.erase(k);
    }
    return result;
  };
  const auto left = ends(a), right = ends(b);
  if (left.empty() || right.empty())
    return inf;
  double best = inf;
  for (auto &bridge : lines) {
    const auto &g = fronts[bridge.owner];
    if ((f.a == g.a && f.b == g.b) ||
        (f.a != g.a && f.a != g.b && f.b != g.a && f.b != g.b))
      continue;
    // The interruption must itself form a short, contiguous contact.
    if (bridge.edges.size() > limit)
      continue;
    auto tips = ends(bridge);
    if (tips.size() != 2)
      continue;
    for (auto [x, unused] : tips) {
      if (!left.contains(x))
        continue;
      for (auto [y, other] : tips) {
        if (x == y || !right.contains(y))
          continue;
        auto &u = *left.at(x);
        auto &v = *right.at(y);
        if (u.region != v.region ||
            land.connected.find(u.a) != land.connected.find(v.a) ||
            land.connected.find(u.b) != land.connected.find(v.b))
          continue;
        int dx = std::abs(x % m.width - y % m.width);
        best = std::min(best, std::hypot(std::min(dx, m.width - dx),
                                         x / m.width - y / m.width));
      }
    }
  }
  return best;
}

// Join interrupted major lines first. Require the same water body at both
// endpoints and continuity by land on both sides of a lake. A short fjord can
// also cut off one shore entirely: in that case require a continuous
// occupied shoreline on the opposite bank. Never draw a fictitious combat edge
// across the water.
void geography(const Map &m, LandComponents &land, const vector<Front> &fronts,
               vector<Section> &lines, vector<Pocket> &pockets, double km,
               double max_area, double max_gap, geo::Dsu &main) {

  vector<vector<Tip>> endpoints(lines.size());
  std::set<int> waters;
  for (size_t i = 0; i < lines.size(); ++i) {
    auto &line = lines[i];
    if (line.pocket >= 0)
      continue;
    double a = land.surface(line, true), b = land.surface(line, false),
           size = std::min(a, b);
    // Report near misses above the limit as well as merged open pockets.
    if (size > 0 && size <= std::max(2 * max_area, 80000.)) {
      auto &f = fronts[line.owner];
      std::set<int> borders;
      for (auto &e : line.edges)
        borders.insert(e.border);
      line.pocket = pockets.size();
      pockets.push_back({0,
                         a < b ? f.a : f.b,
                         size,
                         -1,
                         false,
                         {borders.begin(), borders.end()},
                         "salient"});
      if (size <= max_area)
        continue;
    }
    endpoints[i] = ends_at_water(m, line);
    for (auto &tip : endpoints[i])
      if (!m.provinces.at(tip.water).lake)
        waters.insert(tip.water);
  }
  land.index_coasts(m, waters);
  for (size_t i = 0; i < lines.size(); ++i) {
    auto &line = lines[i];
    for (size_t j = 0; j < i; ++j) {
      auto &other = lines[j];
      auto &f = fronts[line.owner];
      auto &g = fronts[other.owner];
      if (f.a != g.a || f.b != g.b ||
          main.find(line.owner) == main.find(other.owner))
        continue;
      double best = std::numeric_limits<double>::infinity();
      bool lake = false;
      for (auto &u : endpoints[i])
        for (auto &v : endpoints[j]) {
          if (u.water != v.water || u.edge->region != v.edge->region)
            continue;
          bool inland = m.provinces.at(u.water).lake;
          auto &a = *u.edge;
          auto &b = *v.edge;
          if (inland) {
            if (land.connected.find(a.a) != land.connected.find(b.a) ||
                land.connected.find(a.b) != land.connected.find(b.b))
              continue;
          }
          int dx = std::abs(u.x - v.x);
          double dist = std::hypot(std::min(dx, m.width - dx), u.y - v.y) * km;
          if (!inland && dist <= max_gap && dist < best) {
            double limit = std::min(max_gap, dist * 1.7 + 60) / km;
            if (!land.follows(m, a.a, b.a, u.water, limit) &&
                !land.follows(m, a.b, b.b, u.water, limit))
              continue;
          }
          if (dist < best &&
              dist <= (inland ? std::min(max_gap, 300.) : max_gap)) {
            best = dist;
            lake = inland;
          }
        }
      bool interrupted = false;
      if (!std::isfinite(best) && line.pocket < 0 && other.pocket < 0 &&
          max_gap > 0) {
        best = interruption(m, land, fronts, lines, line, other, max_gap / km) *
               km;
        interrupted = std::isfinite(best);
      }
      if (std::isfinite(best)) {
        main.join(line.owner, other.owner);
        std::set<int> borders;
        for (auto &e : line.edges)
          borders.insert(e.border);
        pockets.push_back({line.owner + 1,
                           "",
                           0,
                           best,
                           true,
                           {borders.begin(), borders.end()},
                           interrupted ? "third"
                           : lake      ? "lake"
                                       : "bay"});
      }
    }
  }
}
} // namespace

vector<Pocket> group_pockets(const Map &m, vector<Front> &fronts,
                             double km_per_px, double max_area, double max_gap,
                             const Frame *frame) {
  if (fronts.empty())
    return {};
  if (m.width <= 0 || !(km_per_px > 0) || !std::isfinite(km_per_px) ||
      !(max_area >= 0) || !(max_gap >= 0) || !std::isfinite(max_gap) ||
      !std::isfinite(max_area))
    throw std::invalid_argument("Invalid pocket map scale or threshold");
  vector<Pocket> pockets;
  vector<Section> lines;
  for (int i = 0; i < int(fronts.size()); ++i)
    split(m, fronts[i], i, km_per_px, pockets, lines);
  geo::Dsu main(fronts.size());
  std::optional<LandComponents> land;
  if (frame) {
    land.emplace(m, *frame, km_per_px);
    geography(m, *land, fronts, lines, pockets, km_per_px, max_area, max_gap,
              main);
  }
  vector<size_t> length(fronts.size());
  auto minor = [&](const Section &s) {
    return s.pocket >= 0 && pockets[s.pocket].area_km2 <= max_area;
  };
  for (auto &line : lines) {
    line.owner = main.find(line.owner);
    if (!minor(line))
      length[line.owner] += line.edges.size();
  }
  // A minor section must be close to a main line on its own merits. Never
  // relay via another small pocket. Keep shared corners together.
  vector<int> target(fronts.size(), -1);
  for (auto &line : lines) {
    int from = line.owner;
    if (line.pocket < 0) {
      target[from] = from;
      continue;
    }
    auto &p = pockets[line.pocket];
    double best = std::numeric_limits<double>::infinity();
    int host = from;
    for (auto &other : lines) {
      auto &a = fronts[from];
      auto &b = fronts[other.owner];
      if (&line == &other || a.a != b.a || a.b != b.b || minor(other))
        continue;
      if (other.pocket >= 0 && pockets[other.pocket].kind == "ring") {
        if (pockets[other.pocket].area_km2 <= p.area_km2)
          continue;
      } else if (length[other.owner] <= line.edges.size() &&
                 !(land && p.kind == "salient" && minor(line) &&
                   other.pocket >= 0 &&
                   pockets[other.pocket].area_km2 > max_area))
        continue;
      double d = distance2(line, other, m.width, best);
      if (d < best) {
        best = d;
        host = other.owner;
      }
    }
    if (std::isfinite(best))
      p.gap_km = std::sqrt(best) * km_per_px;
    if (!minor(line) || p.gap_km > max_gap ||
        (target[from] >= 0 && target[from] != host))
      host = from;
    target[from] = host;
  }
  // After the collapse of a front there may be several small isolated
  // pockets, but no longer a major line in range. Pick the largest remaining
  // pocket as the local anchor. Require continuous surrounding territory and
  // a direct, in-range gap to the anchor. Do not chain through other pockets.
  if (land && max_gap > 0) {
    vector<const Section *> left, anchors;
    vector<int> parts(fronts.size());
    for (const auto &line : lines)
      ++parts[line.owner];
    for (const auto &line : lines) {
      if (minor(line) && parts[line.owner] == 1 &&
          target[line.owner] == line.owner &&
          !pockets[line.pocket].side.empty())
        left.push_back(&line);
    }
    std::stable_sort(left.begin(), left.end(), [&](auto a, auto b) {
      return pockets[a->pocket].area_km2 > pockets[b->pocket].area_km2;
    });
    for (auto line : left) {
      auto &p = pockets[line->pocket];
      const auto &f = fronts[line->owner];
      bool inside_a = p.side == f.a;
      auto outside = [&](const Section *s) {
        const auto &edge = s->edges.front();
        return land->connected.find(inside_a ? edge.b : edge.a);
      };
      double best = std::numeric_limits<double>::infinity();
      int owner = line->owner;
      for (auto anchor : anchors) {
        const auto &g = fronts[anchor->owner];
        if (f.a != g.a || f.b != g.b ||
            p.side != pockets[anchor->pocket].side ||
            outside(line) != outside(anchor))
          continue;
        double d = distance2(*line, *anchor, m.width, best);
        if (d < best) {
          best = d;
          owner = anchor->owner;
        }
      }
      double gap = std::sqrt(best) * km_per_px;
      if (gap <= max_gap) {
        target[line->owner] = owner;
        p.gap_km = gap;
      } else
        anchors.push_back(line);
    }
  }
  vector<vector<Pair>> grouped(fronts.size());
  vector<int> ids(fronts.size());
  int n = 0;
  for (int i = 0; i < int(fronts.size()); ++i) {
    int root = main.find(i);
    target[i] = target[root] < 0 ? root : target[root];
    if (target[i] == i)
      ids[i] = ++n;
    auto &dst = grouped[target[i]];
    auto &src = fronts[i].edges;
    if (dst.empty())
      dst = std::move(src);
    else
      dst.insert(dst.end(), src.begin(), src.end());
  }
  for (auto &p : pockets)
    if (p.front)
      p.front = ids[target[p.front - 1]];
  for (auto &line : lines)
    if (line.pocket >= 0) {
      auto &p = pockets[line.pocket];
      p.front = ids[target[line.owner]];
      p.joined = target[line.owner] != line.owner;
    }
  for (int i = 0; i < int(fronts.size()); ++i) {
    fronts[i].id = ids[i];
    fronts[i].edges = std::move(grouped[i]);
  }
  std::erase_if(fronts, [](const Front &front) { return !front.id; });
  return pockets;
}
} // namespace hoi4
