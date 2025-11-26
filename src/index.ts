#!/usr/bin/env bun

import { Command } from "commander";
import { existsSync } from "fs";
import { resolve } from "path";
import { discoverVersions, getCurrentVersion, getInstalledVersion } from "./versions.js";
import { selectSampleVersions, selectRefinementVersions } from "./sampler.js";
import { testVersion, detectPackageManager, backupProjectState, restoreProjectState } from "./tester.js";
import {
  aggregateResults,
  formatReportText,
  formatReportJson,
  formatReportMarkdown,
} from "./reporter.js";
import type {
  CLIOptions,
  TestContext,
  SampleStrategy,
  VersionInfo,
  TestResult,
  TransitionPoint,
} from "./types.js";

const program = new Command();

program
  .name("delaxer")
  .description("Find the widest compatible version range for npm dependencies")
  .version("0.1.0")
  .argument("<package>", "npm package to test version compatibility for")
  .option("-c, --current <version>", "current/baseline version (auto-detected)")
  .option("-d, --direction <dir>", "search direction: both, older, newer", "both")
  .option("-n, --max-tests <n>", "maximum versions to test", "20")
  .option("-t, --timeout <ms>", "timeout per test in ms", "300000")
  .option("--test-command <cmd>", "test command", "npm test")
  .option("--build-command <cmd>", "build command")
  .option("--typecheck-command <cmd>", "typecheck command")
  .option("--install-command <cmd>", "install command (auto-detected)")
  .option("-o, --output <format>", "output format: text, json, markdown", "text")
  .option("--dry-run", "show what would be tested without running", false)
  .option("-w, --work-dir <dir>", "working directory", process.cwd())
  .option("--no-clean-install", "don't clean node_modules between tests")
  .option("-p, --popularity <weight>", "popularity weight 0-1", "0.7")
  .option("--include-prerelease", "include prerelease versions", false)
  .option("-v, --verbose", "print build/test/typecheck output", false)
  .action(async (packageName: string, opts) => {
    const options = buildOptions(packageName, opts);
    await run(options);
  });

function buildOptions(packageName: string, opts: Record<string, unknown>): CLIOptions {
  return {
    package: packageName,
    current: opts.current as string | undefined,
    direction: (opts.direction as CLIOptions["direction"]) ?? "both",
    maxTests: parseInt(opts.maxTests as string, 10),
    timeout: parseInt(opts.timeout as string, 10),
    testCommand: opts.testCommand as string,
    buildCommand: opts.buildCommand as string | undefined,
    typecheckCommand: opts.typecheckCommand as string | undefined,
    installCommand: opts.installCommand as string | undefined,
    output: (opts.output as CLIOptions["output"]) ?? "text",
    dryRun: opts.dryRun as boolean,
    workDir: resolve(opts.workDir as string),
    cleanInstall: opts.cleanInstall as boolean,
    popularityWeight: parseFloat(opts.popularity as string),
    includePrerelease: opts.includePrerelease as boolean,
    verbose: opts.verbose as boolean,
  };
}

function findTransitions(
  selectedVersions: string[],
  results: Record<string, TestResult>
): TransitionPoint[] {
  const transitions: TransitionPoint[] = [];

  for (let i = 0; i < selectedVersions.length - 1; i++) {
    const current = selectedVersions[i];
    const next = selectedVersions[i + 1];

    if (!current || !next) continue;

    const currentResult = results[current];
    const nextResult = results[next];

    if (
      currentResult &&
      nextResult &&
      currentResult.success !== nextResult.success
    ) {
      transitions.push({
        from: current,
        to: next,
        direction: currentResult.success
          ? "working-to-failing"
          : "failing-to-working",
        refined: false,
      });
    }
  }

  return transitions;
}

async function run(options: CLIOptions): Promise<void> {
  // Validate working directory
  const packageJsonPath = `${options.workDir}/package.json`;
  if (!existsSync(packageJsonPath)) {
    console.error(`Error: No package.json found in ${options.workDir}`);
    process.exit(1);
  }

  console.log(`\ndelaxer - Finding compatible version range for: ${options.package}\n`);

  // Discover versions
  console.log("Fetching package versions and download stats...");
  const allVersions = await discoverVersions(options.package, {
    includePrerelease: options.includePrerelease,
  });

  console.log(`Found ${allVersions.length} versions\n`);

  // Get current version
  const currentVersion =
    options.current ??
    getInstalledVersion(options.workDir, options.package) ??
    getCurrentVersion(options.workDir, options.package);

  if (!currentVersion) {
    console.error(
      `Error: Could not determine current version of ${options.package}`
    );
    console.error("Please specify with --current <version>");
    process.exit(1);
  }

  console.log(`Current version: ${currentVersion}`);

  // Create sampling strategy
  const strategy: SampleStrategy = {
    maxTests: options.maxTests,
    popularityWeight: options.popularityWeight,
    alwaysTestMajorBoundaries: true,
    alwaysTestCurrentVersion: true,
    includePrerelease: options.includePrerelease,
  };

  // Select versions to test
  const selectedVersions = selectSampleVersions(
    allVersions,
    currentVersion,
    strategy
  );

  console.log(`Selected ${selectedVersions.length} versions to test:\n`);

  // Show top versions by popularity
  const topByDownloads = [...selectedVersions]
    .sort((a, b) => b.downloads.percentile - a.downloads.percentile)
    .slice(0, 10);

  for (const v of topByDownloads) {
    const marker = v.version === currentVersion ? " (current)" : "";
    const pct = v.downloads.percentile.toFixed(1);
    console.log(`  ${v.version}${marker} - ${pct}% of downloads`);
  }

  if (selectedVersions.length > 10) {
    console.log(`  ... and ${selectedVersions.length - 10} more`);
  }

  // Calculate coverage
  const totalCoverage = selectedVersions.reduce(
    (sum, v) => sum + v.downloads.percentile,
    0
  );
  console.log(`\nDownload coverage: ${totalCoverage.toFixed(1)}%\n`);

  // Dry run - just show what would be tested
  if (options.dryRun) {
    console.log("Dry run - no tests executed.");
    console.log("\nVersions that would be tested (in order):");
    for (const v of selectedVersions) {
      console.log(`  ${v.version}`);
    }
    return;
  }

  // Detect package manager
  const packageManager = detectPackageManager(options.workDir);
  console.log(`Using package manager: ${packageManager}\n`);

  // Create test context
  const testContext: TestContext = {
    workDir: options.workDir,
    packageManager,
    cleanInstall: options.cleanInstall,
    timeout: options.timeout,
    testCommand: options.testCommand,
    buildCommand: options.buildCommand,
    typecheckCommand: options.typecheckCommand,
    installCommand: options.installCommand,
    verbose: options.verbose,
  };

  // Backup project state before testing
  console.log("Backing up project state...\n");
  const backupDir = await backupProjectState(options.workDir, packageManager);

  try {
    const results = await runTests(
      options.package,
      selectedVersions,
      allVersions,
      testContext
    );

    // Generate and print report
    const transitions = findTransitions(
      selectedVersions.map((v) => v.version),
      results
    );

    const report = aggregateResults(
      options.package,
      currentVersion,
      allVersions,
      results,
      transitions
    );

    let output: string;
    switch (options.output) {
      case "json":
        output = formatReportJson(report);
        break;
      case "markdown":
        output = formatReportMarkdown(report);
        break;
      default:
        output = formatReportText(report);
    }

    console.log("\n" + output);
  } finally {
    // Restore original project state
    console.log("\nRestoring project to original state...");
    await restoreProjectState(options.workDir, backupDir, packageManager);
    console.log("Done.");
  }
}

async function runTests(
  packageName: string,
  selectedVersions: VersionInfo[],
  allVersions: VersionInfo[],
  ctx: TestContext
): Promise<Record<string, TestResult>> {
  const results: Record<string, TestResult> = {};
  const versionStrings = selectedVersions.map((v) => v.version);

  // Run initial tests
  for (let i = 0; i < versionStrings.length; i++) {
    const version = versionStrings[i];
    if (!version) continue;

    const progress = `[${i + 1}/${versionStrings.length}]`;
    process.stdout.write(`${progress} Testing ${packageName}@${version}... `);

    const result = await testVersion(packageName, version, ctx);
    results[version] = result;

    if (result.success) {
      console.log(`✓ (${(result.duration / 1000).toFixed(1)}s)`);
    } else {
      console.log(`✗ ${result.failureStage} (${(result.duration / 1000).toFixed(1)}s)`);
    }
  }

  // Find and refine transitions
  const transitions = findTransitions(versionStrings, results);

  for (const transition of transitions) {
    console.log(`\nRefining boundary: ${transition.from} → ${transition.to}`);

    const refinementVersions = selectRefinementVersions(
      transition.from,
      transition.to,
      allVersions,
      new Set(Object.keys(results))
    );

    for (const vInfo of refinementVersions) {
      process.stdout.write(`  Testing ${packageName}@${vInfo.version}... `);

      const result = await testVersion(packageName, vInfo.version, ctx);
      results[vInfo.version] = result;

      if (result.success) {
        console.log(`✓`);
      } else {
        console.log(`✗ ${result.failureStage}`);
      }
    }

    transition.refined = true;
  }

  return results;
}

// Parse and run
program.parse();
