# File size policy

> **Status — last verified 2026-12-08.** `@zablab/solar` v3.0.1, last commit
> 2026-11-21 (PR #90). Active, qualified locally
> (`PASS_LOCAL_READY_FOR_PRISM_INTEGRATION`, 5 Oct 2026), not yet integrated
> into Prism. Solar is the host-side LSDP client; Vision is the only renderer
> — one render path, not two engines. See the [README](../../README.md).

The default ceiling is **1,000 lines per text file**, including tests and documentation.
New feature modules must stay below this ceiling. Do not compress or minify source to pass.

`.file-size-exceptions.json` lists every existing oversized file individually, with its
reviewable justification and current ceiling. Existing exceptions cannot grow unnoticed:
raising a ceiling requires an explicit review of that file's justification. Historical
design snapshots, generated lockfiles, exhaustive contract catalogues, coherent regression
scenarios and stateful lifecycle roots are distinguished from new modules.

Solar's renderer has one owner per native, presentation, media, animation and source
boundary. Do not change callback/track ownership merely to reduce file length.
Build output and the isolated proof Python environment are generated dependencies,
ignored under build/ rather than admitted as product source exceptions.

Run `python scripts/check_file_sizes.py`; CI runs the same guard and its self-tests.
The guard examines tracked and unignored new files. Binary assets and generated E2E/evidence
directories are excluded because they are proof artifacts, not hand-maintained source.
All other UTF-8 text files are checked.

This inventory is explicit technical debt, not a claim that every existing source file is
already below 1,000 lines. Remove entries after independently validated feature extraction;
never weaken functional tests to make a split pass.
