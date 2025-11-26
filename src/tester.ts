import { spawn } from "child_process";
import { rm, readFile, writeFile, cp, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { join } from "path";
import type { TestContext, TestResult } from "./types.js";

interface CommandResult {
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

async function runCommand(
  command: string,
  args: string[],
  options: {
    cwd: string;
    timeout: number;
    env?: Record<string, string>;
  }
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const proc = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      shell: true,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill("SIGTERM");
    }, options.timeout);

    proc.stdout.on("data", (data: Buffer) => {
      stdout += data.toString();
    });

    proc.stderr.on("data", (data: Buffer) => {
      stderr += data.toString();
    });

    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        success: code === 0,
        stdout,
        stderr,
        exitCode: code,
        timedOut,
      });
    });

    proc.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        success: false,
        stdout,
        stderr: stderr + err.message,
        exitCode: null,
        timedOut,
      });
    });
  });
}

function getLockFileNames(packageManager: TestContext["packageManager"]): string[] {
  switch (packageManager) {
    case "npm":
      return ["package-lock.json"];
    case "yarn":
      return ["yarn.lock"];
    case "pnpm":
      return ["pnpm-lock.yaml"];
    case "bun":
      return ["bun.lock", "bun.lockb"];
  }
}

function getInstallCommand(
  packageManager: TestContext["packageManager"]
): [string, string[]] {
  switch (packageManager) {
    case "npm":
      return ["npm", ["install"]];
    case "yarn":
      return ["yarn", ["install"]];
    case "pnpm":
      return ["pnpm", ["install"]];
    case "bun":
      return ["bun", ["install"]];
  }
}

async function modifyPackageJson(
  workDir: string,
  packageName: string,
  version: string
): Promise<void> {
  const packageJsonPath = join(workDir, "package.json");
  const content = await readFile(packageJsonPath, "utf-8");
  const packageJson = JSON.parse(content);

  // Update version in dependencies, devDependencies, or peerDependencies
  const depTypes = ["dependencies", "devDependencies", "peerDependencies"];

  for (const depType of depTypes) {
    if (packageJson[depType]?.[packageName]) {
      packageJson[depType][packageName] = version;
    }
  }

  await writeFile(packageJsonPath, JSON.stringify(packageJson, null, 2));
}

async function restorePackageJson(
  workDir: string,
  backupPath: string
): Promise<void> {
  await cp(backupPath, join(workDir, "package.json"));
}

/**
 * Backs up the project state (package.json and lock file) before testing.
 * @param workDir - Working directory containing the project
 * @param packageManager - The package manager being used
 * @returns Path to the backup directory
 */
export async function backupProjectState(
  workDir: string,
  packageManager: TestContext["packageManager"]
): Promise<string> {
  const backupDir = join(workDir, ".delaxer-state-backup");

  if (existsSync(backupDir)) {
    await rm(backupDir, { recursive: true });
  }
  await mkdir(backupDir, { recursive: true });

  // Backup package.json
  await cp(join(workDir, "package.json"), join(backupDir, "package.json"));

  // Backup lock files if they exist
  const lockFiles = getLockFileNames(packageManager);
  for (const lockFile of lockFiles) {
    const lockPath = join(workDir, lockFile);
    if (existsSync(lockPath)) {
      await cp(lockPath, join(backupDir, lockFile));
    }
  }

  return backupDir;
}

/**
 * Restores the project state from backup after testing completes.
 * Restores package.json, lock file, and reinstalls dependencies.
 * @param workDir - Working directory containing the project
 * @param backupDir - Path to the backup directory
 * @param packageManager - The package manager being used
 */
export async function restoreProjectState(
  workDir: string,
  backupDir: string,
  packageManager: TestContext["packageManager"]
): Promise<void> {
  if (!existsSync(backupDir)) {
    console.warn("No backup found to restore");
    return;
  }

  // Restore package.json
  const packageJsonBackup = join(backupDir, "package.json");
  if (existsSync(packageJsonBackup)) {
    await cp(packageJsonBackup, join(workDir, "package.json"));
  }

  // Restore lock files
  const lockFiles = getLockFileNames(packageManager);
  for (const lockFile of lockFiles) {
    const lockBackup = join(backupDir, lockFile);
    if (existsSync(lockBackup)) {
      await cp(lockBackup, join(workDir, lockFile));
    }
  }

  // Reinstall to restore node_modules to original state
  const [installBin, installArgs] = getInstallCommand(packageManager);
  await runCommand(installBin, installArgs, {
    cwd: workDir,
    timeout: 300000,
  });

  // Cleanup backup
  await rm(backupDir, { recursive: true });
}

/**
 * Tests a specific version of a package by installing, building, and running tests.
 * Handles package.json modification and restoration automatically.
 * @param packageName - The npm package to test
 * @param version - The version string to test
 * @param ctx - Test context with configuration
 * @returns Test result with success status, timing, and error info
 */
export async function testVersion(
  packageName: string,
  version: string,
  ctx: TestContext
): Promise<TestResult> {
  const startTime = Date.now();
  const backupPath = join(ctx.workDir, "package.json.delaxer-backup");

  // Get Node version for reporting
  const nodeVersionResult = await runCommand("node", ["--version"], {
    cwd: ctx.workDir,
    timeout: 5000,
  });
  const nodeVersion = nodeVersionResult.stdout.trim();

  try {
    // Backup original package.json
    await cp(join(ctx.workDir, "package.json"), backupPath);

    // 1. Modify package.json to pin the dependency
    await modifyPackageJson(ctx.workDir, packageName, version);

    // 2. Clean install if requested
    if (ctx.cleanInstall) {
      const nodeModulesPath = join(ctx.workDir, "node_modules");

      if (existsSync(nodeModulesPath)) {
        await rm(nodeModulesPath, { recursive: true });
      }

      const lockFiles = getLockFileNames(ctx.packageManager);
      for (const lockFile of lockFiles) {
        const lockFilePath = join(ctx.workDir, lockFile);
        if (existsSync(lockFilePath)) {
          await rm(lockFilePath);
        }
      }
    }

    // 3. Install dependencies
    const [installBin, installArgs] = ctx.installCommand
      ? [ctx.installCommand.split(" ")[0] ?? "npm", ctx.installCommand.split(" ").slice(1)]
      : getInstallCommand(ctx.packageManager);

    const installResult = await runCommand(
      installBin,
      installArgs,
      {
        cwd: ctx.workDir,
        timeout: ctx.timeout,
      }
    );

    if (ctx.verbose) {
      printVerboseOutput("install", installResult);
    }

    if (!installResult.success) {
      return {
        version,
        success: false,
        failureStage: "install",
        failureReason: truncateError(installResult.stderr || installResult.stdout),
        duration: Date.now() - startTime,
        nodeVersion,
      };
    }

    // 4. Typecheck (if configured)
    if (ctx.typecheckCommand) {
      const typecheckParts = ctx.typecheckCommand.split(" ");
      const typecheckResult = await runCommand(
        typecheckParts[0] ?? "tsc",
        typecheckParts.slice(1),
        {
          cwd: ctx.workDir,
          timeout: ctx.timeout,
        }
      );

      if (ctx.verbose) {
        printVerboseOutput("typecheck", typecheckResult);
      }

      if (!typecheckResult.success) {
        return {
          version,
          success: false,
          failureStage: "typecheck",
          failureReason: truncateError(
            typecheckResult.stderr || typecheckResult.stdout
          ),
          duration: Date.now() - startTime,
          nodeVersion,
        };
      }
    }

    // 5. Build (if configured)
    if (ctx.buildCommand) {
      const buildParts = ctx.buildCommand.split(" ");
      const buildResult = await runCommand(
        buildParts[0] ?? "npm",
        buildParts.slice(1),
        {
          cwd: ctx.workDir,
          timeout: ctx.timeout,
        }
      );

      if (ctx.verbose) {
        printVerboseOutput("build", buildResult);
      }

      if (!buildResult.success) {
        return {
          version,
          success: false,
          failureStage: "build",
          failureReason: truncateError(buildResult.stderr || buildResult.stdout),
          duration: Date.now() - startTime,
          nodeVersion,
        };
      }
    }

    // 6. Run tests
    const testParts = ctx.testCommand.split(" ");
    const testResult = await runCommand(
      testParts[0] ?? "npm",
      testParts.slice(1),
      {
        cwd: ctx.workDir,
        timeout: ctx.timeout,
      }
    );

    if (ctx.verbose) {
      printVerboseOutput("test", testResult);
    }

    return {
      version,
      success: testResult.success,
      failureStage: testResult.success ? undefined : "test",
      failureReason: testResult.success
        ? undefined
        : truncateError(testResult.stderr || testResult.stdout),
      duration: Date.now() - startTime,
      nodeVersion,
    };
  } finally {
    // Restore original package.json
    if (existsSync(backupPath)) {
      await restorePackageJson(ctx.workDir, backupPath);
      await rm(backupPath);
    }
  }
}

function truncateError(error: string, maxLength: number = 500): string {
  if (error.length <= maxLength) return error;
  return error.slice(0, maxLength) + "... (truncated)";
}

function printVerboseOutput(stage: string, result: CommandResult): void {
  console.log(`\n--- ${stage} output ---`);
  if (result.stdout.trim()) {
    console.log(result.stdout);
  }
  if (result.stderr.trim()) {
    console.log(result.stderr);
  }
  console.log(`--- end ${stage} output ---\n`);
}

/**
 * Creates an isolated working directory for testing.
 * Copies essential project files and source directories.
 * @param sourceDir - Source project directory to copy from
 * @param sessionId - Session ID for unique directory naming
 * @returns Path to the isolated working directory
 */
export async function createIsolatedWorkDir(
  sourceDir: string,
  sessionId: string
): Promise<string> {
  const isolatedDir = join(sourceDir, `.delaxer-workspace-${sessionId}`);

  if (existsSync(isolatedDir)) {
    await rm(isolatedDir, { recursive: true });
  }

  await mkdir(isolatedDir, { recursive: true });

  // Copy essential files
  const filesToCopy = [
    "package.json",
    "tsconfig.json",
    ".npmrc",
    ".yarnrc",
    ".yarnrc.yml",
  ];

  for (const file of filesToCopy) {
    const sourcePath = join(sourceDir, file);
    if (existsSync(sourcePath)) {
      await cp(sourcePath, join(isolatedDir, file));
    }
  }

  // Copy source directories
  const dirsToCopy = ["src", "lib", "test", "tests", "__tests__", "spec"];

  for (const dir of dirsToCopy) {
    const sourcePath = join(sourceDir, dir);
    if (existsSync(sourcePath)) {
      await cp(sourcePath, join(isolatedDir, dir), { recursive: true });
    }
  }

  return isolatedDir;
}

/**
 * Removes an isolated working directory created by createIsolatedWorkDir.
 * Only removes directories matching the delaxer workspace pattern.
 * @param workDir - Path to the isolated working directory
 */
export async function cleanupIsolatedWorkDir(workDir: string): Promise<void> {
  if (workDir.includes(".delaxer-workspace-") && existsSync(workDir)) {
    await rm(workDir, { recursive: true });
  }
}

/**
 * Detects the package manager used in a project by checking for lock files.
 * @param workDir - Working directory to check
 * @returns Detected package manager: "bun", "pnpm", "yarn", or "npm" (default)
 */
export function detectPackageManager(
  workDir: string
): TestContext["packageManager"] {
  if (existsSync(join(workDir, "bun.lock")) || existsSync(join(workDir, "bun.lockb"))) return "bun";
  if (existsSync(join(workDir, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(workDir, "yarn.lock"))) return "yarn";
  return "npm";
}
