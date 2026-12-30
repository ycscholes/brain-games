import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const manifest = JSON.parse(
  readFileSync(resolve(root, "miniprogram/config/remote-assets.json"), "utf8"),
);
function version(key) {
  const value = manifest[key];
  if (typeof value !== "string" || !/^v[0-9]+$/.test(value))
    throw Error("Invalid " + key);
  return value;
}

const audio = version("audioAssetVersion");
const pets = version("petAssetVersion");
const vehicles = version("trafficVehicleAssetVersion");
const farm = version("farmRunnerAssetVersion");
const [kind, action, ...args] = process.argv.slice(2);
const dry = args.includes("--dry-run");
const names = args.filter((arg) => arg !== "--dry-run");
if (
  !["images", "audio"].includes(kind) ||
  !["check", "upload", "verify", "manifest"].includes(action) ||
  names.length > 1 ||
  (["check", "manifest"].includes(action) && args.length) ||
  (dry && action !== "upload")
) {
  throw Error(
    "Expected images|audio check, manifest, verify [file] or upload [--dry-run] [file]",
  );
}

const directory = resolve(root, "asset-backups/aliyun-" + kind);
const files = new Map();
if (kind === "audio") {
  for (const cue of ["home", "focus", "gauntlet", "tap", "correct", "wrong", "complete"]) {
    files.set(cue + ".m4a", "audio/" + audio + "/" + cue + ".m4a");
  }
} else {
  const skins = ["cat", "dog", "rabbit", "bear", "panda", "gecko", "turtle"];
  const foods = [
    "apple",
    "bamboo-rice",
    "beef-bone",
    "berry",
    "biscuit",
    "carrot",
    "cricket-cup",
    "fish",
    "greens",
    "honey-jar",
    "meat",
    "pumpkin",
    "salmon",
    "shrimp-greens",
    "strawberry-basket",
  ];
  for (const name of [
    ...foods.map((f) => "food-" + f),
    ...skins.flatMap((s) =>
      ["idle", "feed", "cuddle", "hungry"].map((m) => s + "-" + m),
    ),
  ]) {
    files.set("pets/" + name + ".png", pets + "/pets/" + name + ".png");
  }
  for (const name of ["vehicle-atlas.png", "overhead.png"]) {
    files.set(
      "games/traffic-escape/" + name,
      "games/traffic-escape/" + vehicles + "/" + name,
    );
  }
  const runners = "games/bird-count/" + farm + "/runners.png";
  files.set(runners, runners);
  const garden = "games/pet-courtyard/" + version("petCourtyardAssetVersion") + "/garden.jpg";
  files.set(garden, garden);
  // Design previews and app icons are checked locally only.
  for (const file of [
    "pets/cat-reference-sheet.png",
    "previews/pet-sheet-preview.png",
    "app-icons/app-icon-daily-brain-training.png",
    "app-icons/app-icon-daily-brain-training-line.png",
  ])
    files.set(file, null);
}

const selected = names[0];
if (selected !== undefined && !files.get(selected))
  throw Error("Unknown or non-public asset: " + selected);
const plan = [];
for (const [file, path] of files) {
  if (selected && selected !== file) continue;
  const local =
    kind === "audio"
      ? resolve(directory, audio, file)
      : resolve(directory, file);
  const stat = lstatSync(local);
  if (!stat.isFile() || !stat.size || realpathSync(local) !== local)
    throw Error("Invalid asset: " + local);
  if (path)
    plan.push({
      local,
      path,
      hash: createHash("sha256").update(readFileSync(local)).digest("hex"),
    });
}
if (action === "manifest") {
  process.stdout.write(JSON.stringify(plan));
} else if (action === "check" || dry) {
  if (dry) for (const item of plan) console.log("ECS /assets/" + item.path);
  console.log(
    kind + ": " + (dry ? plan.length + " planned" : files.size + " checked"),
  );
}
if (action === "manifest" || action === "check" || dry) process.exit(0);

const region = process.env.ALIYUN_REGION;
const instance = process.env.ALIYUN_ECS_INSTANCE_ID;
if (
  !/^i-[a-z0-9]+$/.test(instance || "") ||
  !/^[a-z]+-[a-z0-9-]+$/.test(region || "")
) {
  throw Error("Set ALIYUN_REGION and ALIYUN_ECS_INSTANCE_ID for Workbench");
}
function workbench(...params) {
  return execFileSync("workbench", [...params, "-i", instance, "-r", region], {
    encoding: "utf8",
  });
}
function remote(command) {
  const result = workbench(
    "exec",
    "-c",
    "set -eu; " + command + "; echo ASSET_OK",
  );
  if (!result.trim().endsWith("ASSET_OK"))
    throw Error("ECS operation failed: " + result);
  return result;
}
const base = "/var/www/bg-static/assets";
const pending = [];
for (const { path, hash, local } of plan) {
  const target = base + "/" + path;
  const check = "echo '" + hash + "  " + target + "' | sha256sum -c -";
  const state = remote(
    "if test -e " + target + "; then " + check + "; else echo MISSING; fi",
  );
  if (state.includes("MISSING")) pending.push({ target, local, check, hash });
}
if (action === "verify" && pending.length)
  throw Error("Missing: " + pending.map((p) => p.target).join(", "));
for (const { target, local, check, hash } of pending) {
  // Paths come exclusively from the manifest versions and the fixed public list.
  // Workbench uploads into an existing directory and keeps the local basename.
  const directory = "/tmp/brain-asset-" + randomUUID();
  const temp = directory + "/" + basename(local);
  const staged = target + "." + randomUUID();
  remote(`mkdir -m700 ${directory}`);
  try {
    workbench("upload", local, directory + "/");
    remote(
      `echo '${hash}  ${temp}' | sha256sum -c -; mkdir -p ${dirname(target)}; install -m644 ${temp} ${staged}; ln ${staged} ${target}; ${check}`,
    );
  } finally {
    remote(`rm -f ${temp} ${staged}; rmdir ${directory}`);
  }
}
console.log(
  "ECS verified " + plan.length + " files, uploaded " + pending.length,
);
