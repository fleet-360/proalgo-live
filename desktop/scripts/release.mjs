// Publishes a new version to GitHub Releases; installed apps pick it up automatically.
//
//   npm run release            -> bumps the patch version (1.3.0 -> 1.3.1)
//   npm run release -- minor   -> 1.3.0 -> 1.4.0
//   npm run release -- resume  -> runs the build of the current version again (after a failed run)
//
// This script only bumps the version, tags it and pushes. The installer is built and SIGNED
// (Azure Artifact Signing, "PRO ALGORITHM LTD") by GitHub Actions: .github/workflows/release-desktop.yml.
// The release is public, so it is built WITHOUT config.build.json (the access code), which is
// git-ignored and never leaves this computer.
// For a ready-to-run installer with the code inside, to hand out privately, use `npm run dist`
// (built here, unsigned).
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "fleet-360/proalgo-live";
const WORKFLOW = "release-desktop.yml";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkgPath = path.join(root, "package.json");

const mode = process.argv[2] || "patch";
const run = (cmd) => execSync(cmd, { cwd: root, stdio: "inherit" });
const gh = (args, opts = {}) => execFileSync("gh", args, { cwd: root, encoding: "utf8", ...opts });
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));

if (mode !== "resume") {
  const dirty = execSync("git status --porcelain", { cwd: root, encoding: "utf8" }).trim();
  if (dirty) throw new Error(`Commit your changes first, the release is built from what is committed:\n${dirty}`);
  const [maj, min, pat] = pkg.version.split(".").map(Number);
  pkg.version = mode === "major" ? `${maj + 1}.0.0` : mode === "minor" ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  run(`git commit -q -m "Release desktop ${pkg.version}" -- package.json`);
  run(`git tag v${pkg.version}`);
  // The tag push starts the build-sign-publish run.
  run(`git push -q origin HEAD v${pkg.version}`);
} else {
  gh(["workflow", "run", WORKFLOW, "-R", REPO, "--ref", `v${pkg.version}`], { stdio: "inherit" });
}
const version = pkg.version;
console.log(`Building and signing ${version} on GitHub Actions…`);

// Find the run for this tag (it takes a few seconds to appear), then follow it.
let runId = "";
for (let i = 0; i < 20 && !runId; i++) {
  execSync(process.platform === "win32" ? "ping -n 4 127.0.0.1 >NUL" : "sleep 3");
  runId = gh(["run", "list", "-R", REPO, "-w", WORKFLOW, "-b", `v${version}`, "-L", "1", "--json", "databaseId", "--jq", ".[0].databaseId // empty"]).trim();
}
if (!runId) {
  console.log(`Could not find the run yet. Follow it here: https://github.com/${REPO}/actions/workflows/${WORKFLOW}`);
  process.exit(0);
}
try {
  gh(["run", "watch", runId, "-R", REPO, "--exit-status"], { stdio: "inherit" });
} catch {
  throw new Error(`The release run failed: https://github.com/${REPO}/actions/runs/${runId}\nFix it, then: npm run release -- resume`);
}

const exe = `ProAlgorithmLive-Setup-${version}.exe`;
console.log(`\nPublished ${version} (signed): https://github.com/${REPO}/releases/tag/v${version}`);
console.log("Installed apps update themselves. Public installer for new computers (asks for the access code once):");
console.log(`https://github.com/${REPO}/releases/latest/download/${exe}`);
