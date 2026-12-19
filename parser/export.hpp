#pragma once
#include "pipeline.hpp"
namespace hoi4 {
void export_sqlite(const Path &input, const Path &output, const Names &names,
                   const Map &m, const Options &options);
}
