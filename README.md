# 😌 `delaxer`

> 🤖 This project was 95% written by `claude`.

A tool for best-guessing the widest supported ranges for a dependency.
It will use various heuristics to find the widest coverage possible for your package without making changes.
It runs build/typecheck/tests to verify each version is working (so depends on the quality of your test suite).

```bash
bunx delaxer typescript
```

```bash
delaxer - Finding compatible version range for: typescript

Fetching package versions and download stats...
Found 166 versions

Current version: 5.1.6
Selected 20 versions to test:

  5.9.3 - 25.4% of downloads
  5.8.3 - 12.0% of downloads
  5.9.2 - 11.5% of downloads
  4.9.5 - 9.4% of downloads
  5.6.3 - 3.7% of downloads
  5.7.3 - 3.7% of downloads
  5.4.5 - 3.2% of downloads
  5.8.2 - 3.1% of downloads
  5.5.4 - 2.8% of downloads
  3.9.10 - 2.4% of downloads
  ... and 10 more

Download coverage: 88.7%

Using package manager: bun

Backing up project state...

[1/20] Testing typescript@5.9.3... ✓ (0.9s)
[2/20] Testing typescript@5.9.2... ✓ (0.9s)
[3/20] Testing typescript@5.8.3... ✓ (0.9s)
[4/20] Testing typescript@5.8.2... ✓ (0.9s)
[5/20] Testing typescript@5.7.3... ✓ (0.8s)
[6/20] Testing typescript@5.7.2... ✓ (0.9s)
[7/20] Testing typescript@5.6.3... ✓ (0.9s)
[8/20] Testing typescript@5.6.2... ✓ (0.9s)
[9/20] Testing typescript@5.5.4... ✓ (0.9s)
[10/20] Testing typescript@5.4.5... ✓ (0.8s)
[11/20] Testing typescript@5.3.3... ✓ (0.8s)
[12/20] Testing typescript@5.2.2... ✓ (0.9s)
[13/20] Testing typescript@5.1.6... ✓ (0.9s)
[14/20] Testing typescript@5.0.4... ✓ (0.9s)
[15/20] Testing typescript@4.9.5... ✗ test (0.9s)
[16/20] Testing typescript@4.8.4... ✗ test (0.9s)
[17/20] Testing typescript@4.7.4... ✗ test (0.8s)
[18/20] Testing typescript@3.9.10... ✗ test (0.5s)
[19/20] Testing typescript@2.0.0... ✗ test (0.1s)
[20/20] Testing typescript@1.0.0... ✓ (0.1s)

Refining boundary: 5.0.4 → 4.9.5
  Testing typescript@5.0.3... ✓

Refining boundary: 2.0.0 → 1.0.0
  Testing typescript@1.8.0... ✗ test


delaxer results for: typescript

Current version: 5.1.6

Test Summary:
  Versions available: 166
  Versions tested: 22
  Passed: 16
  Failed: 6
  Downloads covered: 75.2%

Failures by stage:
  test: 6

Compatible Ranges:
✓ >=5.0.3 <6.0.0
    Tested: 15 versions
    Coverage: 75.2% of downloads
    Versions: 5.0.3 → 5.9.3

  1.0.0
    Tested: 1 versions
    Coverage: 0.0% of downloads
    Versions: 1.0.0 → 1.0.0

Incompatible Ranges:
  ✗ >=1.8.0 <=4.9.5
    Failure: test
    Error: $ bun run --bun tsc --noEmit

─────────────────────────────────────────
Recommended: "typescript": ">=5.0.3 <6.0.0"
Maximum:     "typescript": ">=1.0.0 <=5.9.3"

Warnings:
  ⚠ Found 2 separate compatible ranges (non-contiguous compatibility)

Restoring project to original state...
Done.
```

# Options

| Option                       | Short | Default    | Description                                 |
|------------------------------|-------|------------|---------------------------------------------|
| `--current <version>`        | `-c`  | auto       | Override current version detection          |
| `--direction <dir>`          | `-d`  | `both`     | Search direction: `both`, `older`, `newer`  |
| `--max-tests <n>`            | `-n`  | `20`       | Maximum number of versions to test          |
| `--timeout <ms>`             | `-t`  | `300000`   | Timeout per test in milliseconds            |
| `--test-command <cmd>`       |       | `npm test` | Command to run tests                        |
| `--build-command <cmd>`      |       |            | Command to build before testing             |
| `--typecheck-command <cmd>`  |       |            | Command to typecheck before testing         |
| `--install-command <cmd>`    |       | auto       | Override install command                    |
| `--output <format>`          | `-o`  | `text`     | Output format: `text`, `json`, `markdown`   |
| `--dry-run`                  |       | `false`    | Show what would be tested without running   |
| `--work-dir <dir>`           | `-w`  | cwd        | Working directory containing the project    |
| `--no-clean-install`         |       |            | Don't clean node_modules between tests      |
| `--popularity <weight>`      | `-p`  | `0.7`      | Weight for popularity vs coverage (0-1)     |
| `--include-prerelease`       |       | `false`    | Include prerelease versions in testing      |
| `--verbose`                  | `-v`  | `false`    | Print build/test/typecheck output           |
| `--help`                     | `-h`  |            | Display help                                |
| `--version`                  | `-V`  |            | Display version                             |

# FAQ

### I don't have test cases in my project
Override the default test command with something that no-ops:

```bash
npx delaxer typescript --test-command "echo true"
```

You can also override `--typecheck-command` the same way.

# Warnings

- ⚠️ This mutates your `package.json` and does installs while working. It restores it at the end, but if you cancel it mid-way, you should revert `package.json` in git.