#include "export.hpp"
#include "nation_reader.hpp"
#include "supply.hpp"
#include <chrono>
#include <iostream>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
using namespace hoi4;
namespace {
// The index keeps battalion counts, not positions. Read just the designer
// blocks from a verified save, using the same dictionary as at import.
void division_grid(View bytes, const Names &names) {
  struct Cell {
    string group, type;
    int64_t x = -1, y = -1;
  };
  Reader r(bytes);
  NationReader reader{r, names};
  r.each(
      [&](Token root, Token value) {
        if (!value.object() || reader.label(root) != "division_templates")
          return;
        r.each([&](Token key, Token entry) {
          if (!entry.object() || reader.label(key) != "division_template")
            return;
          int id = 0;
          bool hq = false;
          vector<Cell> cells;
          r.each([&](Token k, Token v) {
            auto name = reader.label(k);
            if (name == "id")
              id = reader.id(v);
            else if (name == "is_army_hq")
              hq = v.num() != 0;
            else if (name == "regiments" || name == "support" ||
                     name == "regimental_support") {
              if (!v.object())
                r.fail("Invalid formation group");
              r.each([&](Token unit, Token block) {
                Cell cell{name, reader.label(unit)};
                if (!block.object() ||
                    cell.type.find_first_of("\t\r\n") != string::npos)
                  r.fail("Invalid formation cell");
                r.each([&](Token field, Token n) {
                  auto axis = reader.label(field);
                  if (axis == "x")
                    cell.x = n.num();
                  if (axis == "y")
                    cell.y = n.num();
                });
                cells.push_back(std::move(cell));
              });
            }
          });
          // HQs have their own designer and limits. Keep missing coordinates
          // distinct from the first row/column, which are both zero.
          if (id)
            for (const auto &c : cells)
              std::cout << id << '\t' << (hq ? "hq:" : "") << c.group << '\t'
                        << c.type << '\t' << c.x << '\t' << c.y << '\n';
        });
      },
      true);
}
} // namespace
int main(int argc, char **argv) try {
  bool grid = argc == 5 && View(argv[1]) == "--division-grid" &&
              View(argv[3]) == "--tokens";
  bool supply = argc == 3 && View(argv[1]) == "--division-supply";
  bool conversions = argc == 3 && View(argv[1]) == "--equipment-conversions";
  bool leases = argc == 3 && View(argv[1]) == "--lend-lease";
  if (grid || supply || conversions || leases ||
      (argc == 3 && View(argv[1]) == "--deployment-stock")) {
    // Read one uncompressed save supplied by the replay library.
    auto size = std::stoul(argv[2]);
    if (!size || size > 512u << 20)
      throw std::runtime_error("Invalid save size");
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
#endif
    std::ios::sync_with_stdio(false);
    string data(size, '\0');
    if (!std::cin.read(data.data(), size))
      throw std::runtime_error("Truncated save");
    if (leases) {
      for (const auto &l : lend_lease(data)) {
        for (const auto *field : {&l.field, &l.tag, &l.partner})
          if (field->find_first_of("\t\r\n") != string::npos)
            throw std::runtime_error("Invalid lend-lease field");
        std::cout << l.field << '\t' << l.tag << '\t' << l.partner << '\t'
                  << l.agreement << '\t' << l.since << '\t' << l.model << '\t'
                  << l.raw << '\n';
      }
      return 0;
    }
    if (conversions) {
      for (const auto &[tag, lines] : equipment_conversions(data)) {
        if (tag.find_first_of("\t\r\n") != string::npos)
          throw std::runtime_error("Invalid production tag");
        for (const auto &[line, model] : lines)
          std::cout << tag << '\t' << line << '\t' << model << '\n';
      }
      return 0;
    }
    if (supply) {
      division_supply(data, std::cout);
      return 0;
    }
    if (grid) {
      division_grid(data, load_tokens(argv[4]));
      return 0;
    }
    for (const auto &[tag, equipment] : deployment_stock(data))
      for (const auto &[model, amount] : equipment)
        std::cout << tag << '\t' << model << '\t' << amount << '\n';
    return 0;
  }
  if (argc < 2 || string(argv[1]) == "--help") {
    std::cout << "hoi4-parse INPUT --game GAME [--mod MOD ...] [--tokens TSV] "
                 "[--manifest SHA256SUMS]\n  [--land both|continent|landmass] "
                 "[--km-per-pixel 7.114] [--pocket-area 40000] "
                 "[--pocket-distance 1000]\n  [--jobs 4] [--output "
                 "NEW.sqlite]\nWithout --output, print a "
                 "TSV summary in capture order.\n";
    return argc < 2 ? 1 : 0;
  }
  Options opt;
  Path input = argv[1], game, output, dict = DICTIONARY;
  vector<Path> mods;
  for (int i = 2; i < argc; i += 2) {
    string flag = argv[i];
    if (i + 1 >= argc)
      throw std::runtime_error("Missing value for " + flag);
    string val = argv[i + 1];
    if (flag == "--game")
      game = val;
    else if (flag == "--mod")
      mods.emplace_back(val);
    else if (flag == "--output")
      output = val;
    else if (flag == "--tokens")
      dict = val;
    else if (flag == "--manifest")
      opt.manifest = val;
    else if (flag == "--jobs")
      opt.jobs = std::stoi(val);
    else if (flag == "--km-per-pixel")
      opt.geography.km_per_px = std::stod(val);
    else if (flag == "--pocket-area")
      opt.geography.max_area = std::stod(val);
    else if (flag == "--pocket-distance")
      opt.geography.max_gap = std::stod(val);
    else if (flag == "--land") {
      if (val == "continent")
        opt.mode = Land::Continent;
      else if (val == "landmass")
        opt.mode = Land::Landmass;
      else if (val != "both")
        throw std::runtime_error("Invalid land filter");
    } else
      throw std::runtime_error("Unknown option " + flag);
  }
  if (game.empty())
    throw std::runtime_error("Missing --game");
  auto start = std::chrono::steady_clock::now();
  auto names = load_tokens(dict);
  auto m = load_map(game, mods);
  if (!output.empty())
    export_sqlite(input, output, names, m, opt);
  else {
    std::cout
        << "frame\tdate\thours\tdivisions\twings\tfronts\twar_pairs\tsource\n";
    analyze(input, names, m, opt, [](auto &s, const auto &f) {
      size_t d = 0;
      for (auto &u : f.units)
        d += u.kind == 'D';
      std::cout << s.index << '\t' << game_date(f.date) << '\t' << f.date
                << '\t' << d << '\t' << f.units.size() - d << '\t'
                << f.fronts.size() << '\t' << f.wars.size() << '\t' << s.name
                << '\n';
    });
  }
  std::cerr << "Done in "
            << std::chrono::duration<double>(std::chrono::steady_clock::now() -
                                             start)
                   .count()
            << " s\n";
} catch (std::exception &e) {
  std::cerr << "Error: " << e.what() << "\n";
  return 1;
}
