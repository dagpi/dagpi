// The compiler turns some loops into calls to these, whatever the flags say.
#include "kernel.h"

void *memset(void *to, int v, unsigned long n) { __builtin_memset(to, v, n); return to; }
void *memcpy(void *to, const void *from, unsigned long n) { __builtin_memcpy(to, from, n); return to; }
void *memmove(void *to, const void *from, unsigned long n) { __builtin_memmove(to, from, n); return to; }
