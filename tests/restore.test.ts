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

describe("scripts/backup-env.sh", () => {
  function resolveEnv(dotenv: string, extraEnv: Record<string, string> = {}) {
    const root = mkdtempSync(path.join(tmpdir(), "soundscape-backup-env-"));
    try {
      writeFileSync(path.join(root, ".env"), dotenv);
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: root };
      delete env.BACKUP_DIR;
      delete env.BACKUP_KEEP;
      delete env.KEEP;
      Object.assign(env, extraEnv);
      return spawnSync(
        "bash",
        [
          "-c",
          'set -euo pipefail; source scripts/backup-env.sh; resolve_backup_config "$1"; printf "%s|%s" "$BACKUP_DIR" "$KEEP"',
          "_",
          root,
        ],
        { env, encoding: "utf8" },
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it("strips inline comments from unquoted and quoted .env values", () => {
    const run = resolveEnv("BACKUP_KEEP=30 # a month\nBACKUP_DIR=~/soundscape-backups # on the NAS\n");
    assert.equal(run.status, 0, run.stderr);
    const [dir, keep] = run.stdout.split("|");
    assert.equal(keep, "30");
    assert.ok(dir.endsWith("/soundscape-backups"), dir);

    const quoted = resolveEnv('BACKUP_DIR="/tmp/my # backups" # comment\nBACKUP_KEEP="08" # keep\n');
    assert.equal(quoted.status, 0, quoted.stderr);
    assert.equal(quoted.stdout, "/tmp/my # backups|8");
  });

  it("refuses zero or non-numeric BACKUP_KEEP values", () => {
    for (const bad of ["BACKUP_KEEP=0\n", "BACKUP_KEEP=-5\n", "BACKUP_KEEP=abc\n"]) {
      const run = resolveEnv(bad);
      assert.notEqual(run.status, 0, bad);
    }
  });
});
