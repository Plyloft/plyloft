/* The program Plyloft sees as the pretend claude or codex when a rehearsal
 * needs Connect. Connect gives its tools only to a tile whose process is the
 * very file it measured; a shell script that runs Node is not. So this small
 * program stays as the tile's process and runs Node under it, in the same
 * terminal. It does nothing else. Built by sandbox.mjs, for one run:
 *   cc -DNODE='"…"' -DSCRIPT='"…/pretend-cli.mjs"' -DVENDOR='"claude"'
 */
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>
#include <unistd.h>

static volatile pid_t child = 0;

static void pass(int sig) {
  if (child > 0) kill(child, sig);
}

int main(int argc, char **argv) {
  const int passed[] = {SIGHUP, SIGTERM, SIGINT};
  sigset_t all, before;
  char self[24];
  char **args = calloc((size_t)argc + 3, sizeof(char *));
  if (!args) return 97;
  args[0] = NODE;
  args[1] = SCRIPT;
  args[2] = VENDOR;
  for (int i = 1; i < argc; i++) args[i + 2] = argv[i];
  /* The log and the control files name the tile's process, which is this. */
  snprintf(self, sizeof self, "%d", (int)getpid());
  setenv("PLYLOFT_PRETEND_PID", self, 1);

  /* Nothing is lost between the fork and the moment `child` is known. */
  sigfillset(&all);
  sigprocmask(SIG_SETMASK, &all, &before);
  child = fork();
  if (child < 0) return 97;
  if (child == 0) {
    sigprocmask(SIG_SETMASK, &before, NULL);
    execv(NODE, args);
    perror("PRETEND CLI: node");
    _exit(97);
  }
  for (size_t i = 0; i < sizeof passed / sizeof *passed; i++) signal(passed[i], pass);
  sigprocmask(SIG_SETMASK, &before, NULL);

  int status = 0;
  while (waitpid(child, &status, 0) < 0) {
    /* A signal came in: it was passed on. */
  }
  return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}
