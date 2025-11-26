import semver from "semver";
import type { VersionInfo } from "./types.js";

interface NpmPackageInfo {
  name: string;
  versions: Record<
    string,
    {
      version: string;
      deprecated?: string;
    }
  >;
  time: Record<string, string>;
}

interface NpmDownloadsResponse {
  package: string;
  downloads: Record<string, number>;
}

/**
 * Fetches all available version strings for a package from npm registry.
 * @param packageName - The npm package name to fetch versions for
 * @returns Array of version strings
 * @throws Error if the package cannot be found or fetch fails
 */
export async function fetchPackageVersions(
  packageName: string
): Promise<string[]> {
  const response = await fetch(
    `https://registry.npmjs.org/${encodeURIComponent(packageName)}`
  );

  if (!response.ok) {
    throw new Error(
      `Failed to fetch package info for ${packageName}: ${response.statusText}`
    );
  }

  const data = (await response.json()) as NpmPackageInfo;
  return Object.keys(data.versions);
}

/**
 * Fetches full package metadata from npm registry.
 * @param packageName - The npm package name to fetch info for
 * @returns Package metadata including versions and publish times
 * @throws Error if the package cannot be found or fetch fails
 */
export async function fetchPackageInfo(
  packageName: string
): Promise<NpmPackageInfo> {
  const response = await fetch(
    `https://registry.npmjs.org/${encodeURIComponent(packageName)}`
  );

  if (!response.ok) {
    throw new Error(
      `Failed to fetch package info for ${packageName}: ${response.statusText}`
    );
  }

  return response.json() as Promise<NpmPackageInfo>;
}

/**
 * Fetches weekly download statistics per version from npm.
 * @param packageName - The npm package name to fetch stats for
 * @returns Map of version string to weekly download count
 */
export async function fetchDownloadStats(
  packageName: string
): Promise<Map<string, number>> {
  const response = await fetch(
    `https://api.npmjs.org/versions/${encodeURIComponent(packageName)}/last-week`
  );

  if (!response.ok) {
    // Downloads API might not be available for all packages
    console.warn(
      `Could not fetch download stats for ${packageName}: ${response.statusText}`
    );
    return new Map();
  }

  const data = (await response.json()) as NpmDownloadsResponse;
  return new Map(Object.entries(data.downloads));
}

/**
 * Discovers all versions of a package with download statistics and metadata.
 * Fetches package info and download stats in parallel, then processes and ranks versions.
 * @param packageName - The npm package name to discover versions for
 * @param options - Filter options for prerelease and deprecated versions
 * @returns Array of VersionInfo sorted by semver descending (newest first)
 */
export async function discoverVersions(
  packageName: string,
  options: {
    includePrerelease?: boolean;
    includeDeprecated?: boolean;
  } = {}
): Promise<VersionInfo[]> {
  const { includePrerelease = false, includeDeprecated = true } = options;

  // Fetch package info and download stats in parallel
  const [packageInfo, downloadStats] = await Promise.all([
    fetchPackageInfo(packageName),
    fetchDownloadStats(packageName),
  ]);

  const versions: VersionInfo[] = [];

  // Calculate total downloads for percentile calculation
  let totalDownloads = 0;
  for (const count of downloadStats.values()) {
    totalDownloads += count;
  }

  // Process each version
  const versionEntries = Object.entries(packageInfo.versions);

  for (const [version, versionData] of versionEntries) {
    const parsed = semver.parse(version);
    if (!parsed) continue;

    // Filter prereleases if not included
    if (!includePrerelease && parsed.prerelease.length > 0) continue;

    // Filter deprecated if not included
    const isDeprecated = !!versionData.deprecated;
    if (!includeDeprecated && isDeprecated) continue;

    const weekly = downloadStats.get(version) ?? 0;

    versions.push({
      version,
      semver: parsed,
      deprecated: isDeprecated,
      publishedAt: new Date(packageInfo.time[version] ?? 0),
      downloads: {
        weekly,
        rank: 0, // Will be calculated after sorting
        percentile: totalDownloads > 0 ? (weekly / totalDownloads) * 100 : 0,
      },
    });
  }

  // Sort by semver descending (newest first)
  versions.sort((a, b) => semver.rcompare(a.semver, b.semver));

  // Calculate ranks based on downloads
  const byDownloads = [...versions].sort(
    (a, b) => b.downloads.weekly - a.downloads.weekly
  );
  byDownloads.forEach((v, index) => {
    v.downloads.rank = index + 1;
  });

  return versions;
}

/**
 * Gets the version of a package as declared in package.json.
 * Parses the semver range and returns the minimum satisfying version.
 * @param workDir - Working directory containing package.json
 * @param packageName - The package name to look up
 * @returns The minimum version from the declared range, or null if not found
 */
export function getCurrentVersion(
  workDir: string,
  packageName: string
): string | null {
  try {
    const packageJsonPath = `${workDir}/package.json`;
    const packageJson = JSON.parse(
      require("fs").readFileSync(packageJsonPath, "utf-8")
    );

    const deps = {
      ...packageJson.dependencies,
      ...packageJson.devDependencies,
      ...packageJson.peerDependencies,
    };

    const versionRange = deps[packageName];
    if (!versionRange) return null;

    // Extract the version number from the range
    const cleaned = semver.minVersion(versionRange);
    return cleaned?.version ?? null;
  } catch {
    return null;
  }
}

/**
 * Gets the actually installed version of a package from node_modules.
 * @param workDir - Working directory containing node_modules
 * @param packageName - The package name to look up
 * @returns The installed version string, or null if not installed
 */
export function getInstalledVersion(
  workDir: string,
  packageName: string
): string | null {
  try {
    // Try to read from node_modules
    const installedPackageJson = `${workDir}/node_modules/${packageName}/package.json`;
    const data = JSON.parse(
      require("fs").readFileSync(installedPackageJson, "utf-8")
    );
    return data.version;
  } catch {
    return null;
  }
}
