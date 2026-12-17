#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")"/.. && pwd)"
cd "$1"
export PATH="$PWD/wasi-sdk-35.0-x86_64-linux/bin:$PATH"
out="$PWD/static"
cd libarchive-3.8.11
flags=(-std=gnu17 -Oz -ffunction-sections -fdata-sections -I"$out/include" -I. -Ilibarchive -DHAVE_CONFIG_H -D__LIBARCHIVE_BUILD)
pieces=(acl blake2s_ref blake2sp_ref crc32 cryptor digest entry entry_sparse entry_stat entry_xattr options ppmd7 read read_open_memory read_support_format_rar read_support_format_rar5 string string_sprintf util virtual)
pieces+=(check_magic time)
src=("$root/scripts/seven.c")
for piece in "${pieces[@]}"; do src+=("libarchive/archive_$piece.c"); done
mkdir -p "$root/vendor"
clang "${flags[@]}" "${src[@]}" "$root/scripts/decoder.c" -L"$out/lib" -llzma -lz \
  -mexec-model=reactor -Wl,--gc-sections,--strip-all,--max-memory=100663296,-z,stack-size=1048576 \
  -o "$root/vendor/decoder.wasm"
sha256sum "$root/vendor/decoder.wasm"
node -e 'const m=new WebAssembly.Module(require("fs").readFileSync(process.argv[1]));console.log(WebAssembly.Module.imports(m),WebAssembly.Module.exports(m))' "$root/vendor/decoder.wasm"
