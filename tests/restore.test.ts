import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

function restore(loads: boolean) {
  const root = mkdtempSync(path.join(tmpdir(), "soundscape-restore-"));
  try {
    for (const folder of ["bin", "scripts", "postgres"]) mkdirSync(path.join(root, folder));
    copyFileSync("scripts/restore.sh", path.join(root, "scripts/restore.sh"));
    writeFileSync(path.join(root, "postgres/soundscape.dump"), "dump");
    const docker = path.join(root, "bin/docker");
    const calls = path.join(root, "calls");
    writeFileSync(
      docker,
      `#!/bin/sh\necho "$*" >> "${calls}"\ncase "$*" in *pg_restore*) exit ${loads ? 0 : 1};; esac\n`,
    );
    chmodSync(docker, 0o755);
    spawnSync("tar", ["-czf", "backup.tar.gz", "postgres"], { cwd: root });
    const run = spawnSync("bash", ["scripts/restore.sh", "backup.tar.gz"], {
      cwd: root,
      input: "restore\n",
      env: { ...process.env, PATH: `${path.join(root, "bin")}:${process.env.PATH}` },
    });
    return { status: run.status, calls: readFileSync(calls, "utf8") };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("scripts/restore.sh", () => {
  it("leaves the current database alone when the backup can't be loaded", () => {
    const { status, calls } = restore(false);
    assert.equal(status, 1);
    assert.doesNotMatch(calls, /RENAME|DROP DATABASE IF EXISTS soundscape /);
  });

  it("switches to the restored database after it was loaded", () => {
    const { status, calls } = restore(true);
    assert.equal(status, 0);
    assert.match(
      calls,
      /pg_restore[\s\S]*soundscape RENAME TO soundscape_old[\s\S]*soundscape_new RENAME TO soundscape/,
    );
  });
});
