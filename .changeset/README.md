# Changesets

Each pull request into `dev` that changes what users get adds one file here. Run `pnpm changeset`, pick the
bump, and write one or two sentences for the changelog. Commit the file with the change.

`@kovex/core` and `@kovex/build` always carry the same version, so a changeset for one bumps both.

While Kovex is `0.x`: a breaking change is a `minor` bump and everything else is a `patch`.

How a release is cut from these files is in [`RELEASING.md`](../RELEASING.md).
