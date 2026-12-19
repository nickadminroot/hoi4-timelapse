#pragma once
#include "hoi4.hpp"

namespace hoi4 {

// Call once on the components produced by build_fronts, before assigning units.
// Areas are pixels enclosed by each ring (including any nested rings), scaled
// by km_per_px squared. Gaps are between lines, not province or front centres.
// A small ring can join a longer open front or a larger ring above max_area.
// With frame, nearby remnants with the same enclosing side may use the
// largest remaining isolated pocket when no primary line is in range.
// A small ring never relays another ring to a distant front. Only the same
// sides on matching landmasses and continents qualify. -1 means no such host.
// Segment::positive, when provided, is the province at pixel (x, y). Without
// it the inside side is inferred from corners and province positions; an
// ambiguous contour has an empty side rather than a guessed faction.
// With frame, also match short interruptions of a continuous border at a lake
// or a bay. Find open pockets by measuring the smaller participating land
// component. Sea, neutrals and blocked borders break land connectivity.
// The returned front IDs refer to the compacted, 1-based output vector.
vector<Pocket> group_pockets(const Map &m, vector<Front> &fronts,
                             double km_per_px, double max_area = 40000,
                             double max_gap = 1000,
                             const Frame *frame = nullptr);
} // namespace hoi4
