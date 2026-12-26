// r4456: 25.15. Preloaded into one disposable PostgreSQL server only. Adds the
// whole seconds in GRIDEX_TEST_CLOCK_FILE to its wall clock. The clock keeps
// running, and monotonic time and every other process stay untouched.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <fcntl.h>
#include <stdlib.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

static long offset(void) {
  const char *path = getenv("GRIDEX_TEST_CLOCK_FILE");
  char text[16];
  int file = path ? open(path, O_RDONLY | O_CLOEXEC) : -1;
  if (file < 0) abort();
  ssize_t size = read(file, text, sizeof text - 1);
  close(file);
  if (size < 1) abort();
  text[size] = 0;
  char *end;
  long seconds = strtol(text, &end, 10);
  if (end == text || (*end && *end != '\n') || seconds < 0 || seconds > 366L * 86400) abort();
  return seconds;
}

int clock_gettime(clockid_t id, struct timespec *value) {
  static int (*real)(clockid_t, struct timespec *);
  if (!real) real = dlsym(RTLD_NEXT, "clock_gettime");
  int result = real(id, value);
  if (!result && (id == CLOCK_REALTIME || id == CLOCK_REALTIME_COARSE)) value->tv_sec += offset();
  return result;
}

int gettimeofday(struct timeval *restrict value, void *restrict zone) {
  (void)zone;
  struct timespec now;
  if (clock_gettime(CLOCK_REALTIME, &now)) return -1;
  value->tv_sec = now.tv_sec;
  value->tv_usec = now.tv_nsec / 1000;
  return 0;
}

time_t time(time_t *value) {
  struct timespec now;
  if (clock_gettime(CLOCK_REALTIME, &now)) return -1;
  if (value) *value = now.tv_sec;
  return now.tv_sec;
}
