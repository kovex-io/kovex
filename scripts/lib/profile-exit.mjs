// Loaded with --import by the profiler: a SIGINT exits normally, so `--cpu-prof` writes its profile.
process.on('SIGINT', () => process.exit(0))
