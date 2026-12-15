import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";

const browser = await chromium.launch({ channel: process.env.CHANNEL || "chrome", headless: !process.env.HEADED });
const base = process.env.BASE || "http://localhost:5178/";
const out = new URL("./output/", import.meta.url);
await mkdir(out, { recursive: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const external = [];
  page.on("request", (request) => {
    if (request.url().startsWith("http") && new URL(request.url()).origin !== new URL(base).origin) external.push(request.url());
  });
  await page.goto(base);
  await page.exposeFunction("reportFolio", (message) => console.log(`✔ ${message}`));
  const artifacts = await page.evaluate(async () => {
    const { runFeatureCases } = await import("/tests/feature-cases.mjs");
    const artifacts = [];
    await runFeatureCases(window.reportFolio, ({ name, bytes }) => artifacts.push({ name, bytes: [...bytes] }));
    return artifacts;
  });
  for (const [i, { name, bytes }] of artifacts.entries()) await writeFile(new URL(`tools-${i}-${name}`, out), Uint8Array.from(bytes));
  if (external.length) throw new Error(`Se detectaron peticiones a otros orígenes: ${external.join(", ")}`);
  console.log("✔ Sin peticiones a otros orígenes");
} finally { await browser.close(); }
