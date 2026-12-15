# Security policy

ossaihub-doctor reads your source code and can rewrite it with `--fix`, so a flaw in it matters. Thank you for reporting one privately.

## Report a vulnerability

Use GitHub's private reporting: **[Report a vulnerability](https://github.com/chadcorp/ossaihub-doctor/security/advisories/new)** (Security tab of this repository). Only the maintainers see the report.

If that page is not available to you, open a public issue that says only "I have a security report, please give me a private contact", with no details.

Please include the version (`npx ossaihub-doctor --version` or the commit), a small project or snippet that shows the problem, and what an attacker gains.

You should get a reply within 7 days. Fixes ship as a new release with a note in the changelog, and you are credited unless you ask not to be.

## What counts

- The tool reads or writes a file outside the folder it was asked to scan.
- `--fix` changes something other than what the report says it will change.
- The tool makes a network call, or runs a program other than `git ls-files`.
- A file in a scanned project makes the tool hang or use unbounded memory (for example a rule pattern with catastrophic backtracking).
- An API key is printed unredacted in any output format.
- A problem in the GitHub Action or pre-commit hook that lets a scanned repository run code or read secrets.

A rule that misses a problem or raises a false alarm is a normal bug: open an issue.

## Supported versions

Only the latest release gets fixes. The package has no runtime dependencies.
