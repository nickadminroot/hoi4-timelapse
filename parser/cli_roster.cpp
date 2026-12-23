#include "pipeline.hpp"
#include "roster.hpp"
#include <deque>
#include <future>
#include <iostream>

using namespace hoi4;
namespace {
// No player names, paths or stable cross-recording identifiers in the output.
const string &tag(const string &s) {
  if (s.empty() ||
      s.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
                          "0123456789_-.") != string::npos)
    throw std::runtime_error("Invalid country tag");
  return s;
}
} // namespace

int main(int argc, char **argv) try {
  if (argc != 2)
    throw std::runtime_error("Usage: hoi4-roster RECORDING");
  using Result = std::pair<string, Roster>;
  std::deque<std::future<Result>> jobs;
  map<string, int> aliases;
  auto write = [&] {
    auto [sha, row] = jobs.front().get();
    jobs.pop_front();
    std::cout << sha << '\t' << row.present;
    for (const auto &p : row.seats) {
      int alias =
          p.user.empty()
              ? 0
              : aliases.try_emplace(p.user, aliases.size() + 1).first->second;
      std::cout << "\tP," << tag(p.tag) << ',' << alias << ',' << p.leader;
    }
    for (const auto &[country, a] : row.armies)
      std::cout << "\tA," << tag(country) << ',' << a.groups << ',' << a.orders
                << ',' << a.templates << ',' << a.targets;
    std::cout << '\n';
    if (!std::cout)
      throw std::runtime_error("Could not write roster");
  };
  read_saves(argv[1], [&](string, string bytes) {
    jobs.push_back(std::async(std::launch::async, [data = std::move(bytes)] {
      return Result{digest(data), roster(data)};
    }));
    if (jobs.size() == 4)
      write();
    return true;
  });
  while (!jobs.empty())
    write();
} catch (const std::exception &e) {
  std::cerr << e.what() << '\n';
  return 1;
}
