const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function runCodesign(args) {
  execFileSync('codesign', args, { stdio: 'inherit' });
}

function listImmediateEntries(dir) {
  if (!fs.existsSync(dir)) return [];
  try {
    return fs.readdirSync(dir).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

function isRegularFile(filePath) {
  try {
    return fs.lstatSync(filePath).isFile();
  } catch {
    return false;
  }
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  if (process.env.CSC_LINK || process.env.CSC_NAME) {
    console.log('[afterPack] Paid Apple signing identity detected; skipping ad-hoc signing.');
    return;
  }

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  if (!fs.existsSync(appPath)) {
    throw new Error(`[afterPack] App bundle not found: ${appPath}`);
  }

  console.log(`[afterPack] Applying bottom-up ad-hoc signature: ${appPath}`);

  const frameworksDir = path.join(appPath, 'Contents', 'Frameworks');
  const entries = listImmediateEntries(frameworksDir);

  // 1. Sign nested framework helpers, libraries, ShipIt, then each .framework
  for (const entry of entries) {
    if (!entry.endsWith('.framework')) continue;
    const versionsCurrent = path.join(entry, 'Versions', 'Current');
    const helpersDir = path.join(versionsCurrent, 'Helpers');
    for (const helper of listImmediateEntries(helpersDir)) {
      if (isRegularFile(helper)) {
        runCodesign(['--force', '--sign', '-', helper]);
      }
    }
    const libsDir = path.join(versionsCurrent, 'Libraries');
    for (const lib of listImmediateEntries(libsDir)) {
      if (lib.endsWith('.dylib') && isRegularFile(lib)) {
        runCodesign(['--force', '--sign', '-', lib]);
      }
    }
    const shipIt = path.join(versionsCurrent, 'Resources', 'ShipIt');
    if (isRegularFile(shipIt)) {
      runCodesign(['--force', '--sign', '-', shipIt]);
    }
    runCodesign(['--force', '--sign', '-', entry]);
  }

  // 2. Sign nested Helper .app bundles
  for (const entry of entries) {
    if (entry.endsWith('.app')) {
      runCodesign(['--force', '--sign', '-', entry]);
    }
  }

  // 3. Sign main .app bundle
  runCodesign(['--force', '--sign', '-', appPath]);

  // 4. Verify signature seal strictly so broken arm64 builds fail fast in CI
  runCodesign(['--verify', '--deep', '--strict', '--verbose=2', appPath]);
  console.log('[afterPack] macOS ad-hoc signature verified successfully.');
};
