import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyBackup } from "./export-cloudbase.mjs";

async function main() {
  const [backupDir, ...extra] = process.argv.slice(2);
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    process.stdout.write("Usage: node scripts/verify-cloudbase-backup.mjs <backup-directory>\n");
    return;
  }
  if (extra.length || !backupDir) {
    process.stdout.write("Usage: node scripts/verify-cloudbase-backup.mjs <backup-directory>\n");
    process.exitCode = 2;
    return;
  }

  try {
    const result = await verifyBackup(path.resolve(backupDir));
    process.stdout.write(
      `${JSON.stringify({
        valid: result.valid,
        archiveComplete: result.archiveComplete,
        configurationsComplete: result.configurationsComplete,
        configurationErrors: result.configurationErrors,
        filesChecked: result.filesChecked,
        bytesChecked: result.bytesChecked,
        collections: result.collectionTotal,
        documents: result.collectionCount,
        objects: result.objectCount,
        configurationArtifacts: result.configurationArtifactCount,
        errors: result.errors.length,
      })}\n`,
    );
    if (!result.valid) process.exitCode = 1;
  } catch {
    process.stderr.write('{"valid":false,"errors":1}\n');
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
