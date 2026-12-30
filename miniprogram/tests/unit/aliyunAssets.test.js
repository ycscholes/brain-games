const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

const root = resolve(__dirname, "../../..");
const read = (file) => readFileSync(resolve(root, file), "utf8");
const manifest = JSON.parse(read("miniprogram/config/remote-assets.json"));
function run(...args) {
  return execFileSync(process.execPath, [resolve(root, "scripts/aliyun-assets.mjs"), ...args], {
    env: { ...process.env, ALIYUN_REGION: "", ALIYUN_ECS_INSTANCE_ID: "" },
    encoding: "utf8",
    stdio: "pipe",
  });
}

test("active release entry points only target Alibaba Cloud", () => {
  const { scripts } = JSON.parse(read("miniprogram/package.json"));
  for (const [group, type] of [
    ["assets", "images"],
    ["audio", "audio"],
  ]) {
    for (const action of ["check", "verify", "upload"]) {
      expect(scripts[group + ":" + action]).toBe(
        "node ../scripts/aliyun-assets.mjs " + type + " " + action,
      );
    }
  }
  for (const file of [
    "AGENTS.md",
    "CLAUDE.MD",
    "README.md",
    "miniprogram/project.config.json",
    "miniprogram/package.json",
    "scripts/aliyun-assets.mjs",
    "miniprogram/.env.example",
  ]) {
    expect(read(file)).not.toMatch(/cloudbase|cloudfunction|\btcb\b|TARO_CLOUD_/i);
  }
});

test("ECS dry run matches the runtime versions and excludes private and design files", () => {
  const images = run("images", "upload", "--dry-run");
  expect(images).toContain("/assets/" + manifest.petAssetVersion + "/pets/cat-idle.png");
  expect(images).toContain(
    "/assets/games/traffic-escape/" + manifest.trafficVehicleAssetVersion + "/overhead.png",
  );
  expect(images).toContain(
    "/assets/games/bird-count/" + manifest.farmRunnerAssetVersion + "/runners.png",
  );
  expect(images).toContain("/assets/games/pet-courtyard/" + manifest.petCourtyardAssetVersion + "/garden.jpg");
  expect(images).not.toMatch(/\.env|reference-sheet|previews|app-icons|users\//);
  const audio = run("audio", "upload", "--dry-run");
  for (const name of ["home", "focus", "gauntlet", "tap", "correct", "wrong", "complete"]) {
    expect(audio).toContain(`/assets/audio/${manifest.audioAssetVersion}/${name}.m4a`);
  }
  expect(audio).not.toContain("focus-ambient");
  expect(audio).not.toContain("source-wav");
});

test("rejects arbitrary files and missing ECS targets before starting Workbench", () => {
  expect(() => run("images", "upload", "../.env")).toThrow(/Unknown or non-public/);
  expect(() => run("images", "upload", "pets/cat-reference-sheet.png")).toThrow(
    /Unknown or non-public/,
  );
  expect(() => run("images", "upload", "pets/cat-idle.png")).toThrow(/ALIYUN_REGION/);
});

test("TapTap packages exactly the verified public image and audio paths", () => {
  for (const kind of ["images", "audio"]) {
    const manifest = JSON.parse(run(kind, "manifest"));
    const published = run(kind, "upload", "--dry-run").split("\n").filter(line => line.startsWith("ECS "));
    expect(manifest.map(item => "ECS /assets/" + item.path)).toEqual(published);
    expect(manifest.length).toBeGreaterThan(0);
  }
});
