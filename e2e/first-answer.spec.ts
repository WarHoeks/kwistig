import fs from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * "First answer counts": a multiple choice question behind a blurred image. The
 * first team to tap an answer closes it for everyone; a wrong answer costs a point.
 */

const PIN = "e2e-pin-4321";
const root = path.resolve(import.meta.dirname, "..");
const shots = path.join(root, "test-results/demo");
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

async function newPage(browser: Browser, opts: object) {
  return (await browser.newContext(opts)).newPage();
}

async function signIn(page: Page, url: string) {
  await page.goto(url);
  await page.getByLabel("Pincode").fill(PIN);
  await page.getByRole("button", { name: "Inloggen" }).click();
  await expect(page.getByLabel("Pincode")).toHaveCount(0);
}

async function join(browser: Browser, code: string, team: string) {
  const p = await newPage(browser, PHONE);
  await p.goto(`/join/${code}`);
  const tab = p.getByRole("tab", { name: "Nieuw team" });
  if (await tab.isVisible().catch(() => false)) await tab.click();
  await p.getByLabel("Teamnaam").fill(team);
  await p.getByRole("button", { name: "Team aanmaken" }).click();
  await expect(p.getByTestId("play-team-name")).toHaveText(team);
  return p;
}

/** The blur radius (px) of the TV's question image. */
async function blurPx(tv: Page): Promise<number> {
  const style = (await tv.locator("img[src^='/media/']").first().getAttribute("style")) ?? "";
  return Number(/blur\(([\d.]+)px\)/.exec(style)?.[1] ?? 0);
}

test("first answer counts: one tap closes a blurred-image question", async ({ browser }) => {
  fs.mkdirSync(shots, { recursive: true });

  const host = await newPage(browser, PHONE);
  await signIn(host, "/host");
  const upload = await host.request.post("/api/media/upload", {
    data: fs.readFileSync(path.join(root, "samples/media/persoon1.png")),
    headers: { "content-type": "image/png" },
  });
  expect(upload.status()).toBe(201);
  const { src } = (await upload.json()) as { src: string };
  const quiz = {
    version: 1,
    title: "Wie is het?",
    language: "nl",
    rounds: [
      {
        title: "Wazig",
        items: [
          {
            kind: "question",
            answerType: "multiple_choice",
            prompt: "Wie zie je hier?",
            options: ["Ada Lovelace", "Marie Curie", "Alan Turing", "Grace Hopper"],
            correct: 2,
            points: 2,
            timeLimitSec: 30,
            firstAnswer: true,
            wrongPenalty: 1,
            media: { type: "image", src, reveal: "blur" },
          },
        ],
      },
    ],
  };
  expect((await host.request.post("/api/quizzes/import", { data: quiz })).status()).toBe(201);
  await host.reload();
  host.on("dialog", (d) => void d.accept());
  const quizzesTab = host.getByRole("button", { name: "Quizzen" });
  await expect(quizzesTab.or(host.getByRole("button", { name: "Start" })).first()).toBeVisible();
  if (await quizzesTab.isVisible()) await quizzesTab.click();
  await host.getByRole("listitem").filter({ hasText: "Wie is het?" }).first().getByRole("button", { name: "Start" }).click();
  const confirmOk = host.getByTestId("confirm-ok");
  await host.waitForTimeout(300);
  if (await confirmOk.isVisible()) await confirmOk.click();

  const tv = await newPage(browser, { viewport: { width: 1920, height: 1080 } });
  await signIn(tv, "/tv");
  const code = (await tv.getByTestId("join-url").textContent())!.split("/").pop()!;
  const a = await join(browser, code, "Pixels");
  const b = await join(browser, code, "Sprinters");

  await host.getByRole("button", { name: "Direct beginnen" }).click();
  await host.getByRole("button", { name: /Open de vraag/ }).click();

  // While open: fully blurred at first, the hint on TV and phones, then slowly sharper.
  await expect(tv.getByTestId("tv-first-answer-hint")).toContainText("Eerste antwoord telt");
  await expect(a.getByTestId("first-answer-hint")).toContainText("1 punt");
  await tv.waitForTimeout(3000);
  const before = await blurPx(tv);
  expect(before).toBeGreaterThan(20);
  expect(before).toBeLessThan(40);
  await tv.screenshot({ path: path.join(shots, "50-tv-first-answer-open.png") });

  // Pixels gambles on Marie Curie (wrong): the question closes for everyone.
  await a.getByTestId("vote-option-1").click();
  await expect(tv.getByTestId("tv-answered-first")).toContainText("Pixels");
  await expect(tv.locator("[data-picked=true]")).toContainText("Marie Curie");
  await expect(b.getByTestId("first-answer-other")).toHaveText("Pixels antwoordde als eerste.");
  await expect(b.getByTestId("vote-option-2")).toBeDisabled();
  await expect(a.getByTestId("play-locked")).toContainText("Jullie antwoordden als eerste!");
  await tv.waitForTimeout(500);
  await tv.screenshot({ path: path.join(shots, "51-tv-first-answer-locked.png") });
  await b.screenshot({ path: path.join(shots, "52-phone-other-team-first.png") });

  await host.getByRole("button", { name: /Toon antwoord/ }).click();
  await expect(a.getByTestId("play-result")).toHaveAttribute("data-verdict", "wrong");
  await expect(a.getByText("−1 punten")).toBeVisible();
  await expect(a.getByTestId("play-score")).toHaveText("-1");
  await expect(b.getByTestId("play-score")).toHaveText("0");
  await expect(tv.getByTestId("tv-team-1")).toContainText("−1");
  await expect(tv.getByTestId("tv-team-1")).toHaveAttribute("data-state", "wrong");
  await expect(tv.getByTestId("tv-team-2")).toHaveAttribute("data-state", "out");
  await tv.waitForTimeout(700);
  await tv.screenshot({ path: path.join(shots, "53-tv-first-answer-reveal.png") });
});
