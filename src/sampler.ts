import semver from "semver";
import type { VersionInfo, SampleStrategy } from "./types.js";

/**
 * Selects a sample of versions to test based on popularity and coverage.
 * Prioritizes current version, major boundaries, and popular versions.
 * @param versions - All available versions sorted by semver descending
 * @param currentVersion - The currently installed version (will be tested first)
 * @param strategy - Sampling strategy configuration
 * @returns Selected versions sorted by semver descending
 */
export function selectSampleVersions(
  versions: VersionInfo[],
  currentVersion: string | null,
  strategy: SampleStrategy
): VersionInfo[] {
  const selected: VersionInfo[] = [];
  const selectedSet = new Set<string>();

  const addVersion = (v: VersionInfo, _reason: string) => {
    if (!selectedSet.has(v.version)) {
      selected.push(v);
      selectedSet.add(v.version);
    }
  };

  // 1. Always test current version first (sanity check)
  if (strategy.alwaysTestCurrentVersion && currentVersion) {
    const current = versions.find((v) => v.version === currentVersion);
    if (current) {
      addVersion(current, "current version");
    }
  }

  // 2. Always test major version boundaries (x.0.0)
  if (strategy.alwaysTestMajorBoundaries) {
    const majorBoundaries = versions.filter(
      (v) => v.semver.minor === 0 && v.semver.patch === 0
    );
    for (const v of majorBoundaries) {
      addVersion(v, "major boundary");
    }
  }

  // 3. Score remaining versions by popularity + coverage value
  const candidates = versions.filter((v) => !selectedSet.has(v.version));

  const scored = candidates.map((v) => ({
    version: v,
    ...calculateVersionScore(v, versions, selectedSet, strategy),
  }));

  // 4. Greedily select highest-scored versions until budget exhausted
  scored.sort((a, b) => b.score - a.score);

  const remaining = strategy.maxTests - selected.length;
  for (let i = 0; i < remaining && i < scored.length; i++) {
    const item = scored[i];
    if (item) {
      addVersion(item.version, item.reason);
    }
  }

  // Sort by semver for consistent processing (newest first)
  return selected.sort((a, b) => semver.rcompare(a.semver, b.semver));
}

function calculateVersionScore(
  version: VersionInfo,
  allVersions: VersionInfo[],
  alreadySelected: Set<string>,
  strategy: SampleStrategy
): { score: number; reason: string } {
  let score = 0;
  const reasons: string[] = [];

  // Popularity component (0-100 scale)
  const popularityScore = version.downloads.percentile * 100;
  const weightedPopularity = popularityScore * strategy.popularityWeight;
  score += weightedPopularity;

  if (version.downloads.percentile > 1) {
    reasons.push(`popular (${version.downloads.percentile.toFixed(1)}%)`);
  }

  // Coverage component: bonus for representing undersampled semver ranges
  const coverageScore = calculateCoverageValue(
    version,
    allVersions,
    alreadySelected
  );
  const weightedCoverage = coverageScore * (1 - strategy.popularityWeight) * 50;
  score += weightedCoverage;

  if (coverageScore > 0.5) {
    reasons.push("fills coverage gap");
  }

  // Bonus for latest patch in a minor series (most likely to be used)
  if (isLatestPatchInMinor(version, allVersions)) {
    score += 10;
    reasons.push("latest patch");
  }

  // Penalty for deprecated versions
  if (version.deprecated) {
    score *= 0.5;
    reasons.push("deprecated");
  }

  return {
    score,
    reason: reasons.join(", ") || "sampled",
  };
}

function calculateCoverageValue(
  version: VersionInfo,
  allVersions: VersionInfo[],
  alreadySelected: Set<string>
): number {
  const major = version.semver.major;
  const minor = version.semver.minor;

  // Check if this major.minor is already covered
  const alreadyHasSameMajorMinor = [...alreadySelected].some((v) => {
    const info = allVersions.find((x) => x.version === v);
    return (
      info &&
      info.semver.major === major &&
      info.semver.minor === minor
    );
  });

  if (alreadyHasSameMajorMinor) {
    return 0.1; // Low value if already covered
  }

  // Check if this major is already covered
  const alreadyHasSameMajor = [...alreadySelected].some((v) => {
    const info = allVersions.find((x) => x.version === v);
    return info && info.semver.major === major;
  });

  if (!alreadyHasSameMajor) {
    return 1.0; // High value for new major version coverage
  }

  // Count how many versions share this major.minor
  const siblingsInMinor = allVersions.filter(
    (v) => v.semver.major === major && v.semver.minor === minor
  ).length;

  // Fewer siblings = more unique = higher coverage value
  return 0.5 / Math.sqrt(siblingsInMinor);
}

function isLatestPatchInMinor(
  version: VersionInfo,
  allVersions: VersionInfo[]
): boolean {
  const major = version.semver.major;
  const minor = version.semver.minor;

  const sameMinor = allVersions.filter(
    (v) => v.semver.major === major && v.semver.minor === minor
  );

  // Already sorted by semver descending, so first is latest
  return sameMinor[0]?.version === version.version;
}

/**
 * Selects versions to test for refining a compatibility boundary.
 * Uses binary search strategy to find the middle untested version.
 * @param from - Version on one side of the boundary
 * @param to - Version on the other side of the boundary
 * @param allVersions - All available versions
 * @param testedVersions - Set of already tested version strings
 * @returns Array with middle untested version, or empty if none available
 */
export function selectRefinementVersions(
  from: string,
  to: string,
  allVersions: VersionInfo[],
  testedVersions: Set<string>
): VersionInfo[] {
  // Get all versions between the two boundary points
  const fromInfo = allVersions.find((v) => v.version === from);
  const toInfo = allVersions.find((v) => v.version === to);

  if (!fromInfo || !toInfo) return [];

  const [lower, upper] =
    semver.compare(fromInfo.semver, toInfo.semver) < 0
      ? [fromInfo, toInfo]
      : [toInfo, fromInfo];

  const between = allVersions.filter((v) => {
    if (testedVersions.has(v.version)) return false;
    return (
      semver.gte(v.semver, lower.semver) && semver.lte(v.semver, upper.semver)
    );
  });

  // Sort by semver for binary search
  between.sort((a, b) => semver.compare(a.semver, b.semver));

  // Return middle version for binary search
  if (between.length === 0) return [];

  const midIndex = Math.floor(between.length / 2);
  const mid = between[midIndex];
  return mid ? [mid] : [];
}

/**
 * Groups versions by their major.minor version string.
 * @param versions - Versions to group
 * @returns Map with keys like "1.2" and arrays of matching versions
 */
export function groupVersionsByMajorMinor(
  versions: VersionInfo[]
): Map<string, VersionInfo[]> {
  const groups = new Map<string, VersionInfo[]>();

  for (const v of versions) {
    const key = `${v.semver.major}.${v.semver.minor}`;
    const group = groups.get(key) ?? [];
    group.push(v);
    groups.set(key, group);
  }

  return groups;
}

/**
 * Gets all versions between two version strings (inclusive).
 * @param allVersions - All available versions
 * @param from - Start version string
 * @param to - End version string
 * @returns Versions within the range
 */
export function getVersionsBetween(
  allVersions: VersionInfo[],
  from: string,
  to: string
): VersionInfo[] {
  const fromParsed = semver.parse(from);
  const toParsed = semver.parse(to);

  if (!fromParsed || !toParsed) return [];

  const [lower, upper] =
    semver.compare(fromParsed, toParsed) < 0
      ? [fromParsed, toParsed]
      : [toParsed, fromParsed];

  return allVersions.filter(
    (v) => semver.gte(v.semver, lower) && semver.lte(v.semver, upper)
  );
}
