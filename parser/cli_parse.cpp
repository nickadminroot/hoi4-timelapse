#include "export.hpp"
#include <chrono>
#include <iostream>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
using namespace hoi4;
int main(int argc, char **argv) try {
  if (argc == 3 && std::string_view(argv[1]) == "--deployment-stock") {
    // Read one uncompressed save supplied by the replay library. Output
    // only occupied queues, as tag / model / raw amount, one per line.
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
