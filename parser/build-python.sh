#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
python_bin=${PYTHON:-$(command -v python)}
# pybind11 is header-only. No package installation in the target interpreter.
headers=$(uv run --no-project --with pybind11==3.1.0 python -m pybind11 --cmakedir)
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DHOI4_PYTHON=ON \
  -DPython_EXECUTABLE="$python_bin" -Dpybind11_DIR="$headers"
cmake --build build -j "${JOBS:-3}"
