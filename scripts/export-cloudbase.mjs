import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const FORMAT_VERSION = 1;
const DEFAULT_PAGE_SIZE = 100;
const CONTROL_FILES = new Set(["manifest.json", "sha256.json", "report.json"]);
const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIRECTORY, "..");

export class BackupIncompleteError extends Error {
  constructor(backupDir, manifest) {
    super("CloudBase backup is incomplete");
    this.name = "BackupIncompleteError";
    this.code = "BACKUP_INCOMPLETE";
    this.backupDir = backupDir;
    this.manifest = manifest;
  }
}

function safeSegment(segment) {
  if (!segment || segment === "." || segment === ".." || /[\\/\0-\x1f\x7f]/.test(segment)) {
    throw new Error("unsafe path segment");
  }
  return encodeURIComponent(segment);
}

export function mapStoragePath(cloudPath) {
  if (
    typeof cloudPath !== "string" ||
    !cloudPath ||
    cloudPath.startsWith("/") ||
    cloudPath.includes("\\")
  ) {
    throw new Error("unsafe storage path");
  }
  const segments = cloudPath.split("/");
  if (
    segments.some(
      (segment) => !segment || segment === "." || segment === ".." || /[\0-\x1f\x7f]/.test(segment),
    )
  ) {
    throw new Error("unsafe storage path");
  }
  return path.posix.join("storage", ...segments.map((segment) => encodeURIComponent(segment)));
}

function mapNamePath(base, name, suffix = ".json") {
  return path.posix.join(base, `${safeSegment(name)}${suffix}`);
}

function safeErrorCode(error) {
  const candidate = typeof error?.code === "string" ? error.code : error?.name;
  return typeof candidate === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(candidate)
    ? candidate
    : "operation-failed";
}

function addError(manifest, stage, resource, error) {
  manifest.errors.push({ stage, resource, code: safeErrorCode(error) });
}

function addConfigurationError(manifest, stage, resource, error) {
  manifest.configurationErrors.push({ stage, resource, code: safeErrorCode(error) });
}

async function ensurePrivateDirectory(directory) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.chmod(directory, 0o700);
}

async function writePrivateFile(file, contents) {
  await ensurePrivateDirectory(path.dirname(file));
  await fs.writeFile(file, contents, { mode: 0o600, flag: "w" });
  await fs.chmod(file, 0o600);
}

async function writeJson(file, value) {
  await writePrivateFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function writeManifest(backupDir, manifest) {
  const temporaryPath = path.join(backupDir, ".manifest.json.tmp");
  await writePrivateFile(temporaryPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await fs.rename(temporaryPath, path.join(backupDir, "manifest.json"));
  await fs.chmod(path.join(backupDir, "manifest.json"), 0o600);
}

async function hashFile(file) {
  const hash = createHash("sha256");
  const contents = await fs.readFile(file);
  hash.update(contents);
  return { size: contents.byteLength, sha256: hash.digest("hex") };
}

function isWithinDirectory(root, relativeFile) {
  if (
    typeof relativeFile !== "string" ||
    path.isAbsolute(relativeFile) ||
    relativeFile.includes("\\")
  )
    return false;
  const segments = relativeFile.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return false;
  const resolvedRoot = path.resolve(root);
  const resolvedFile = path.resolve(resolvedRoot, relativeFile);
  return resolvedFile.startsWith(`${resolvedRoot}${path.sep}`);
}

async function listBackupFiles(root, directory = root) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name);
    const relativePath = path.relative(root, absolutePath).split(path.sep).join("/");
    if (entry.isSymbolicLink()) throw new Error(`unsafe symlink in backup: ${relativePath}`);
    if (entry.isDirectory()) {
      files.push(...(await listBackupFiles(root, absolutePath)));
    } else if (entry.isFile()) {
      files.push(relativePath);
    } else {
      throw new Error(`unsupported file type in backup: ${relativePath}`);
    }
  }
  return files.sort();
}

async function protectBackupTree(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const absolutePath = path.join(root, entry.name);
    if (entry.isSymbolicLink()) throw new Error("unsafe symlink in backup");
    if (entry.isDirectory()) {
      await protectBackupTree(absolutePath);
      await fs.chmod(absolutePath, 0o700);
    } else if (entry.isFile()) {
      await fs.chmod(absolutePath, 0o600);
    }
  }
}

async function buildSha256Manifest(backupDir) {
  const files = (await listBackupFiles(backupDir)).filter((file) => !CONTROL_FILES.has(file));
  const entries = [];
  for (const file of files) {
    const result = await hashFile(path.join(backupDir, file));
    entries.push({ file, size: result.size, sha256: result.sha256 });
  }
  return {
    algorithm: "sha256",
    files: entries,
    totalFiles: entries.length,
    totalBytes: entries.reduce((sum, entry) => sum + entry.size, 0),
  };
}

function parseCliJson(stdout) {
  const lines = String(stdout).split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^\s*[\[{]/.test(lines[index])) continue;
    try {
      return JSON.parse(lines.slice(index).join("\n"));
    } catch {
      // Continue in case a CLI progress line happened to start with a brace.
    }
  }
  throw Object.assign(new Error("CloudBase CLI returned invalid JSON"), { code: "INVALID_JSON" });
}

function runCli(
  args,
  { envId, cwd = PROJECT_ROOT, timeoutMs = 30 * 60 * 1000, tcbBin = process.env.TCB_BIN || "tcb" },
) {
  return new Promise((resolve, reject) => {
    const child = spawn(tcbBin, ["--env-id", envId, ...args], {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    let outputBytes = 0;
    let settled = false;
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      if (!settled) {
        settled = true;
        reject(
          Object.assign(new Error("CloudBase CLI command timed out"), { code: "CLI_TIMEOUT" }),
        );
      }
    }, timeoutMs);
    const collect = (target) => (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > 512 * 1024 * 1024) {
        child.kill("SIGTERM");
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(
            Object.assign(new Error("CloudBase CLI output exceeded limit"), {
              code: "CLI_OUTPUT_LIMIT",
            }),
          );
        }
        return;
      }
      target.push(chunk);
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.on("error", (error) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(
        Object.assign(new Error("Unable to run CloudBase CLI"), {
          code: error.code || "CLI_START_FAILED",
        }),
      );
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (exitCode !== 0) {
        reject(
          Object.assign(new Error("CloudBase CLI command failed"), {
            code: "CLI_NONZERO",
            exitCode,
          }),
        );
        return;
      }
      resolve({
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });
  });
}

function commandPayload(args, envId) {
  return runCli(args, { envId }).then(({ stdout }) => parseCliJson(stdout));
}

function unpackMgoResults(parsed) {
  const results = parsed?.data?.results ?? parsed?.results;
  if (!Array.isArray(results) || results.length === 0) {
    throw Object.assign(new Error("NoSQL command returned no result"), {
      code: "NOSQL_RESULT_MISSING",
    });
  }
  let value = results[0];
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw Object.assign(new Error("NoSQL command returned invalid result"), {
        code: "NOSQL_RESULT_INVALID",
      });
    }
  }
  return value;
}

function countValue(result) {
  const first = Array.isArray(result) ? result[0] : result;
  const raw = first?.n ?? first?.count;
  const value =
    typeof raw === "object" && raw !== null
      ? Number(raw.$numberInt ?? raw.$numberLong ?? raw.$numberDouble)
      : Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw Object.assign(new Error("NoSQL count result is invalid"), {
      code: "NOSQL_COUNT_INVALID",
    });
  }
  return value;
}

function collectionCommand(name, type, value) {
  return JSON.stringify([{ TableName: name, CommandType: type, Command: JSON.stringify(value) }]);
}

function createCloudBaseAdapters(envId) {
  async function noSqlCommand(command) {
    const parsed = await commandPayload(
      ["db", "nosql", "execute", "--command", command, "--json"],
      envId,
    );
    return unpackMgoResults(parsed);
  }

  return {
    async listCollections() {
      const result = await noSqlCommand(
        collectionCommand("$cmd", "COMMAND", {
          listCollections: 1,
          filter: { type: "collection" },
        }),
      );
      if (!Array.isArray(result))
        throw Object.assign(new Error("Collection inventory is invalid"), {
          code: "COLLECTION_LIST_INVALID",
        });
      const names = result.map((entry) => entry?.name);
      if (names.some((name) => typeof name !== "string" || !name)) {
        throw Object.assign(new Error("Collection inventory contains an invalid item"), {
          code: "COLLECTION_NAME_MISSING",
        });
      }
      return names.sort();
    },
    async countDocuments(name) {
      const result = await noSqlCommand(
        collectionCommand(name, "COMMAND", { count: name, query: {} }),
      );
      return countValue(result);
    },
    async findDocuments(name, { skip, limit }) {
      const result = await noSqlCommand(
        collectionCommand(name, "QUERY", {
          find: name,
          filter: {},
          skip,
          limit,
          sort: { _id: 1 },
        }),
      );
      if (!Array.isArray(result))
        throw Object.assign(new Error("Collection page is invalid"), {
          code: "COLLECTION_PAGE_INVALID",
        });
      return result;
    },
    async listObjects() {
      const parsed = await commandPayload(["storage", "list", "--json"], envId);
      const data = parsed?.data;
      const objects = Array.isArray(data) ? data : (data?.files ?? parsed?.files);
      if (!Array.isArray(objects))
        throw Object.assign(new Error("Storage inventory is invalid"), {
          code: "STORAGE_LIST_INVALID",
        });
      const reportedTotal = Number(parsed?.meta?.total ?? data?.total);
      if (Number.isFinite(reportedTotal) && reportedTotal !== objects.length) {
        throw Object.assign(new Error("Storage inventory was truncated"), {
          code: "STORAGE_LIST_TRUNCATED",
        });
      }
      return objects.map((item) => ({
        key: item?.key,
        size: Number(item?.size),
        eTag: item?.eTag ?? item?.etag ?? null,
        lastModified: item?.lastModified ?? null,
      }));
    },
    async downloadObject(cloudPath, destination) {
      await ensurePrivateDirectory(path.dirname(destination));
      await runCli(["storage", "download", cloudPath, destination, "--json"], { envId });
      await fs.chmod(destination, 0o600);
    },
    async exportConfigurations(directory, collectionNames) {
      return exportCloudConfigurations({ directory, collectionNames, envId, noSqlCommand });
    },
  };
}

async function exportCloudConfigurations({ directory, collectionNames, envId, noSqlCommand }) {
  const artifacts = [];
  const errors = [];
  const exportCommandJson = async (args, file, stage, resource) => {
    try {
      const result = await commandPayload(args, envId);
      await writeJson(path.join(directory, file), result);
      artifacts.push({
        name: stage,
        status: "exported",
        file: path.posix.join("configuration", file),
      });
      return result;
    } catch (error) {
      errors.push({ stage, resource, code: safeErrorCode(error) });
      return null;
    }
  };

  for (const name of collectionNames) {
    const file = path.posix.join("database", "indexes", `${safeSegment(name)}.json`);
    try {
      const result = await noSqlCommand(collectionCommand(name, "COMMAND", { listIndexes: name }));
      await writeJson(path.join(directory, file), result);
      artifacts.push({
        name: `indexes:${name}`,
        status: "exported",
        file: path.posix.join("configuration", file),
      });
    } catch (error) {
      errors.push({ stage: "database-indexes", resource: name, code: safeErrorCode(error) });
    }
  }

  await exportCommandJson(
    ["permission", "get", "collection", "--json"],
    "database/collection-permissions.json",
    "collection-permissions",
    "collections",
  );
  await exportCommandJson(
    ["permission", "get", "storage", "--json"],
    "storage/permissions.json",
    "storage-permissions",
    "storage",
  );
  await exportCommandJson(
    ["storage", "rules", "get", "--json"],
    "storage/rules.json",
    "storage-rules",
    "storage",
  );

  let functions = [];
  try {
    const pageSize = 100;
    const seen = new Set();
    for (let offset = 0; ; ) {
      const parsed = await commandPayload(
        ["fn", "list", "--limit", String(pageSize), "--offset", String(offset), "--json"],
        envId,
      );
      const items = Array.isArray(parsed?.data)
        ? parsed.data
        : Array.isArray(parsed)
          ? parsed
          : null;
      if (!items)
        throw Object.assign(new Error("Function inventory is invalid"), {
          code: "FUNCTION_LIST_INVALID",
        });
      for (const item of items) {
        const name = item?.name ?? item?.FunctionName;
        if (typeof name !== "string" || !name)
          throw Object.assign(new Error("Function inventory item is invalid"), {
            code: "FUNCTION_NAME_MISSING",
          });
        if (seen.has(name))
          throw Object.assign(new Error("Function inventory contains duplicates"), {
            code: "FUNCTION_LIST_DUPLICATE",
          });
        seen.add(name);
        functions.push(name);
      }
      if (items.length < pageSize) break;
      offset += items.length;
    }
  } catch (error) {
    errors.push({ stage: "function-list", resource: "functions", code: safeErrorCode(error) });
  }

  for (const name of functions) {
    const segment = safeSegment(name);
    const detailFile = path.posix.join("functions", `${segment}.json`);
    try {
      const detail = await commandPayload(["fn", "detail", name, "--json"], envId);
      const payload = detail?.data ?? detail;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw Object.assign(new Error("Function detail is invalid"), {
          code: "FUNCTION_DETAIL_INVALID",
        });
      }
      await writeJson(path.join(directory, detailFile), payload);
      artifacts.push({
        name: `function:${name}`,
        status: "exported",
        file: path.posix.join("configuration", detailFile),
      });
    } catch (error) {
      errors.push({ stage: "function-detail", resource: name, code: safeErrorCode(error) });
    }

    const codeDirectory = path.join(directory, "..", "functions", segment);
    try {
      await ensurePrivateDirectory(path.dirname(codeDirectory));
      await runCli(["fn", "code", "download", name, codeDirectory, "--json"], { envId });
      artifacts.push({
        name: `function-code:${name}`,
        status: "exported",
        file: path.posix
          .relative(path.join(directory, ".."), codeDirectory)
          .split(path.sep)
          .join("/"),
      });
    } catch (error) {
      errors.push({ stage: "function-code", resource: name, code: safeErrorCode(error) });
    }
  }

  return { artifacts, errors };
}

function normalizedInventory(items, itemType) {
  if (!Array.isArray(items))
    throw Object.assign(new Error(`${itemType} inventory is invalid`), {
      code: `${itemType.toUpperCase()}_LIST_INVALID`,
    });
  const seen = new Set();
  return items
    .map((item) => {
      const name = itemType === "collection" ? item : item?.key;
      if (typeof name !== "string" || !name)
        throw Object.assign(new Error(`${itemType} inventory item is invalid`), {
          code: `${itemType.toUpperCase()}_ITEM_INVALID`,
        });
      if (seen.has(name))
        throw Object.assign(new Error(`${itemType} inventory contains duplicates`), {
          code: `${itemType.toUpperCase()}_DUPLICATE`,
        });
      seen.add(name);
      if (itemType === "collection") return name;
      const size = Number(item.size);
      if (!Number.isSafeInteger(size) || size < 0)
        throw Object.assign(new Error("Storage object size is invalid"), {
          code: "STORAGE_SIZE_INVALID",
        });
      return { key: name, size, eTag: item.eTag ?? null, lastModified: item.lastModified ?? null };
    })
    .sort((left, right) => {
      const leftName = typeof left === "string" ? left : left.key;
      const rightName = typeof right === "string" ? right : right.key;
      return leftName.localeCompare(rightName);
    });
}

function sameInventory(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function runWithConcurrency(items, concurrency, worker) {
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(workers);
}

async function exportCollection(backupDir, name, pageSize, adapters) {
  const relativeFile = mapNamePath("database/collections", name, ".ndjson");
  const destination = path.join(backupDir, ...relativeFile.split("/"));
  await ensurePrivateDirectory(path.dirname(destination));
  const countBefore = await adapters.countDocuments(name);
  if (!Number.isSafeInteger(countBefore) || countBefore < 0)
    throw Object.assign(new Error("Collection count is invalid"), {
      code: "COLLECTION_COUNT_INVALID",
    });

  let exportedCount = 0;
  let pages = 0;
  const handle = await fs.open(
    destination,
    fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
    0o600,
  );
  try {
    for (let skip = 0; skip < countBefore || (countBefore === 0 && skip === 0); skip += pageSize) {
      const page = await adapters.findDocuments(name, { skip, limit: pageSize });
      pages += 1;
      if (!Array.isArray(page))
        throw Object.assign(new Error("Collection page is invalid"), {
          code: "COLLECTION_PAGE_INVALID",
        });
      if (page.length > pageSize)
        throw Object.assign(new Error("Collection page exceeds requested limit"), {
          code: "COLLECTION_PAGE_OVERSIZED",
        });
      for (const document of page) {
        if (
          !document ||
          typeof document !== "object" ||
          Array.isArray(document) ||
          !Object.hasOwn(document, "_id")
        ) {
          throw Object.assign(new Error("Collection document is invalid or missing _id"), {
            code: "COLLECTION_DOCUMENT_INVALID",
          });
        }
        await handle.write(`${JSON.stringify(document)}\n`);
        exportedCount += 1;
      }
      if (page.length < pageSize) break;
    }
  } finally {
    await handle.close();
    await fs.chmod(destination, 0o600);
  }

  const countAfter = await adapters.countDocuments(name);
  if (exportedCount !== countBefore || countAfter !== countBefore) {
    throw Object.assign(new Error("Collection count changed or pagination was incomplete"), {
      code: "COLLECTION_COUNT_MISMATCH",
    });
  }
  return {
    name,
    count: exportedCount,
    countBefore,
    countAfter,
    pages,
    file: relativeFile,
    format: "ndjson",
    status: "complete",
  };
}

function safeRelativePath(backupDir, relativeFile) {
  if (!isWithinDirectory(backupDir, relativeFile)) throw new Error("unsafe backup manifest path");
  return path.join(backupDir, ...relativeFile.split("/"));
}

async function verifyCollectionFile(root, collection, errors) {
  const { count, countBefore, countAfter, pages, file, status, format } = collection;
  if (
    status !== "complete" ||
    format !== "ndjson" ||
    !Number.isSafeInteger(count) ||
    count < 0 ||
    countBefore !== count ||
    countAfter !== count ||
    !Number.isSafeInteger(pages) ||
    pages < 1
  ) {
    errors.push({
      file: typeof file === "string" ? file : undefined,
      code: "COLLECTION_METADATA_INVALID",
    });
    return 0;
  }
  let actualCount = 0;
  try {
    const input = createReadStream(safeRelativePath(root, file), { encoding: "utf8" });
    const lines = createInterface({ input, crlfDelay: Infinity });
    for await (const line of lines) {
      const lineNumber = actualCount + 1;
      if (!line) {
        errors.push({ file, line: lineNumber, code: "COLLECTION_DOCUMENT_INVALID" });
        continue;
      }
      try {
        const document = JSON.parse(line);
        if (
          !document ||
          typeof document !== "object" ||
          Array.isArray(document) ||
          !Object.hasOwn(document, "_id")
        ) {
          errors.push({ file, line: lineNumber, code: "COLLECTION_DOCUMENT_INVALID" });
        }
      } catch {
        errors.push({ file, line: lineNumber, code: "COLLECTION_DOCUMENT_INVALID" });
      }
      actualCount += 1;
    }
  } catch {
    errors.push({
      file: typeof file === "string" ? file : undefined,
      code: "COLLECTION_FILE_UNAVAILABLE",
    });
    return 0;
  }
  if (actualCount !== count) errors.push({ file, code: "COLLECTION_COUNT_MISMATCH" });
  return actualCount;
}

export async function verifyBackup(backupDir) {
  const root = path.resolve(backupDir);
  const errors = [];
  let manifest;
  let hashManifest;
  try {
    manifest = JSON.parse(await fs.readFile(path.join(root, "manifest.json"), "utf8"));
    hashManifest = JSON.parse(await fs.readFile(path.join(root, "sha256.json"), "utf8"));
  } catch {
    return {
      valid: false,
      errors: [{ code: "BACKUP_CONTROL_FILE_INVALID" }],
      filesChecked: 0,
      bytesChecked: 0,
    };
  }
  if (
    !manifest ||
    typeof manifest !== "object" ||
    Array.isArray(manifest) ||
    !hashManifest ||
    typeof hashManifest !== "object" ||
    Array.isArray(hashManifest)
  ) {
    return {
      valid: false,
      errors: [{ code: "BACKUP_CONTROL_FILE_INVALID" }],
      filesChecked: 0,
      bytesChecked: 0,
    };
  }
  if (hashManifest.algorithm !== "sha256" || !Array.isArray(hashManifest.files)) {
    errors.push({ code: "HASH_MANIFEST_INVALID" });
  }
  const listed = new Set();
  const hashEntries = Array.isArray(hashManifest.files) ? hashManifest.files : [];
  let bytesChecked = 0;
  for (const entry of hashEntries) {
    if (!entry || typeof entry.file !== "string" || listed.has(entry.file)) {
      errors.push({ code: "HASH_ENTRY_INVALID" });
      continue;
    }
    listed.add(entry.file);
    try {
      const absolute = safeRelativePath(root, entry.file);
      const actual = await hashFile(absolute);
      bytesChecked += actual.size;
      if (actual.size !== entry.size || actual.sha256 !== entry.sha256) {
        errors.push({ file: entry.file, code: "HASH_MISMATCH" });
      }
    } catch {
      errors.push({ file: entry.file, code: "HASH_FILE_UNAVAILABLE" });
    }
  }

  let collectionCount = 0;
  try {
    const diskFiles = (await listBackupFiles(root)).filter((file) => !CONTROL_FILES.has(file));
    for (const file of diskFiles) {
      if (!listed.has(file)) errors.push({ file, code: "HASH_ENTRY_MISSING" });
    }
    const collectionNames = new Set();
    for (const collection of manifest.collections ?? []) {
      if (
        !collection ||
        typeof collection.name !== "string" ||
        collectionNames.has(collection.name)
      ) {
        errors.push({ code: "COLLECTION_INVENTORY_INVALID" });
        continue;
      }
      collectionNames.add(collection.name);
      let expectedFile;
      try {
        expectedFile = mapNamePath("database/collections", collection.name, ".ndjson");
      } catch {
        errors.push({ code: "COLLECTION_PATH_INVALID" });
        continue;
      }
      if (collection.file !== expectedFile)
        errors.push({ file: collection.file, code: "COLLECTION_PATH_MISMATCH" });
      if (!collection.file || !listed.has(collection.file))
        errors.push({ file: collection.file, code: "COLLECTION_HASH_MISSING" });
      collectionCount += await verifyCollectionFile(root, collection, errors);
    }
    if (
      manifest.collectionInventory?.stable !== true ||
      manifest.collectionInventory?.countBefore !== manifest.collections?.length ||
      manifest.collectionInventory?.countAfter !== manifest.collections?.length
    ) {
      errors.push({ code: "COLLECTION_INVENTORY_MISMATCH" });
    }
    const objectCloudPaths = new Set();
    for (const object of manifest.objects ?? []) {
      if (
        !object ||
        typeof object.cloudPath !== "string" ||
        objectCloudPaths.has(object.cloudPath)
      ) {
        errors.push({ code: "OBJECT_INVENTORY_INVALID" });
        continue;
      }
      objectCloudPaths.add(object.cloudPath);
      try {
        if (object.file !== mapStoragePath(object.cloudPath))
          errors.push({ file: object.file, code: "OBJECT_PATH_MISMATCH" });
      } catch {
        errors.push({ code: "OBJECT_PATH_INVALID" });
      }
      if (object.file && !listed.has(object.file))
        errors.push({ file: object.file, code: "OBJECT_HASH_MISSING" });
      if (object.status !== "downloaded" || !Number.isSafeInteger(object.size) || object.size < 0) {
        errors.push({ file: object.file, code: "OBJECT_METADATA_INVALID" });
      }
      const hash = hashEntries.find((entry) => entry.file === object.file);
      if (hash && (hash.sha256 !== object.sha256 || hash.size !== object.size)) {
        errors.push({ file: object.file, code: "OBJECT_HASH_METADATA_MISMATCH" });
      }
    }
    if (
      manifest.objectInventory?.stable !== true ||
      manifest.objectInventory?.countBefore !== manifest.objects?.length ||
      manifest.objectInventory?.countAfter !== manifest.objects?.length
    ) {
      errors.push({ code: "OBJECT_INVENTORY_MISMATCH" });
    }
  } catch {
    errors.push({ code: "BACKUP_TREE_INVALID" });
  }

  const filesChecked = hashEntries.length;
  const bytesConsistent =
    hashManifest.totalFiles === filesChecked && hashManifest.totalBytes === bytesChecked;
  if (!bytesConsistent) errors.push({ code: "HASH_TOTAL_MISMATCH" });
  const coreComplete =
    manifest.verification?.coreComplete === true &&
    manifest.verification?.dataComplete === true &&
    manifest.verification?.objectsComplete === true &&
    manifest.verification?.hashesValid === true &&
    manifest.errors?.length === 0;
  if (!coreComplete) errors.push({ code: "CORE_BACKUP_INCOMPLETE" });
  return {
    valid: errors.length === 0,
    archiveComplete: manifest.verification?.complete === true,
    configurationsComplete: manifest.verification?.configurationsComplete === true,
    configurationErrors: manifest.configurationErrors?.length ?? 0,
    errors,
    filesChecked,
    bytesChecked,
    collectionCount,
    collectionTotal: manifest.collections?.length ?? 0,
    objectCount: manifest.objects?.length ?? 0,
    configurationArtifactCount: manifest.configurationArtifacts?.length ?? 0,
  };
}

export async function createBackup({
  baseDir = path.join(PROJECT_ROOT, "tmp", "cloudbase-export"),
  envId,
  timestamp = new Date().toISOString().replace(/[:.]/g, "-"),
  pageSize = DEFAULT_PAGE_SIZE,
  concurrency = 4,
  adapters,
}) {
  if (typeof envId !== "string" || !envId.trim()) throw new Error("envId is required");
  if (!/^[A-Za-z0-9T_.-]+$/.test(timestamp) || timestamp === "." || timestamp === "..")
    throw new Error("unsafe export timestamp");
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1000)
    throw new Error("pageSize must be between 1 and 1000");
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 16)
    throw new Error("concurrency must be between 1 and 16");
  if (!adapters) adapters = createCloudBaseAdapters(envId);

  const resolvedBaseDir = path.resolve(baseDir);
  await ensurePrivateDirectory(resolvedBaseDir);
  const backupDir = path.join(resolvedBaseDir, timestamp);
  try {
    await fs.mkdir(backupDir, { mode: 0o700 });
    await fs.chmod(backupDir, 0o700);
  } catch (error) {
    if (error.code === "EEXIST") throw new Error(`Backup directory already exists: ${timestamp}`);
    throw error;
  }

  const startedAt = new Date().toISOString();
  const manifest = {
    formatVersion: FORMAT_VERSION,
    generatedAt: startedAt,
    completedAt: null,
    sourceEnvironment: envId,
    backupWindow: { startedAt, completedAt: null, atomicSnapshot: false },
    collections: [],
    collectionInventory: { countBefore: null, countAfter: null, stable: false },
    objects: [],
    objectInventory: { countBefore: null, countAfter: null, stable: false },
    configurationArtifacts: [],
    errors: [],
    configurationErrors: [],
    warnings: [
      "Source environment remains writable during export; this backup is a best-effort read window, not an atomic snapshot. Run a final export immediately before cutover.",
    ],
    verification: {
      complete: false,
      coreComplete: false,
      dataComplete: false,
      objectsComplete: false,
      configurationsComplete: false,
      hashesValid: false,
      atomicSnapshot: false,
    },
  };
  await writeManifest(backupDir, manifest);

  let collectionsBefore = null;
  let collectionsAfter = null;
  let objectsBefore = null;
  let objectsAfter = null;
  try {
    collectionsBefore = normalizedInventory(await adapters.listCollections(), "collection");
    manifest.collectionInventory.countBefore = collectionsBefore.length;
  } catch (error) {
    addError(manifest, "collection-inventory-before", "collections", error);
  }

  if (collectionsBefore) {
    for (const name of collectionsBefore) {
      let relativeFile;
      try {
        relativeFile = mapNamePath("database/collections", name, ".ndjson");
        manifest.collections.push(await exportCollection(backupDir, name, pageSize, adapters));
      } catch (error) {
        manifest.collections.push({
          name,
          count: null,
          file: relativeFile ?? null,
          format: "ndjson",
          status: "failed",
        });
        addError(manifest, "collection-export", name, error);
      }
      await writeManifest(backupDir, manifest);
    }
    try {
      collectionsAfter = normalizedInventory(await adapters.listCollections(), "collection");
      manifest.collectionInventory.countAfter = collectionsAfter.length;
      manifest.collectionInventory.stable = sameInventory(collectionsBefore, collectionsAfter);
      if (!manifest.collectionInventory.stable)
        addError(manifest, "collection-inventory-changed", "collections", {
          code: "INVENTORY_CHANGED",
        });
    } catch (error) {
      addError(manifest, "collection-inventory-after", "collections", error);
    }
  }

  try {
    objectsBefore = normalizedInventory(await adapters.listObjects(), "storage");
    manifest.storageInventoryCountBefore = objectsBefore.length;
    manifest.objectInventory.countBefore = objectsBefore.length;
    await writeManifest(backupDir, manifest);
  } catch (error) {
    addError(manifest, "storage-inventory-before", "storage", error);
  }

  if (objectsBefore) {
    const downloadedObjects = new Array(objectsBefore.length).fill(null);
    let checkpointQueue = Promise.resolve();
    let checkpointError = null;
    const checkpoint = () => {
      checkpointQueue = checkpointQueue.then(async () => {
        try {
          await writeManifest(backupDir, manifest);
        } catch (error) {
          checkpointError ??= error;
        }
      });
      return checkpointQueue;
    };
    await runWithConcurrency(objectsBefore, concurrency, async (object, index) => {
      try {
        const relativeFile = mapStoragePath(object.key);
        const destination = path.join(backupDir, ...relativeFile.split("/"));
        await adapters.downloadObject(object.key, destination);
        const stats = await fs.stat(destination);
        const digest = await hashFile(destination);
        if (stats.size !== object.size || digest.size !== object.size) {
          throw Object.assign(new Error("Downloaded object size differs from inventory"), {
            code: "OBJECT_SIZE_MISMATCH",
          });
        }
        downloadedObjects[index] = {
          cloudPath: object.key,
          file: relativeFile,
          size: digest.size,
          sha256: digest.sha256,
          eTag: object.eTag,
          lastModified: object.lastModified,
          status: "downloaded",
        };
      } catch (error) {
        addError(manifest, "storage-download", `object-${index + 1}`, error);
      } finally {
        manifest.objects = downloadedObjects.filter(Boolean);
        await checkpoint();
      }
    });
    await checkpointQueue;
    if (checkpointError) addError(manifest, "storage-checkpoint", "storage", checkpointError);
    try {
      objectsAfter = normalizedInventory(await adapters.listObjects(), "storage");
      manifest.storageInventoryCountAfter = objectsAfter.length;
      manifest.objectInventory.countBefore = objectsBefore.length;
      manifest.objectInventory.countAfter = objectsAfter.length;
      manifest.objectInventory.stable = sameInventory(objectsBefore, objectsAfter);
      if (!manifest.objectInventory.stable)
        addError(manifest, "storage-inventory-changed", "storage", { code: "INVENTORY_CHANGED" });
    } catch (error) {
      addError(manifest, "storage-inventory-after", "storage", error);
    }
  }

  try {
    const result = await adapters.exportConfigurations(
      path.join(backupDir, "configuration"),
      collectionsBefore ?? [],
    );
    manifest.configurationArtifacts = result?.artifacts ?? [];
    for (const error of result?.errors ?? []) {
      manifest.configurationErrors.push({
        stage: error.stage ?? "configuration-export",
        resource: error.resource ?? "configuration",
        code: error.code ?? "operation-failed",
      });
    }
  } catch (error) {
    addConfigurationError(manifest, "configuration-export", "configuration", error);
  }

  manifest.collectionInventory.stable = manifest.collectionInventory.stable === true;
  manifest.objectInventory.stable = manifest.objectInventory.stable === true;
  manifest.completedAt = new Date().toISOString();
  manifest.backupWindow.completedAt = manifest.completedAt;
  const allCollectionsComplete =
    Boolean(collectionsBefore && collectionsAfter) &&
    manifest.collectionInventory.stable &&
    collectionsBefore.length === manifest.collections.length &&
    manifest.collections.every((item) => item.status === "complete");
  const allObjectsComplete =
    Boolean(objectsBefore && objectsAfter) &&
    manifest.objectInventory.stable &&
    objectsBefore.length === manifest.objects.length &&
    manifest.objects.every((item) => item.status === "downloaded");
  const allConfigurationsComplete = manifest.configurationErrors.length === 0;

  try {
    await protectBackupTree(backupDir);
    const hashes = await buildSha256Manifest(backupDir);
    await writeJson(path.join(backupDir, "sha256.json"), hashes);
    manifest.verification.dataComplete = allCollectionsComplete;
    manifest.verification.objectsComplete = allObjectsComplete;
    manifest.verification.configurationsComplete = allConfigurationsComplete;
    manifest.verification.hashesValid = true;
    manifest.verification.coreComplete =
      allCollectionsComplete && allObjectsComplete && manifest.errors.length === 0;
    manifest.verification.complete =
      manifest.verification.coreComplete && allConfigurationsComplete;
    await writeManifest(backupDir, manifest);
    await writeJson(path.join(backupDir, "report.json"), {
      generatedAt: manifest.generatedAt,
      completedAt: manifest.completedAt,
      sourceEnvironment: envId,
      verification: manifest.verification,
      counts: {
        collections: manifest.collections.length,
        documents: manifest.collections.reduce((sum, item) => sum + (item.count ?? 0), 0),
        storageObjectsBefore: objectsBefore?.length ?? null,
        storageObjectsDownloaded: manifest.objects.length,
        configurationArtifacts: manifest.configurationArtifacts.length,
        errors: manifest.errors.length,
        configurationErrors: manifest.configurationErrors.length,
        hashedFiles: hashes.totalFiles,
        hashedBytes: hashes.totalBytes,
      },
      errors: manifest.errors,
      configurationErrors: manifest.configurationErrors,
      warnings: manifest.warnings,
    });
    await protectBackupTree(backupDir);
  } catch (error) {
    addError(manifest, "backup-finalization", "backup", error);
    manifest.verification.complete = false;
    manifest.verification.hashesValid = false;
    await writeManifest(backupDir, manifest);
    await writeJson(path.join(backupDir, "report.json"), {
      generatedAt: manifest.generatedAt,
      completedAt: manifest.completedAt,
      sourceEnvironment: envId,
      verification: manifest.verification,
      counts: {
        collections: manifest.collections.length,
        documents: manifest.collections.reduce((sum, item) => sum + (item.count ?? 0), 0),
        storageObjectsBefore: objectsBefore?.length ?? null,
        storageObjectsDownloaded: manifest.objects.length,
        configurationArtifacts: manifest.configurationArtifacts.length,
        errors: manifest.errors.length,
        configurationErrors: manifest.configurationErrors.length,
      },
      errors: manifest.errors,
      configurationErrors: manifest.configurationErrors,
      warnings: manifest.warnings,
    });
  }

  if (!manifest.verification.coreComplete) throw new BackupIncompleteError(backupDir, manifest);
  return { backupDir, manifest };
}

function parseArguments(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--help" || option === "-h") return { help: true };
    if (option === "--env-id") args.envId = argv[++index];
    else if (option === "--base-dir") args.baseDir = path.resolve(argv[++index]);
    else if (option === "--timestamp") args.timestamp = argv[++index];
    else if (option === "--page-size") args.pageSize = Number(argv[++index]);
    else if (option === "--concurrency") args.concurrency = Number(argv[++index]);
    else throw new Error(`Unknown option: ${option}`);
  }
  return args;
}

async function runCliMain() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(
        "Usage: node scripts/export-cloudbase.mjs --env-id <environment> [--base-dir tmp/cloudbase-export] [--timestamp <id>] [--page-size 100] [--concurrency 4]\n",
      );
      return;
    }
    if (!options.envId) throw new Error("--env-id is required");
    const result = await createBackup(options);
    const verification = await verifyBackup(result.backupDir);
    if (!verification.valid) throw new BackupIncompleteError(result.backupDir, result.manifest);
    process.stdout.write(
      `${JSON.stringify({ backupDir: result.backupDir, verification: result.manifest.verification, archiveComplete: verification.archiveComplete, configurationErrors: verification.configurationErrors, counts: { collections: verification.collectionTotal, documents: verification.collectionCount, objects: verification.objectCount, configurationArtifacts: verification.configurationArtifactCount, filesChecked: verification.filesChecked, bytesChecked: verification.bytesChecked } })}\n`,
    );
  } catch (error) {
    if (error instanceof BackupIncompleteError) {
      process.stderr.write(
        `${JSON.stringify({ backupDir: error.backupDir, status: "incomplete", errors: error.manifest.errors.length, verification: error.manifest.verification })}\n`,
      );
    } else {
      process.stderr.write(`${JSON.stringify({ status: "failed", code: safeErrorCode(error) })}\n`);
    }
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  await runCliMain();
}
