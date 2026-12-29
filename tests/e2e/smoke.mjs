import { chromium } from "playwright";

const baseUrl = (process.env.SOUNDSCAPE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");

async function main() {
  const res = await fetch(`${baseUrl}/health`);
  if (!res.ok) {
    throw new Error(`Health check failed: ${res.status} ${res.statusText}`);
  }

  const browser = await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err));

    await page.goto(`${baseUrl}/login`);
    await page.waitForSelector("form, h1", { state: "visible", timeout: 15000 });

    if (pageErrors.length > 0) {
      const details = pageErrors.map((err) => err?.stack || String(err)).join("\n");
      throw new Error(`Expected zero page errors, got ${pageErrors.length}:\n${details}`);
    }
  } finally {
    await browser.close();
  }

  console.log(`Soundscape E2E smoke passed against ${baseUrl}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err?.stack || String(err));
    process.exit(1);
  });
