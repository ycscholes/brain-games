const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

describe("CloudBase backup export", () => {
  let tempRoot;
  const moduleUrl = pathToFileURL(
    path.resolve(__dirname, "../../../scripts/export-cloudbase.mjs"),
  ).href;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cloudbase-backup-test-"));
  });

  afterEach(async () => {
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  function runModule(body) {
    const source = `import * as backup from ${JSON.stringify(moduleUrl)};\nimport fs from 'node:fs/promises';\nimport path from 'node:path';\n${body}`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", source], {
      encoding: "utf8",
    });
    if (result.status !== 0)
      throw new Error(`Node export harness failed with status ${result.status}: ${result.stderr}`);
    return JSON.parse(result.stdout);
  }

  function adapterSource({ collections, documents, objects = [] }) {
    return `
      const collections = ${JSON.stringify(collections)};
      const documents = ${JSON.stringify(documents)};
      const objects = ${JSON.stringify(objects.map(({ key, size, content }) => ({ key, size, content: Buffer.from(content).toString("base64") })))};
      const findCalls = [];
      const adapters = {
        async listCollections() { return collections; },
        async countDocuments(name) { return documents[name].length; },
        async findDocuments(name, { skip, limit }) { findCalls.push({ name, skip, limit }); return documents[name].slice(skip, skip + limit); },
        async listObjects() { return objects.map(({ key, size }) => ({ key, size })); },
        async downloadObject(cloudPath, destination) {
          const object = objects.find((item) => item.key === cloudPath);
          await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
          await fs.writeFile(destination, Buffer.from(object.content, 'base64'), { mode: 0o600 });
        },
        async exportConfigurations(directory) {
          const file = path.join(directory, 'cloudbase-config.json');
          await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
          await fs.writeFile(file, JSON.stringify({ readOnly: true }), { mode: 0o600 });
          return { artifacts: [{ name: 'sample config', status: 'exported', file: 'configuration/cloudbase-config.json' }], errors: [] };
        },
      };
    `;
  }

  test("exports every document from multiple collections across pages", async () => {
    const documents = {
      users: [
        { _id: "u1", OPENID: "openid-1", snapshot: { points: 9 } },
        { _id: "u2", OPENID: "openid-2", snapshot: { points: 3 } },
        { _id: "u3", OPENID: "openid-3", snapshot: { points: 0 } },
      ],
      practice_sessions: [{ _id: "s1", OPENID: "openid-1", gameId: "hidato" }],
    };
    const result =
      runModule(`${adapterSource({ collections: ["users", "practice_sessions"], documents })}
      const result = await backup.createBackup({ baseDir: ${JSON.stringify(tempRoot)}, envId: 'test-env', timestamp: '2026-10-07T00-00-00Z', pageSize: 2, adapters });
      process.stdout.write(JSON.stringify({ manifest: result.manifest, backupDir: result.backupDir, findCalls }));`);
    const { manifest } = result;

    expect(manifest.verification.complete).toBe(true);
    expect(
      manifest.collections.map(({ name, count, countBefore, countAfter }) => ({
        name,
        count,
        countBefore,
        countAfter,
      })),
    ).toEqual([
      { name: "practice_sessions", count: 1, countBefore: 1, countAfter: 1 },
      { name: "users", count: 3, countBefore: 3, countAfter: 3 },
    ]);
    expect(result.findCalls).toEqual([
      { name: "practice_sessions", skip: 0, limit: 2 },
      { name: "users", skip: 0, limit: 2 },
      { name: "users", skip: 2, limit: 2 },
    ]);
    const users = await fs.readFile(
      path.join(result.backupDir, "database", "collections", "users.ndjson"),
      "utf8",
    );
    expect(
      users
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual(documents.users);
    const backupMode = (await fs.stat(result.backupDir)).mode & 0o777;
    const dataMode =
      (await fs.stat(path.join(result.backupDir, "database", "collections", "users.ndjson"))).mode &
      0o777;
    expect(backupMode).toBe(0o700);
    expect(dataMode).toBe(0o600);
  });

  test("rejects a storage key that could escape the backup directory", () => {
    const result = runModule(`
      const safe = backup.mapStoragePath('assets/v4/icon image.png');
      let traversalRejected = false;
      let nestedTraversalRejected = false;
      try { backup.mapStoragePath('../outside.txt'); } catch (error) { traversalRejected = /unsafe/i.test(error.message); }
      try { backup.mapStoragePath('folder/../../outside.txt'); } catch (error) { nestedTraversalRejected = /unsafe/i.test(error.message); }
      process.stdout.write(JSON.stringify({ safe, traversalRejected, nestedTraversalRejected }));`);
    expect(result.safe).toMatch(/^storage\//);
    expect(result.traversalRejected).toBe(true);
    expect(result.nestedTraversalRejected).toBe(true);
  });

  test("writes an incomplete manifest and refuses success when a listed object cannot be downloaded", async () => {
    const result = runModule(`${adapterSource({
      collections: ["users"],
      documents: { users: [{ _id: "u1", OPENID: "openid-1" }] },
      objects: [{ key: "uploads/user-source.png", size: 4, content: "data" }],
    })}
      adapters.downloadObject = async () => { throw new Error('download failed'); };
      let caught;
      try { await backup.createBackup({ baseDir: ${JSON.stringify(tempRoot)}, envId: 'test-env', timestamp: 'failed-export', adapters }); }
      catch (error) { caught = { code: error.code, backupDir: error.backupDir }; }
      process.stdout.write(JSON.stringify(caught));`);
    expect(result.code).toBe("BACKUP_INCOMPLETE");
    const manifest = JSON.parse(
      await fs.readFile(path.join(result.backupDir, "manifest.json"), "utf8"),
    );
    expect(manifest.verification.complete).toBe(false);
    expect(manifest.errors.some(({ stage }) => stage === "storage-download")).toBe(true);
    expect(manifest.objects).toHaveLength(0);
  });

  test("keeps core data verifiable when an optional configuration export is unavailable", async () => {
    const result = runModule(`${adapterSource({ collections: [], documents: {} })}
      adapters.exportConfigurations = async () => ({ artifacts: [], errors: [{ stage: 'storage-rules', resource: 'storage', code: 'CLI_NONZERO' }] });
      const backupResult = await backup.createBackup({ baseDir: ${JSON.stringify(tempRoot)}, envId: 'test-env', timestamp: 'config-gap', adapters });
      const verification = await backup.verifyBackup(backupResult.backupDir);
      process.stdout.write(JSON.stringify({ manifest: backupResult.manifest, verification }));`);

    expect(result.manifest.verification.coreComplete).toBe(true);
    expect(result.manifest.verification.complete).toBe(false);
    expect(result.manifest.configurationErrors).toHaveLength(1);
    expect(result.verification.valid).toBe(true);
    expect(result.verification.archiveComplete).toBe(false);
  });

  test("downloads objects with the configured parallelism and checkpoints each completed object", async () => {
    const result = runModule(`${adapterSource({
      collections: [],
      documents: {},
      objects: [
        { key: "assets/one.bin", size: 3, content: "one" },
        { key: "assets/two.bin", size: 3, content: "two" },
      ],
    })}
      let activeDownloads = 0;
      let maxActiveDownloads = 0;
      let releaseSecondDownload;
      let notifySecondStarted;
      const secondStarted = new Promise((resolve) => { notifySecondStarted = resolve; });
      adapters.downloadObject = async (cloudPath, destination) => {
        activeDownloads += 1;
        maxActiveDownloads = Math.max(maxActiveDownloads, activeDownloads);
        try {
          if (cloudPath.endsWith('two.bin')) {
            notifySecondStarted();
            await new Promise((resolve) => { releaseSecondDownload = resolve; });
          } else {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          const object = objects.find((item) => item.key === cloudPath);
          await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
          await fs.writeFile(destination, Buffer.from(object.content, 'base64'), { mode: 0o600 });
        } finally {
          activeDownloads -= 1;
        }
      };
      const backupPromise = backup.createBackup({ baseDir: ${JSON.stringify(tempRoot)}, envId: 'test-env', timestamp: 'parallel-export', concurrency: 2, adapters });
      await secondStarted;
      await new Promise((resolve) => setTimeout(resolve, 20));
      const partialManifest = JSON.parse(await fs.readFile(path.join(${JSON.stringify(tempRoot)}, 'parallel-export', 'manifest.json'), 'utf8'));
      releaseSecondDownload();
      const backupResult = await backupPromise;
      process.stdout.write(JSON.stringify({ maxActiveDownloads, checkpointCount: partialManifest.objects.length, finalObjectCount: backupResult.manifest.objects.length }));`);

    expect(result.maxActiveDownloads).toBe(2);
    expect(result.checkpointCount).toBe(1);
    expect(result.finalObjectCount).toBe(2);
  });

  test("detects an object whose contents changed after hashing", async () => {
    const result = runModule(`${adapterSource({
      collections: [],
      documents: {},
      objects: [{ key: "assets/v4/icon.png", size: 4, content: "data" }],
    })}
      const result = await backup.createBackup({ baseDir: ${JSON.stringify(tempRoot)}, envId: 'test-env', timestamp: 'hash-export', adapters });
      process.stdout.write(JSON.stringify({ backupDir: result.backupDir, manifest: result.manifest }));`);
    const objectPath = path.join(result.backupDir, result.manifest.objects[0].file);
    await fs.writeFile(objectPath, "tampered");

    const verification = runModule(
      `const result = await backup.verifyBackup(${JSON.stringify(result.backupDir)}); process.stdout.write(JSON.stringify(result));`,
    );
    expect(verification.valid).toBe(false);
    expect(verification.errors.some(({ file }) => file === result.manifest.objects[0].file)).toBe(
      true,
    );
  });

  test("rejects collection counts that do not match the exported NDJSON file", async () => {
    const result = runModule(`${adapterSource({
      collections: ["users"],
      documents: { users: [{ _id: "u1", OPENID: "openid-1" }] },
    })}
      const backupResult = await backup.createBackup({ baseDir: ${JSON.stringify(tempRoot)}, envId: 'test-env', timestamp: 'count-tamper', adapters });
      process.stdout.write(JSON.stringify({ backupDir: backupResult.backupDir, collectionFile: backupResult.manifest.collections[0].file }));`);
    const manifestPath = path.join(result.backupDir, "manifest.json");
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    manifest.collections[0].count = 2;
    manifest.collections[0].countBefore = 2;
    manifest.collections[0].countAfter = 2;
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

    const verification = runModule(
      `const result = await backup.verifyBackup(${JSON.stringify(result.backupDir)}); process.stdout.write(JSON.stringify(result));`,
    );
    expect(verification.valid).toBe(false);
    expect(verification.errors.some(({ code }) => code === "COLLECTION_COUNT_MISMATCH")).toBe(true);
  });

  test("does not overwrite an existing export directory", async () => {
    const result = runModule(`${adapterSource({ collections: [], documents: {} })}
      await backup.createBackup({ baseDir: ${JSON.stringify(tempRoot)}, envId: 'test-env', timestamp: 'same-export', adapters });
      let duplicateRejected = false;
      try { await backup.createBackup({ baseDir: ${JSON.stringify(tempRoot)}, envId: 'test-env', timestamp: 'same-export', adapters }); }
      catch (error) { duplicateRejected = /already exists/i.test(error.message); }
      process.stdout.write(JSON.stringify({ duplicateRejected }));`);
    expect(result.duplicateRejected).toBe(true);
  });
});
