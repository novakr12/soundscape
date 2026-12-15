import { findDuplicateSongs, mergeDuplicateSongs } from "../lib/dedupe-tracks";
import { sql } from "../lib/postgres";

const apply = process.argv.includes("--apply");
const EXAMPLES = 20;

async function main() {
  try {
    const duplicates = await findDuplicateSongs();
    if (duplicates.length === 0) {
      console.log("No duplicate songs.");
      return;
    }
    console.log(`${duplicates.length} duplicate ${duplicates.length === 1 ? "song" : "songs"}:`);
    for (const item of duplicates.slice(0, EXAMPLES)) {
      console.log(
        `  ${item.fromArtist} – ${item.fromTitle} (${item.fromPlays}) → ${item.intoArtist} – ${item.intoTitle} (${item.intoPlays})`,
      );
    }
    if (duplicates.length > EXAMPLES) {
      console.log(`  …and ${duplicates.length - EXAMPLES} more`);
    }
    if (apply) {
      const merged = await mergeDuplicateSongs(duplicates);
      console.log(`Merged ${merged} duplicate ${merged === 1 ? "song" : "songs"}.`);
    } else {
      console.log(`Run again with -- --apply to merge ${duplicates.length} duplicate songs.`);
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
