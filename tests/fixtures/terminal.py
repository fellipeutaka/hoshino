"""Run a command in a pseudo-terminal and exit when it does."""

import os
import pty
import select
import sys

pid, terminal = pty.fork()

if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])

sources = [0, terminal]

while True:
    ready, _, _ = select.select(sources, [], [])

    if terminal in ready:
        try:
            output = os.read(terminal, 4096)
        except OSError:
            output = b""

        if not output:
            break

        os.write(1, output)

    if 0 in ready:
        typed = os.read(0, 4096)

        if typed:
            os.write(terminal, typed)
        else:
            sources.remove(0)

_, status = os.waitpid(pid, 0)
sys.exit(status >> 8)
