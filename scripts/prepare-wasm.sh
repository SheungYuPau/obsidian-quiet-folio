#!/usr/bin/env bash
# Rebuild the optional local decoder on x86-64 Linux. No system installation.
set -euo pipefail
mkdir -p "$1"
cd "$1"
fetch() {
  local name="${1##*/}"
  if [ ! -f "$name" ]; then curl -fLsS "https://github.com/$1" -o "$name"; fi
  echo "$2  $name" | sha256sum --check
  if [ ! -d "${name%.tar.*}" ]; then tar xf "$name"; fi
}
fetch WebAssembly/wasi-sdk/releases/download/wasi-sdk-35/wasi-sdk-35.0-x86_64-linux.tar.gz 92848e3c1e3ba924d88489232ab916af7e7ff143ae9dd5f0e437ee0ba4e88d72
fetch libarchive/libarchive/releases/download/v3.8.11/libarchive-3.8.11.tar.xz a3dc0872b1b39da34dc18ef1b944f0f11ffd37425d70ae04be679279f1cf43d2
fetch tukaani-project/xz/releases/download/v5.8.5/xz-5.8.5.tar.xz 753b33d20371fc0765e202763ef7771000b255fcb0b73951cf8c2baa86be47d2
fetch madler/zlib/releases/download/v1.4/zlib-1.4.tar.xz 4f11c512053d7bab8d9e9b89bde3575add3e4c50a383b42ef6cb837035fc5a7c
export PATH="$PWD/wasi-sdk-35.0-x86_64-linux/bin:$PATH"
export CC=clang AR=llvm-ar RANLIB=llvm-ranlib STRIP=llvm-strip
export CFLAGS="-Oz -ffunction-sections -fdata-sections" PKG_CONFIG=/bin/false
out="$PWD/static"
mkdir -p "$out"
( cd zlib-1.4
  ./configure --prefix="$out" --static
  make -j4 libz.a
  make install
)
( cd xz-5.8.5
  ./configure --host=wasm32-unknown-wasi --prefix="$out" --disable-shared --disable-threads \
   --disable-encoders --disable-xz --disable-xzdec --disable-lzmadec --disable-lzmainfo \
   --disable-scripts --disable-doc --disable-nls --disable-assembler --disable-symbol-versions
  make -C src/liblzma -j4 install
)
( cd libarchive-3.8.11
  CPPFLAGS="-I$out/include" LDFLAGS="-L$out/lib" ./configure --host=wasm32-unknown-wasi \
   --prefix="$out" --disable-shared --disable-bsdtar --disable-bsdcat --disable-bsdcpio \
   --disable-bsdunzip --disable-acl --disable-xattr --without-bz2lib --without-libb2 \
   --without-iconv --without-lz4 --without-zstd --without-openssl --without-xml2 \
   --without-cng --without-md --without-expat --disable-posix-regex-lib
  grep -E '^#define HAVE_(LIBLZMA|LIBZ) ' config.h
)
