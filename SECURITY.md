# Security policy

## Supported versions

Kovex is pre-alpha. The supported version is the latest `0.x` release; until the first release, that is the `dev` branch. Fixes land on `dev` and go out with the next release.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Report it privately through GitHub's private vulnerability reporting: open the **Security** tab of the `kovex-io/kovex` repository and choose **Report a vulnerability**.

Please include:

- the affected version or commit, and your Node version;
- a minimal reproduction or proof of concept;
- what an attacker can do with it.

This is a small, volunteer-run project. We will acknowledge a report as soon as we can, work on a fix in private, and credit you in the release notes if you wish. We cannot promise a fixed response time.

## Scope

In scope: the `@kovex/core` and `@kovex/build` packages and the code in this repository, including request parsing, response writing, validation, the developer server, and the build output.

The developer server (`kovex dev`) is meant for local use and is not hardened for exposure to untrusted networks.
