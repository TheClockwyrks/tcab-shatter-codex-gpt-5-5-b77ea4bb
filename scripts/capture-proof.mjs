import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const baseURL = process.env.SHATTER_URL || "http://127.0.0.1:4173";
const proofDir = path.resolve("proof");
const videoTmp = path.join(proofDir, "video-tmp");

async function setupGameplay(page) {
  await page.evaluate(() => {
    const s = window.__shatter;
    s.reset({ seed: 4242 });
    s.startGame();
    s.clearRocks();
    s.setInvuln(0);
    s.setShip({ x: 210, y: 540, vx: 80, vy: -20, angle: -0.2 });
    s.addRock("large", { x: 860, y: 185, vx: -88, vy: 52 });
    s.addRock("large", { x: 1025, y: 560, vx: -80, vy: -36 });
    s.addRock("medium", { x: 520, y: 170, vx: 100, vy: 18 });
    s.addRock("small", { x: 320, y: 305, vx: 125, vy: 36 });
    s.addBullet({ x: 260, y: 430, vx: 535, vy: -84 });
    s.step(58);
  });
}

async function main() {
  await fs.mkdir(proofDir, { recursive: true });
  await fs.rm(videoTmp, { recursive: true, force: true });
  await fs.mkdir(videoTmp, { recursive: true });

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await page.goto(baseURL, { waitUntil: "networkidle" });
  await page.screenshot({ path: path.join(proofDir, "title.png") });

  await setupGameplay(page);
  await page.screenshot({ path: path.join(proofDir, "gameplay.png") });

  await page.evaluate(() => {
    const s = window.__shatter;
    s.reset({ seed: 999 });
    s.startGame();
    s.clearRocks();
    s.setLives(1);
    s.setInvuln(0);
    s.setShip({ x: 640, y: 560, vx: 0, vy: 0, angle: -Math.PI / 2 });
    s.addRock("small", { x: 640, y: 560, vx: 0, vy: 0 });
    s.step(1);
  });
  await page.screenshot({ path: path.join(proofDir, "game-over.png") });
  await page.close();

  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    recordVideo: { dir: videoTmp, size: { width: 1280, height: 720 } },
  });
  const videoPage = await context.newPage();
  await videoPage.goto(baseURL, { waitUntil: "networkidle" });
  await videoPage.evaluate(() => {
    const s = window.__shatter;
    s.reset({ seed: 777 });
    s.startGame();
    s.clearRocks();
    s.setInvuln(4);
    s.setShip({ x: 180, y: 565, vx: 55, vy: -15, angle: -0.22 });
    s.addRock("large", { x: 915, y: 165, vx: -120, vy: 54 });
    s.addRock("large", { x: 1050, y: 565, vx: -104, vy: -50 });
    s.addRock("medium", { x: 510, y: 140, vx: 104, vy: 40 });
    s.addRock("small", { x: 356, y: 396, vx: 170, vy: -4 });
    s.addBullet({ x: 245, y: 470, vx: 560, vy: -95, life: 5 });
    s.addBullet({ x: 250, y: 485, vx: 545, vy: -45, life: 5 });
    s.setAutoStep(true);
  });
  await videoPage.waitForTimeout(3600);
  const video = videoPage.video();
  await videoPage.close();
  await context.close();
  if (!video) throw new Error("Playwright did not create a video");
  await fs.copyFile(await video.path(), path.join(proofDir, "gravity.webm"));
  await fs.rm(videoTmp, { recursive: true, force: true });
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
