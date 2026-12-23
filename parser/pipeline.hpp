#pragma once
#include "hoi4.hpp"
namespace hoi4 {
string digest(const string &bytes);
struct Source {
  string name, sha256;
  size_t bytes;
  int index;
};
struct Options {
  int jobs = 4;
  Land mode = Land::Both;
  Path manifest;
  Geography geography{};
};
using FrameCallback = std::function<void(const Source &, Frame &&)>;
void analyze(const Path &input, const Names &dictionary, const Map &world,
             const Options &options, const FrameCallback &consume);
} // namespace hoi4
