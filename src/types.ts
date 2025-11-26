import type { SemVer } from "semver";

/**
 * Download statistics for a package version.
 */
export interface DownloadStats {
  /** Weekly download count */
  weekly: number;
  /** Rank by downloads (1 = most downloaded) */
  rank: number;
  /** Percentage of total downloads this version represents */
  percentile: number;
}

/**
 * Complete information about a package version.
 */
export interface VersionInfo {
  /** Version string (e.g., "1.2.3") */
  version: string;
  /** Parsed semver object */
  semver: SemVer;
  /** Whether this version is deprecated */
  deprecated: boolean;
  /** When this version was published */
  publishedAt: Date;
  /** Download statistics */
  downloads: DownloadStats;
}

/**
 * Stage at which a version test failed.
 */
export type FailureStage = "install" | "build" | "typecheck" | "test";

/**
 * Result of testing a specific version.
 */
export interface TestResult {
  /** Version that was tested */
  version: string;
  /** Whether the test passed */
  success: boolean;
  /** Stage where failure occurred (if failed) */
  failureStage?: FailureStage;
  /** Error message or output (if failed) */
  failureReason?: string;
  /** Total test duration in milliseconds */
  duration: number;
  /** Node.js version used for testing */
  nodeVersion: string;
}

/**
 * Configuration for running version tests.
 */
export interface TestContext {
  /** Working directory containing the project */
  workDir: string;
  /** Package manager to use */
  packageManager: "npm" | "yarn" | "pnpm" | "bun";
  /** Whether to clean node_modules between tests */
  cleanInstall: boolean;
  /** Timeout per test in milliseconds */
  timeout: number;
  /** Command to run tests */
  testCommand: string;
  /** Command to build (optional) */
  buildCommand?: string;
  /** Command to typecheck (optional) */
  typecheckCommand?: string;
  /** Custom install command (optional) */
  installCommand?: string;
  /** Print command output for debugging */
  verbose: boolean;
}

/**
 * Strategy for selecting which versions to sample.
 */
export interface SampleStrategy {
  /** Maximum number of versions to test */
  maxTests: number;
  /** Weight for popularity (0-1, higher = prefer popular versions) */
  popularityWeight: number;
  /** Whether to always test major version boundaries (x.0.0) */
  alwaysTestMajorBoundaries: boolean;
  /** Whether to always test the current version */
  alwaysTestCurrentVersion: boolean;
  /** Whether to include prerelease versions */
  includePrerelease: boolean;
}

/**
 * A detected transition between compatible and incompatible versions.
 */
export interface TransitionPoint {
  /** Version on one side of the transition */
  from: string;
  /** Version on the other side */
  to: string;
  /** Direction of the transition */
  direction: "working-to-failing" | "failing-to-working";
  /** Whether this boundary has been refined with additional tests */
  refined: boolean;
}

/**
 * A contiguous range of compatible versions.
 */
export interface CompatibleRange {
  /** Semver range string (e.g., ">=1.0.0 <2.0.0") */
  range: string;
  /** Lowest compatible version */
  lowest: string;
  /** Highest compatible version */
  highest: string;
  /** Number of versions tested in this range */
  testedCount: number;
  /** Number of versions that passed */
  passedCount: number;
  /** Total weekly downloads covered by this range */
  downloadsCovered: number;
  /** Percentage of total downloads covered */
  percentileCovered: number;
}

/**
 * A contiguous range of incompatible versions.
 */
export interface IncompatibleRange {
  /** Semver range string */
  range: string;
  /** Lowest incompatible version */
  lowest: string;
  /** Highest incompatible version */
  highest: string;
  /** Most common failure stage in this range */
  commonFailureStage: FailureStage;
  /** Sample error message from a failure */
  sampleError?: string;
}

/**
 * Final report generated after testing completes.
 */
export interface FinalReport {
  /** Package name that was tested */
  package: string;
  /** Current/baseline version */
  currentVersion: string;
  /** All compatible version ranges found */
  compatibleRanges: CompatibleRange[];
  /** All incompatible version ranges found */
  incompatibleRanges: IncompatibleRange[];
  /** Recommended semver range to use */
  recommendedRange: string;
  /** Maximum possible range (may include gaps) */
  maxRange: string;
  /** Summary statistics */
  testSummary: {
    totalVersionsAvailable: number;
    testedVersions: number;
    passed: number;
    failed: number;
    downloadsCovered: number;
    byFailureStage: Partial<Record<FailureStage, number>>;
  };
  /** Warning messages */
  warnings: string[];
}

/**
 * Parsed CLI options.
 */
export interface CLIOptions {
  /** Package to test */
  package: string;
  /** Override current version detection */
  current?: string;
  /** Search direction */
  direction: "both" | "older" | "newer";
  /** Maximum versions to test */
  maxTests: number;
  /** Timeout per test in ms */
  timeout: number;
  /** Test command */
  testCommand: string;
  /** Build command (optional) */
  buildCommand?: string;
  /** Typecheck command (optional) */
  typecheckCommand?: string;
  /** Install command (optional) */
  installCommand?: string;
  /** Output format */
  output: "text" | "json" | "markdown";
  /** Dry run mode */
  dryRun: boolean;
  /** Working directory */
  workDir: string;
  /** Clean install between tests */
  cleanInstall: boolean;
  /** Popularity weight for sampling */
  popularityWeight: number;
  /** Include prerelease versions */
  includePrerelease: boolean;
  /** Print command output for debugging */
  verbose: boolean;
}
