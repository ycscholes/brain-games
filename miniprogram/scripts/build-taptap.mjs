import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "dist-taptap");
const game = join(output, "game");
rmSync(game, { recursive: true, force: true });
rmSync(join(output, "brain-h5.zip"), { force: true });
execFileSync("npm", ["run", "build:h5"], {
  cwd: root, stdio: "inherit", env: { ...process.env, BRAIN_CHANNEL: "taptap" },
});

// Reuse the public asset allowlist and validation without contacting ECS.
for (const kind of ["images", "audio"]) {
  const plan = execFileSync(process.execPath, ["../scripts/aliyun-assets.mjs", kind, "manifest"], {
    cwd: root, encoding: "utf8",
  });
  for (const { local, path } of JSON.parse(plan)) {
    const file = join(game, "assets", path);
    mkdirSync(dirname(file), { recursive: true });
    copyFileSync(local, file);
  }
}
const html = readFileSync(join(game, "index.html"), "utf8");
if (/(href|src)="\//.test(html)) throw new Error("TapTap requires relative entry URLs");
execFileSync("zip", ["-qr", "brain-h5.zip", "game", "-x", "*.map", "*.DS_Store"], { cwd: output });
execFileSync("unzip", ["-tq", "brain-h5.zip"], { cwd: output, stdio: "inherit" });
console.log(join(output, "brain-h5.zip"));
