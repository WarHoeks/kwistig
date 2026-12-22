import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * Answers always fit on the TV: every option stays inside the answer area and its
 * text inside the option, also at the reveal, when the right one grows and gets a ring.
 */

const PIN = "e2e-pin-4321";
const root = path.resolve(import.meta.dirname, "..");
const shots = path.join(root, "test-results/demo");
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

const LONG = [
  "Een apart viaduct over de A12, speciaal aangelegd voor fietsers en voetgangers",
  "Arbeidsongeschiktheidsverzekeringsmaatschappij",
  "Een ondergrondse parkeergarage met ruim tweeduizend plaatsen",
  "Het grootste overdekte tuincentrum van heel Nederland en België",
  "Een eigen treinstation dat alleen in het weekend open is",
  "Geen van deze antwoorden, het is allemaal verzonnen",
];
const explanation = "Dit is een lange uitleg die bij het antwoord verschijnt en dus ook nog ruimte nodig heeft op het scherm.";

async function signIn(page: Page, url: string) {
  await page.goto(url);
  await page.getByLabel("Pincode").fill(PIN);
  await page.getByRole("button", { name: "Inloggen" }).click();
  await expect(page.getByLabel("Pincode")).toHaveCount(0);
}

/** Everything that sticks out, including the ring (8px) and the first-answer outline (12px). */
function overflows(tv: Page): Promise<string[]> {
  return tv.getByTestId("fit-box").evaluate((box) => {
    const out: string[] = [];
    const b = box.getBoundingClientRect();
    if (b.bottom > window.innerHeight || b.right > window.innerWidth) out.push("answer area leaves the screen");
    const zoom = Number((box.firstElementChild as HTMLElement).style.zoom || 1);
    box.querySelectorAll("li").forEach((li, i) => {
      const r = li.getBoundingClientRect();
      const css = getComputedStyle(li);
      const extra = Math.max(css.outlineStyle === "solid" ? 12 : 0, li.className.includes("ring-8") ? 8 : 0) * zoom * 1.03;
      if (r.left - extra < b.left || r.right + extra > b.right || r.top - extra < b.top || r.bottom + extra > b.bottom) out.push(`option ${i} is cut off`);
      const range = document.createRange();
      range.selectNodeContents(li);
      const c = range.getBoundingClientRect();
      if (c.left < r.left || c.right > r.right || c.top < r.top || c.bottom > r.bottom) out.push(`text of option ${i} leaves its box`);
    });
    return out;
  });
}

test("answers fit on the TV, before and after the reveal", async ({ browser }) => {
  fs.mkdirSync(shots, { recursive: true });
  const host = await (await browser.newContext(PHONE)).newPage();
  await signIn(host, "/host");
  const upload = await host.request.post("/api/media/upload", {
    data: fs.readFileSync(path.join(root, "samples/media/persoon1.png")),
    headers: { "content-type": "image/png" },
  });
  const { src } = (await upload.json()) as { src: string };
  const media = { type: "image", src };
  const mc = { kind: "question", answerType: "multiple_choice", prompt: "Wat vind je bij deze Intratuin?", timeLimitSec: 60, explanation };
  const items = [
    { ...mc, options: LONG.slice(0, 4), correct: 0, media, firstAnswer: true },
    { ...mc, options: LONG, correct: 1, media },
    { ...mc, options: LONG, correct: 5 },
    { ...mc, options: ["Ja", "Nee", "Soms", "Nooit"], correct: 0, firstAnswer: true },
    { kind: "question", answerType: "true_false", prompt: "Klopt dit?", correct: true, firstAnswer: true },
  ];
  const quiz = { version: 1, title: "Past het?", language: "nl", rounds: [{ title: "Lang", items }] };
  expect((await host.request.post("/api/quizzes/import", { data: quiz })).status()).toBe(201);
  await host.reload();
  const quizzesTab = host.getByRole("button", { name: "Quizzen" });
  await expect(quizzesTab.or(host.getByRole("button", { name: "Start" })).first()).toBeVisible();
  if (await quizzesTab.isVisible()) await quizzesTab.click();
  await host.getByRole("listitem").filter({ hasText: "Past het?" }).first().getByRole("button", { name: "Start" }).click();
  const confirmOk = host.getByTestId("confirm-ok");
  await host.waitForTimeout(300);
  if (await confirmOk.isVisible()) await confirmOk.click();

  const tv = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await signIn(tv, "/tv");
  const code = (await tv.getByTestId("join-url").textContent())!.split("/").pop()!;
  const phone = await (await browser.newContext(PHONE)).newPage();
  await phone.goto(`/join/${code}`);
  await phone.getByLabel("Teamnaam").fill("Pixels");
  await phone.getByRole("button", { name: "Team aanmaken" }).click();
  await expect(phone.getByTestId("play-team-name")).toHaveText("Pixels");
  await host.getByRole("button", { name: "Direct beginnen" }).click();

  for (const [i, item] of items.entries()) {
    const right = item.answerType === "true_false" ? 0 : (item.correct as number);
    await host.getByRole("button", { name: /Open de vraag/ }).click();
    await expect(tv.getByTestId("fit-box").locator("li")).toHaveCount("options" in item ? item.options.length : 2);
    await expect.poll(() => overflows(tv), { message: `question ${i + 1}, open` }).toEqual([]);
    await phone.getByTestId(`vote-option-${right}`).click();
    if (!item.firstAnswer) await host.getByRole("button", { name: /Antwoorden sluiten/ }).click();
    await host.getByRole("button", { name: /Toon antwoord/ }).click();
    await expect(tv.getByTestId("fit-box").getByText("✓")).toBeVisible();
    await tv.waitForTimeout(700); // the right option scales up
    await tv.screenshot({ path: path.join(shots, `6${i}-tv-fit-reveal.png`) });
    expect(await overflows(tv), `question ${i + 1}, revealed`).toEqual([]);
    if (i < items.length - 1) await host.getByRole("button", { name: "Volgende →" }).first().click();
  }
});
