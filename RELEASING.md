# Releasing Kovex

`@kovex/core` and `@kovex/build` are released together, at one version, by CI. Nobody publishes from a laptop after the one-time setup below.

## Branches

- `dev` is the default branch. All work arrives by pull request into `dev`.
- `main` is the release branch. It only takes pull requests from `dev`, merged with a merge commit.
- A release is the tag `vX.Y.Z` on `main`.

## The flow

1. **A change.** Each pull request into `dev` adds a changeset: run `pnpm changeset`, pick the bump, write one or two sentences for users. A change users cannot see (CI, tests, internal docs) adds an empty one with `pnpm changeset --empty`; an empty changeset satisfies the check and holds nothing back: it starts no snapshot, no Version Packages pull request, and does not block a release. The `Changeset` check fails without it. Dependabot pull requests are exempt.
2. **On `dev`, while changesets that bump a package are pending**, two things happen after each merge:
   - `publish.yml` publishes a snapshot such as `0.2.0-dev-20261116093000` under the npm tag `dev`. Try it with `pnpm add @kovex/core@dev`. Nothing is committed and nothing is tagged.
   - `release-prs.yml` opens or updates the pull request **Version Packages** into `dev`. It removes the changeset files, bumps both versions, writes `packages/*/CHANGELOG.md` and moves the version pins in `examples/` and the `KOVEX_VERSION` constant.
3. **To release**, merge **Version Packages**. `release-prs.yml` then opens **Release vX.Y.Z** from `dev` into `main`, with the changelog text as its body. Its `Release source` check fails while a changeset that bumps a package is on `dev`, so a release that would be refused cannot be merged.
4. **Merge the release pull request.** On `main`, `publish.yml`:
   - refuses to go on while a changeset that bumps a package is present (work landed on `dev` after Version Packages was merged; merge the refreshed Version Packages first);
   - builds, type-checks, tests, packs, checks the tarballs and installs them into an empty project, in a job that cannot publish;
   - hands the tarballs to a second job that holds the npm identity and runs nothing but the upload. That job waits for the reviewer of the `npm-release` environment: approve it under "Review deployments" on the run's page. It then publishes `@kovex/core`, then `@kovex/build`, to the `latest` tag, skipping a package that is already on npm at that version;
   - creates the annotated tag `vX.Y.Z` and the GitHub Release if they do not exist.

While Kovex is `0.x`, a breaking change is a `minor` bump and everything else is a `patch`.

## When something goes wrong

- **The publish stopped part-way** (one package is on npm, the other is not, or the tag is missing): open the **Publish** workflow in the Actions tab and run it on `main`. Every step checks what is already done, so the run finishes the release.
- **A bad version is out:** `npm deprecate @kovex/core@X.Y.Z "reason"` (and the same for `@kovex/build`), then release a fix. Never unpublish.
- **The `dev` tag points at something you do not want:** `npm dist-tag add @kovex/core@<version> dev` moves it; the next snapshot moves it again.
- **A release pull request is open and more work landed on `dev`:** merge the new Version Packages pull request. The release pull request updates itself to the new version.

## Checking a release without publishing

```sh
pnpm build
pnpm check:pack                          # packs both packages and checks the file lists
node scripts/release/smoke-install.ts    # installs the tarballs into an empty project and uses them
```

CI runs both on every pull request.

## One-time setup

None of this can be done from the repository. Do it once, in this order. The order matters: the first push starts all three workflows, and they need the App, the environments and the trusted publishers to be there.

1. **npm organisation.** Confirm the `kovex` organisation enforces two-factor authentication.
2. **Placeholder packages.** npm needs a package to exist before a trusted publisher can be attached, and the first version ever published becomes `latest`. So the placeholder must not be the real code. For each of `@kovex/core`, `@kovex/build` and the unscoped `kovex` (to hold the name), make an empty directory with two files and publish it by hand, once:

   ```sh
   # package.json: { "name": "@kovex/core", "version": "0.0.0", "description": "Placeholder. Kovex is not released yet.", "license": "MIT", "repository": "github:kovex-io/kovex" }
   # README.md: one line saying the first release will be 0.1.0, with a link to the repository
   npm publish --access public
   npm deprecate @kovex/core@0.0.0 "Placeholder. Not a release."
   ```

   Nothing installable is published under `latest` before `0.1.0`.
3. **GitHub repository.** Create `github.com/kovex-io/kovex` as an empty public repository. Do not push yet. In *Settings → Actions → General*, allow GitHub Actions to create and approve pull requests. In *Settings → Security* (on some accounts, *Advanced Security*), turn on the *Private vulnerability reporting* toggle; SECURITY.md sends reporters there.
4. **GitHub App.** Create an App owned by the organisation with repository permissions *Contents: read and write* and *Pull requests: read and write*, installed on this repository only. Store its id and private key as the repository secrets `RELEASE_APP_ID` and `RELEASE_APP_PRIVATE_KEY`. CI uses it to open the two pull requests (a pull request opened with the built-in token does not start CI) and to create release tags. Each workflow asks for a token narrowed to what its job needs.
5. **Environments.** Create two environments, one per publishing job of `publish.yml`:
   - `npm-dev`: deployment branches limited to `dev`, no required reviewer. Merging into `dev` is the approval for a snapshot.
   - `npm-release`: deployment branches limited to `main`, with a required reviewer. The release job waits at "Review deployments" in the Actions tab until that person approves it, so a release is one deliberate click after the merge. Leave "Prevent self-review" off while there is one maintainer, or nobody could approve.
6. **Trusted publishers.** On npm, for `@kovex/core` and `@kovex/build`, add a trusted publisher: repository `kovex-io/kovex`, workflow `publish.yml`, environment `npm-dev`. Then set each package to refuse token-based publishing. **A new trusted-publisher configuration expires unless a publish succeeds within two days**, so do this step and the next one on the same day. The second trusted publisher, for `npm-release`, is added on the day of the first release for the same reason (see below).
7. **First push.** Commit the tree on `dev`, create `main` from the same commit, add the repository as `origin`, push `dev`, then `main`, and make `dev` the default branch. Three things follow, and each should be checked in the Actions tab:
   - **Publish** on `dev` publishes the first snapshot under the npm tag `dev`. This is the publish that keeps the `npm-dev` trusted publisher from expiring.
   - **Release pull requests** opens **Version Packages**.
   - **Publish** on `main` stops at "Refuse to release while changesets are pending". That is expected: `main` holds the first changeset and nothing is published from it until the release pull request is merged.

   If a run failed because a step above was missed, finish the step and run the workflow by hand from the Actions tab; both can be started there.
8. **Rulesets.** Apply the files under `.github/rulesets/` after the first push, because they refuse direct pushes:

   ```sh
   for name in main dev tags; do
     gh api repos/kovex-io/kovex/rulesets --method POST --input ".github/rulesets/$name.json"
   done
   # Only the release App may create v* tags. Put the App's id in place of 123456.
   jq --argjson id 123456 '.bypass_actors = [{ actor_id: $id, actor_type: "Integration", bypass_mode: "always" }]' \
     .github/rulesets/tag-creation.json | gh api repos/kovex-io/kovex/rulesets --method POST --input -
   ```

   The required checks are named after the jobs in `ci.yml`. If a job is renamed, change the ruleset file and apply it again.

Trusted publishing needs npm 11.5.1 or newer and a GitHub-hosted runner. `publish.yml` installs a pinned npm for that reason. Provenance is attached automatically.

## At the first release

- Before merging the release pull request, add the second trusted publisher on npm for both packages: repository `kovex-io/kovex`, workflow `publish.yml`, environment `npm-release`. npm accepts several trusted publishers for one package since September 2026. If the package settings offer only one, clear the environment field of the existing one instead; the deployment branches of the two environments then remain the restriction.
- Retitle the `Unreleased` section of the root `CHANGELOG.md` as `0.1.0`. From then on the per-package changelogs and GitHub Releases are the record.
- In `README.md`, remove the "not on npm yet" status and the "until Kovex is published" sentence in Quick start.
- The README roadmap lists only what is still open.
- In `SECURITY.md`, the supported version is the latest `0.x` release.

## When a second maintainer joins

Raise `required_approving_review_count` to 1 in `.github/rulesets/main.json` and `dev.json`, and apply them again. It is 0 today because GitHub does not let an author approve their own pull request.
