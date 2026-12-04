# Licences and dependency updates

Songbird's own code is MIT OR Apache-2.0 (LICENSE-MIT, LICENSE-APACHE). Everything it uses must carry a licence that lets Songbird be shipped
as it is, so two checks run in CI on every pull request, and Dependabot keeps the dependencies
current. The audit of every tool, model, font and package, with sources, is
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## The checks

- **Rust crates**: `cargo deny check licenses`, with the allow-list in [deny.toml](../deny.toml)
  ([cargo-deny licence check](https://embarkstudios.github.io/cargo-deny/checks/licenses/index.html)).
  Install it once with `cargo install cargo-deny --locked`.
- **npm packages**: `bun run licenses` reads every installed package's `license` field, in the app
  and in relay/, and compares it with the same allow-list in
  [scripts/licenses.ts](../scripts/licenses.ts). It understands SPDX expressions such as
  `MIT OR Apache-2.0` ([SPDX expressions](https://spdx.github.io/spdx-spec/v2.3/SPDX-license-expressions/)).

The allow-list holds permissive licences (MIT, Apache-2.0, BSD, ISC, Zlib, Unicode and similar),
OFL-1.1 for fonts and MPL-2.0, which only asks that changes to its own files stay open. GPL, LGPL
and AGPL are not on it, because they would set terms for Songbird's own programs. Anything else
fails the build.

When a new dependency fails the check, either pick another, or, if there is a good reason to keep
it, add a named exception (deny.toml `exceptions`, or `EXCEPTIONS` in scripts/licenses.ts) with a
comment saying why, and a line in THIRD_PARTY_NOTICES.md.

Downloaded programs and models are not packages, so no tool checks them: when processor/engine.toml
or lyrics/aligner.toml gains or changes one, record its licence there and in
THIRD_PARTY_NOTICES.md, citing where the licence is stated.

## Notices

`bun run licenses --notice` rewrites the npm and Rust lists at the end of THIRD_PARTY_NOTICES.md.
Run it before a release; the rest of that file is written by hand.

## Dependabot

[.github/dependabot.yml](../.github/dependabot.yml) checks every Monday: the app's npm packages
(bun.lock), the relay's (relay/bun.lock), the Rust workspace (Cargo.lock) and the GitHub Actions in
.github/workflows. Minor and patch updates come as one grouped pull request per ecosystem; a major
update comes on its own, since it can need code changes. Each one runs CI, licence checks included,
like any other pull request.
