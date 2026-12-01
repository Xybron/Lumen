import fs from "node:fs/promises";
import { validateRelease, available } from "./releases.mjs";
try {
  const config = validateRelease(
    JSON.parse(
      await fs.readFile(
        new URL("../content/releases.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  if (!config.siteUrl)
    throw Error("Set siteUrl to the HTTPS address you will publish.");
  if (!config.downloads.some(available))
    throw Error(
      "Add at least one real installer URL, version, SHA-256, file size and publication date before announcing downloads.",
    );
  for (const download of config.downloads)
    console.log(
      `${download.name}: ${available(download) ? "configured" : "unpublished"}`,
    );
  console.log(
    "Release metadata is valid. Verify each hosted file before updating the app’s release record.",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
