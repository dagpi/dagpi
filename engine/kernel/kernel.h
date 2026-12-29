// Shared by every part of the kernel. There is no C library: only what is declared here exists.
// Functions get addresses and numbers from JavaScript and never allocate.
#pragma once
#include <stdint.h>
#include <wasm_simd128.h>

typedef uint8_t u8;
typedef uint16_t u16;
typedef uint32_t u32;
typedef uint64_t u64;
typedef int8_t i8;
typedef int16_t i16;
typedef int32_t i32;
typedef int64_t i64;
typedef float f32;
typedef double f64;

// Visible to JavaScript under its own name.
#define API(name) __attribute__((export_name(#name)))

static inline i32 imin(i32 a, i32 b) { return a < b ? a : b; }
static inline i32 imax(i32 a, i32 b) { return a > b ? a : b; }

// Math.min and Math.max for numbers that are never NaN.
static inline f64 fmin2(f64 a, f64 b) { return a < b ? a : b; }
static inline f64 fmax2(f64 a, f64 b) { return a > b ? a : b; }

#define floor __builtin_floor
#define ceil __builtin_ceil
#define sqrt __builtin_sqrt
#define fabs __builtin_fabs

// Math.round: halves go up.
static inline f64 jsround(f64 v) { f64 c = ceil(v); return c - 0.5 > v ? c - 1 : c; }

// What storing a number in a Uint8ClampedArray does: halves go to the even neighbour.
static inline u8 clamp8(f64 v) { return v > 0 ? v < 255 ? (u8)__builtin_nearbyint(v) : 255 : 0; }

static inline void fill8(void *at, i32 v, u32 bytes) { __builtin_memset(at, v, bytes); }
static inline void copy8(void *to, const void *from, u32 bytes) { __builtin_memmove(to, from, bytes); }
