import semver from "semver";
import type {
  VersionInfo,
  TestResult,
  FinalReport,
  CompatibleRange,
  IncompatibleRange,
  FailureStage,
  TransitionPoint,
} from "./types.js";

/**
 * Aggregates test results into a final report with compatible/incompatible ranges.
 * Identifies contiguous version ranges and calculates coverage statistics.
 * @param packageName - The package that was tested
 * @param currentVersion - The current/baseline version
 * @param allVersions - All available versions with metadata
 * @param results - Map of version string to test result
 * @param transitions - Detected compatibility transition points
 * @returns Final report with ranges, recommendations, and statistics
 */
export function aggregateResults(
  packageName: string,
  currentVersion: string,
  allVersions: VersionInfo[],
  results: Record<string, TestResult>,
  transitions: TransitionPoint[]
): FinalReport {
  // Sort results by semver
  const sortedVersions = Object.keys(results).sort((a, b) => {
    const aVer = semver.parse(a);
    const bVer = semver.parse(b);
    if (!aVer || !bVer) return 0;
    return semver.rcompare(aVer, bVer);
  });

  // Find contiguous ranges
  const compatibleRanges: CompatibleRange[] = [];
  const incompatibleRanges: IncompatibleRange[] = [];

  let currentCompatibleRange: string[] = [];
  let currentIncompatibleRange: {
    versions: string[];
    stage: FailureStage;
    error?: string;
  } | null = null;

  for (const version of sortedVersions) {
    const result = results[version];
    if (!result) continue;

    if (result.success) {
      // End any incompatible range
      if (currentIncompatibleRange && currentIncompatibleRange.versions.length > 0) {
        incompatibleRanges.push(
          buildIncompatibleRange(currentIncompatibleRange, allVersions)
        );
        currentIncompatibleRange = null;
      }
      currentCompatibleRange.push(version);
    } else {
      // End any compatible range
      if (currentCompatibleRange.length > 0) {
        compatibleRanges.push(
          buildCompatibleRange(currentCompatibleRange, allVersions, results)
        );
        currentCompatibleRange = [];
      }

      // Start or continue incompatible range
      if (!currentIncompatibleRange) {
        currentIncompatibleRange = {
          versions: [version],
          stage: result.failureStage ?? "test",
          error: result.failureReason,
        };
      } else {
        currentIncompatibleRange.versions.push(version);
      }
    }
  }

  // Flush remaining ranges
  if (currentCompatibleRange.length > 0) {
    compatibleRanges.push(
      buildCompatibleRange(currentCompatibleRange, allVersions, results)
    );
  }
  if (currentIncompatibleRange && currentIncompatibleRange.versions.length > 0) {
    incompatibleRanges.push(
      buildIncompatibleRange(currentIncompatibleRange, allVersions)
    );
  }

  // Calculate test summary
  const passed = Object.values(results).filter((r) => r.success).length;
  const failed = Object.values(results).filter((r) => !r.success).length;

  const byFailureStage: Partial<Record<FailureStage, number>> = {};
  for (const result of Object.values(results)) {
    if (!result.success && result.failureStage) {
      byFailureStage[result.failureStage] =
        (byFailureStage[result.failureStage] ?? 0) + 1;
    }
  }

  // Calculate downloads covered
  let downloadsCovered = 0;
  for (const version of Object.keys(results)) {
    const info = allVersions.find((v) => v.version === version);
    if (info && results[version]?.success) {
      downloadsCovered += info.downloads.percentile;
    }
  }

  // Determine recommended range (widest compatible range containing current version)
  const recommendedRange = findRecommendedRange(
    compatibleRanges,
    currentVersion
  );
  const maxRange = findMaxRange(compatibleRanges);

  const warnings: string[] = [];

  // Add warnings
  if (compatibleRanges.length > 1) {
    warnings.push(
      `Found ${compatibleRanges.length} separate compatible ranges (non-contiguous compatibility)`
    );
  }

  if (transitions.some((t) => !t.refined)) {
    warnings.push("Some version boundaries were not fully refined");
  }

  return {
    package: packageName,
    currentVersion,
    compatibleRanges,
    incompatibleRanges,
    recommendedRange,
    maxRange,
    testSummary: {
      totalVersionsAvailable: allVersions.length,
      testedVersions: Object.keys(results).length,
      passed,
      failed,
      downloadsCovered,
      byFailureStage,
    },
    warnings,
  };
}

function buildCompatibleRange(
  versions: string[],
  allVersions: VersionInfo[],
  results: Record<string, TestResult>
): CompatibleRange {
  const sorted = versions.sort((a, b) => {
    const aVer = semver.parse(a);
    const bVer = semver.parse(b);
    if (!aVer || !bVer) return 0;
    return semver.compare(aVer, bVer);
  });

  const lowest = sorted[0] ?? "";
  const highest = sorted[sorted.length - 1] ?? "";

  // Calculate downloads covered
  let downloadsCovered = 0;
  let percentileCovered = 0;
  for (const version of versions) {
    const info = allVersions.find((v) => v.version === version);
    if (info) {
      downloadsCovered += info.downloads.weekly;
      percentileCovered += info.downloads.percentile;
    }
  }

  // Generate semver range string
  const range = generateRangeString(lowest, highest);

  return {
    range,
    lowest,
    highest,
    testedCount: versions.length,
    passedCount: versions.filter((v) => results[v]?.success).length,
    downloadsCovered,
    percentileCovered,
  };
}

function buildIncompatibleRange(
  data: { versions: string[]; stage: FailureStage; error?: string },
  _allVersions: VersionInfo[]
): IncompatibleRange {
  const sorted = data.versions.sort((a, b) => {
    const aVer = semver.parse(a);
    const bVer = semver.parse(b);
    if (!aVer || !bVer) return 0;
    return semver.compare(aVer, bVer);
  });

  const lowest = sorted[0] ?? "";
  const highest = sorted[sorted.length - 1] ?? "";
  const range = generateRangeString(lowest, highest);

  return {
    range,
    lowest,
    highest,
    commonFailureStage: data.stage,
    sampleError: data.error,
  };
}

function generateRangeString(lowest: string, highest: string): string {
  if (lowest === highest) return lowest;

  const lowParsed = semver.parse(lowest);
  const highParsed = semver.parse(highest);

  if (!lowParsed || !highParsed) return `${lowest} - ${highest}`;

  // If same major, use caret
  if (lowParsed.major === highParsed.major) {
    if (lowParsed.minor === 0 && lowParsed.patch === 0) {
      return `^${lowParsed.major}.0.0`;
    }
    return `>=${lowest} <${highParsed.major + 1}.0.0`;
  }

  // Different majors
  return `>=${lowest} <=${highest}`;
}

function findRecommendedRange(
  ranges: CompatibleRange[],
  currentVersion: string
): string {
  // Find range containing current version
  const currentParsed = semver.parse(currentVersion);
  if (!currentParsed) return ranges[0]?.range ?? "";

  for (const range of ranges) {
    const lowParsed = semver.parse(range.lowest);
    const highParsed = semver.parse(range.highest);

    if (
      lowParsed &&
      highParsed &&
      semver.gte(currentParsed, lowParsed) &&
      semver.lte(currentParsed, highParsed)
    ) {
      return range.range;
    }
  }

  // Default to first range or empty
  return ranges[0]?.range ?? "";
}

function findMaxRange(ranges: CompatibleRange[]): string {
  if (ranges.length === 0) return "";
  if (ranges.length === 1) return ranges[0]?.range ?? "";

  // Find lowest and highest across all ranges
  let lowest: string | null = null;
  let highest: string | null = null;

  for (const range of ranges) {
    if (!lowest || semver.lt(range.lowest, lowest)) {
      lowest = range.lowest;
    }
    if (!highest || semver.gt(range.highest, highest)) {
      highest = range.highest;
    }
  }

  if (!lowest || !highest) return "";

  return generateRangeString(lowest, highest);
}

/**
 * Formats the final report as human-readable text for terminal output.
 * @param report - The final report to format
 * @returns Formatted text string with colors and symbols
 */
export function formatReportText(report: FinalReport): string {
  const lines: string[] = [];

  lines.push(`\ndelaxer results for: ${report.package}\n`);
  lines.push(`Current version: ${report.currentVersion}\n`);

  // Test summary
  lines.push(`Test Summary:`);
  lines.push(
    `  Versions available: ${report.testSummary.totalVersionsAvailable}`
  );
  lines.push(`  Versions tested: ${report.testSummary.testedVersions}`);
  lines.push(`  Passed: ${report.testSummary.passed}`);
  lines.push(`  Failed: ${report.testSummary.failed}`);
  lines.push(
    `  Downloads covered: ${report.testSummary.downloadsCovered.toFixed(1)}%\n`
  );

  if (Object.keys(report.testSummary.byFailureStage).length > 0) {
    lines.push(`Failures by stage:`);
    for (const [stage, count] of Object.entries(
      report.testSummary.byFailureStage
    )) {
      lines.push(`  ${stage}: ${count}`);
    }
    lines.push("");
  }

  // Compatible ranges
  if (report.compatibleRanges.length > 0) {
    lines.push(`Compatible Ranges:`);
    for (const range of report.compatibleRanges) {
      const marker =
        range.range === report.recommendedRange ? "✓ " : "  ";
      lines.push(`${marker}${range.range}`);
      lines.push(`    Tested: ${range.testedCount} versions`);
      lines.push(`    Coverage: ${range.percentileCovered.toFixed(1)}% of downloads`);
      lines.push(`    Versions: ${range.lowest} → ${range.highest}`);
      lines.push("");
    }
  }

  // Incompatible ranges
  if (report.incompatibleRanges.length > 0) {
    lines.push(`Incompatible Ranges:`);
    for (const range of report.incompatibleRanges) {
      lines.push(`  ✗ ${range.range}`);
      lines.push(`    Failure: ${range.commonFailureStage}`);
      if (range.sampleError) {
        const shortError = range.sampleError.split("\n")[0]?.slice(0, 80);
        lines.push(`    Error: ${shortError}`);
      }
      lines.push("");
    }
  }

  // Recommendations
  lines.push(`─────────────────────────────────────────`);
  lines.push(`Recommended: "${report.package}": "${report.recommendedRange}"`);
  if (report.maxRange !== report.recommendedRange) {
    lines.push(`Maximum:     "${report.package}": "${report.maxRange}"`);
  }

  // Warnings
  if (report.warnings.length > 0) {
    lines.push("");
    lines.push(`Warnings:`);
    for (const warning of report.warnings) {
      lines.push(`  ⚠ ${warning}`);
    }
  }

  return lines.join("\n");
}

/**
 * Formats the final report as JSON.
 * @param report - The final report to format
 * @returns Pretty-printed JSON string
 */
export function formatReportJson(report: FinalReport): string {
  return JSON.stringify(report, null, 2);
}

/**
 * Formats the final report as Markdown.
 * @param report - The final report to format
 * @returns Markdown-formatted string
 */
export function formatReportMarkdown(report: FinalReport): string {
  const lines: string[] = [];

  lines.push(`# Delaxer Results: ${report.package}\n`);
  lines.push(`**Current version:** ${report.currentVersion}\n`);

  // Test summary table
  lines.push(`## Test Summary\n`);
  lines.push(`| Metric | Value |`);
  lines.push(`|--------|-------|`);
  lines.push(`| Versions available | ${report.testSummary.totalVersionsAvailable} |`);
  lines.push(`| Versions tested | ${report.testSummary.testedVersions} |`);
  lines.push(`| Passed | ${report.testSummary.passed} |`);
  lines.push(`| Failed | ${report.testSummary.failed} |`);
  lines.push(`| Downloads covered | ${report.testSummary.downloadsCovered.toFixed(1)}% |`);
  lines.push("");

  // Compatible ranges
  if (report.compatibleRanges.length > 0) {
    lines.push(`## Compatible Ranges\n`);
    for (const range of report.compatibleRanges) {
      const isRecommended = range.range === report.recommendedRange;
      lines.push(
        `### ${isRecommended ? "✅ " : ""}${range.range}${isRecommended ? " (recommended)" : ""}\n`
      );
      lines.push(`- **Tested:** ${range.testedCount} versions`);
      lines.push(`- **Coverage:** ${range.percentileCovered.toFixed(1)}% of downloads`);
      lines.push(`- **Range:** ${range.lowest} → ${range.highest}`);
      lines.push("");
    }
  }

  // Incompatible ranges
  if (report.incompatibleRanges.length > 0) {
    lines.push(`## Incompatible Ranges\n`);
    for (const range of report.incompatibleRanges) {
      lines.push(`### ❌ ${range.range}\n`);
      lines.push(`- **Failure stage:** ${range.commonFailureStage}`);
      if (range.sampleError) {
        lines.push(`- **Error:** \`${range.sampleError.split("\n")[0]}\``);
      }
      lines.push("");
    }
  }

  // Recommendations
  lines.push(`## Recommendation\n`);
  lines.push("```json");
  lines.push(`"${report.package}": "${report.recommendedRange}"`);
  lines.push("```\n");

  // Warnings
  if (report.warnings.length > 0) {
    lines.push(`## Warnings\n`);
    for (const warning of report.warnings) {
      lines.push(`- ⚠️ ${warning}`);
    }
  }

  return lines.join("\n");
}
