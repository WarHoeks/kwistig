import { describe, expect, it } from "vitest";
import { buildRunOrder, Quiz, type GameState } from "@kwistig/shared";
import { initialState, reduce, type MachineIntent } from "../src/game/machine.js";
import { teamView, tvView } from "../src/game/project.js";
import { computeScores } from "../src/game/scoring.js";

/** A game over `items` (all in one round unless split), with teams A, B, C. */
function game(rounds: unknown[][]) {
  const quiz = Quiz.parse({
    version: 1,
    title: "T",
    language: "nl",
    rounds: rounds.map((items, i) => ({ title: `R${i + 1}`, items })),
  });
  const run = buildRunOrder(quiz);
  let now = 1000;
  let s: GameState = initialState({ sessionId: 1, quizId: 1, joinCode: "ABCD", quizTitle: "T", quizLang: "nl" });
  const go = (i: MachineIntent) => (s = reduce(s, i, { now, run, random: () => 0 }));
  for (const [id, name] of [[1, "A"], [2, "B"], [3, "C"]] as const) {
    go({ type: "addTeam", team: { id, name, emoji: "x", color: "#fff", photo: null } });
    go({ type: "addPlayer", player: { id: 100 + id, teamId: id, nickname: name, tokenHash: `h${id}` } });
  }
  go({ type: "beginQuiz" });
  return { run, go, tick: (ms: number) => (now += ms), get s() { return s; } };
}

const buzzer = { kind: "question", answerType: "buzzer", prompt: "Langste rivier van Europa?", answer: { nl: "De Wolga", en: "The Volga" }, points: 3, timeLimitSec: 30 };
const tf = (correct: boolean) => ({ kind: "question", answerType: "true_false", prompt: "?", correct });

describe("buzzer", () => {
  it("first press gets the turn; wrong locks the team out and reopens; right reveals", () => {
    const g = game([[buzzer]]);
    g.go({ type: "open" });
    expect(g.s.items[0]!.buzz).toEqual({ current: null, at: null, lockedOut: [], paused: null });

    g.go({ type: "buzz", teamId: 2, playerId: 102 });
    g.tick(5);
    expect(() => g.go({ type: "buzz", teamId: 1, playerId: 101 })).toThrow("buzzer_taken");
    expect(g.s.items[0]!.buzz).toMatchObject({ current: 2 });
    expect(g.s.items[0]!.timer).toBeNull(); // the clock stops while B answers

    g.go({ type: "buzzVerdict", verdict: "wrong" });
    expect(g.s.items[0]!.buzz).toMatchObject({ current: null, lockedOut: [2] });
    expect(() => g.go({ type: "buzz", teamId: 2, playerId: 102 })).toThrow("locked_out");

    g.go({ type: "buzz", teamId: 3, playerId: 103 });
    g.go({ type: "buzzVerdict", verdict: "correct" });
    expect(g.s.items[0]!.step).toBe("revealed");
    expect(computeScores(g.s).get(3)).toBe(3);
    expect(computeScores(g.s).get(2)).toBe(0);
    expect(tvView(g.s, g.run, 0).reveal).toMatchObject({ answerText: { nl: "De Wolga" } });
  });

  it("the TV and phones see who has the turn, never the answer before reveal", () => {
    const g = game([[buzzer]]);
    g.go({ type: "open" });
    g.go({ type: "buzz", teamId: 1, playerId: 101 });
    const tv = tvView(g.s, g.run, 0);
    expect(tv.buzz).toMatchObject({ current: 1 });
    expect(JSON.stringify(tv)).not.toContain("Wolga");
    expect(JSON.stringify(teamView(g.s, g.run, 0, 102))).not.toContain("Wolga");
  });

  it("when every team is out, the buzzer closes", () => {
    const g = game([[buzzer]]);
    g.go({ type: "open" });
    for (const id of [1, 2, 3]) {
      g.go({ type: "buzz", teamId: id, playerId: 100 + id });
      g.go({ type: "buzzVerdict", verdict: "wrong" });
    }
    expect(g.s.items[0]!.step).toBe("locked");
  });

  it("a buzz pauses the clock; a wrong answer resumes it with the time that was left", () => {
    const g = game([[buzzer]]);
    g.go({ type: "open" });
    g.tick(12_000);
    g.go({ type: "buzz", teamId: 1, playerId: 101 });
    expect(g.s.items[0]!.buzz?.paused).toEqual({ remainingMs: 18_000, durationMs: 30_000 });
    g.tick(5_000); // answering out loud doesn't use up the clock
    g.go({ type: "buzzVerdict", verdict: "wrong" });
    const timer = g.s.items[0]!.timer!;
    expect(timer.durationMs).toBe(30_000);
    expect(timer.endsAt).toBe(18_000 + 18_000); // now (1000 + 12s + 5s) plus the 18s that were left
    expect(g.s.items[0]!.buzz?.paused).toBeNull();
  });

  it("wrongPenalty subtracts points from a wrong team", () => {
    const g = game([[{ ...buzzer, wrongPenalty: 1 }]]);
    g.go({ type: "open" });
    g.go({ type: "buzz", teamId: 1, playerId: 101 });
    g.go({ type: "buzzVerdict", verdict: "wrong" });
    g.go({ type: "buzz", teamId: 2, playerId: 102 });
    g.go({ type: "buzzVerdict", verdict: "correct" });
    const scores = computeScores(g.s);
    expect(scores.get(1)).toBe(-1);
    expect(scores.get(2)).toBe(3);
    expect(scores.get(3)).toBe(0);
  });

  it("secondChance: false ends the question at the first wrong answer", () => {
    const g = game([[{ ...buzzer, wrongPenalty: 1, secondChance: false }]]);
    g.go({ type: "open" });
    g.go({ type: "buzz", teamId: 2, playerId: 102 });
    g.go({ type: "buzzVerdict", verdict: "wrong" });
    expect(g.s.items[0]!.step).toBe("revealed");
    expect(() => g.go({ type: "buzz", teamId: 1, playerId: 101 })).toThrow("locked");
    expect(computeScores(g.s).get(2)).toBe(-1);
    expect(tvView(g.s, g.run, 0).reveal).toMatchObject({ answerText: { nl: "De Wolga" } });
  });

  it("secondChance: false still gives the points for a right answer", () => {
    const g = game([[{ ...buzzer, secondChance: false }]]);
    g.go({ type: "open" });
    g.go({ type: "buzz", teamId: 3, playerId: 103 });
    g.go({ type: "buzzVerdict", verdict: "correct" });
    expect(g.s.items[0]!.step).toBe("revealed");
    expect(computeScores(g.s).get(3)).toBe(3);
  });
});

describe("first answer counts", () => {
  const mc = {
    kind: "question",
    answerType: "multiple_choice",
    prompt: "Wie is dit?",
    options: ["A", "B", "C", "D"],
    correct: 2,
    points: 2,
    timeLimitSec: 30,
    firstAnswer: true,
    wrongPenalty: 1,
    media: { type: "image", src: "media/foto.jpg", reveal: "blur" },
  };

  it("the first tap closes the question for everyone; a wrong answer costs the penalty", () => {
    const g = game([[mc]]);
    g.go({ type: "open" });
    expect(tvView(g.s, g.run, 0).item).toMatchObject({ firstAnswer: true, wrongPenalty: 1 });
    g.tick(8_000);
    g.go({ type: "vote", teamId: 2, playerId: 102, value: 1 });
    expect(g.s.items[0]!.step).toBe("locked");
    expect(() => g.go({ type: "vote", teamId: 1, playerId: 101, value: 2 })).toThrow("locked");
    // The TV shows who answered first and what they picked, but not the right answer yet.
    const tv = tvView(g.s, g.run, 0);
    expect(tv.first).toEqual({ teamId: 2, value: 1 });
    expect(tv.reveal).toBeNull();
    g.go({ type: "reveal" });
    const scores = computeScores(g.s);
    expect(scores.get(2)).toBe(-1);
    expect(scores.get(1)).toBe(0);
    expect(scores.get(3)).toBe(0);
  });

  it("a right first answer scores the points", () => {
    const g = game([[mc]]);
    g.go({ type: "open" });
    g.go({ type: "vote", teamId: 3, playerId: 103, value: 2 });
    g.go({ type: "reveal" });
    expect(computeScores(g.s).get(3)).toBe(2);
  });

  it("nobody answering before the timer: nobody scores", () => {
    const g = game([[mc]]);
    g.go({ type: "open" });
    g.tick(31_000);
    g.go({ type: "timerExpired" });
    expect(g.s.items[0]!.step).toBe("locked");
    expect(tvView(g.s, g.run, 0).first).toBeNull();
    g.go({ type: "reveal" });
    expect([...computeScores(g.s).values()]).toEqual([0, 0, 0]);
  });

  it("re-opening starts the race over", () => {
    const g = game([[mc]]);
    g.go({ type: "open" });
    g.go({ type: "vote", teamId: 1, playerId: 101, value: 0 });
    g.go({ type: "open" });
    expect(g.s.items[0]!.step).toBe("answering");
    expect(g.s.items[0]!.first).toBeNull();
    g.go({ type: "vote", teamId: 3, playerId: 103, value: 2 });
    expect(tvView(g.s, g.run, 0).first).toEqual({ teamId: 3, value: 2 });
  });

  it("the host marking a first answer wrong applies the penalty", () => {
    const g = game([[{ ...mc, correct: 1 }]]);
    g.go({ type: "open" });
    g.go({ type: "vote", teamId: 1, playerId: 101, value: 1 });
    g.go({ type: "mark", teamId: 1, verdict: "wrong" });
    g.go({ type: "reveal" });
    expect(computeScores(g.s).get(1)).toBe(-1);
  });

  it("without firstAnswer, a wrong penalty still applies to normal team votes", () => {
    const g = game([[{ kind: "question", answerType: "true_false", prompt: "?", correct: true, wrongPenalty: 0.5 }]]);
    g.go({ type: "open" });
    g.go({ type: "vote", teamId: 1, playerId: 101, value: true });
    g.go({ type: "vote", teamId: 2, playerId: 102, value: false });
    expect(g.s.items[0]!.step).toBe("answering");
    g.go({ type: "lock" });
    g.go({ type: "reveal" });
    const scores = computeScores(g.s);
    expect(scores.get(1)).toBe(1);
    expect(scores.get(2)).toBe(-0.5);
    expect(scores.get(3)).toBe(0);
  });
});

describe("standings", () => {
  /** Opens question `i`, lets `right` teams vote correctly and the rest wrongly, reveals. */
  function play(g: ReturnType<typeof game>, cursor: number, correct: boolean, right: number[]) {
    g.go({ type: "jump", cursor });
    g.go({ type: "open" });
    for (const id of [1, 2, 3]) g.go({ type: "vote", teamId: id, playerId: 100 + id, value: right.includes(id) ? correct : !correct });
    g.go({ type: "reveal" });
    return new Map(g.s.standings!.teams.map((t) => [t.teamId, t]));
  }

  it("leader, last place with deepening cracks, dethroned, comeback, round winner", () => {
    const g = game([[tf(true), tf(true), tf(true)], [tf(false)]]);
    // Q1: A right → A leads; B and C tie for last.
    let st = play(g, 0, true, [1]);
    expect(st.get(1)).toMatchObject({ leader: true, event: "gainedLead", last: false });
    expect(st.get(2)).toMatchObject({ last: true, crack: 1, event: "enteredLast" });
    const seq = g.s.standings!.seq;

    // Q2: A and B right → C stays last, crack deepens; no new events for A.
    st = play(g, 1, true, [1, 2]);
    expect(g.s.standings!.seq).toBe(seq + 1);
    expect(st.get(1)).toMatchObject({ leader: true, event: null });
    expect(st.get(2)).toMatchObject({ last: false, event: "comeback" });
    expect(st.get(3)).toMatchObject({ last: true, crack: 2, event: null });

    // Q3 (last of round 1): only B right → A and B tie for the lead; C at 0, crack 3.
    st = play(g, 2, true, [2]);
    expect(st.get(1)).toMatchObject({ leader: true, event: null });
    expect(st.get(2)).toMatchObject({ leader: true, event: "gainedLead" });
    expect(st.get(3)).toMatchObject({ crack: 3 });
    expect(g.s.standings!.roundIndex).toBe(0);
    // Round 1: A 2 points, B 2 points → both round winners.
    expect([...st.values()].filter((t) => t.roundWinner).map((t) => t.teamId)).toEqual([1, 2]);

    // Round 2: only C right → A 2, B 2, C 1. C wins the round but is still last (crack stays at 3).
    st = play(g, 3, false, [3]);
    expect(st.get(3)).toMatchObject({ last: true, crack: 3, event: null, roundWinner: true });
    expect(st.get(1)).toMatchObject({ leader: true, roundWinner: false });
    expect(g.s.standings!.roundIndex).toBe(1);
  });

  it("a leader that loses first place is dethroned", () => {
    const g = game([[tf(true), tf(true), tf(true)]]);
    play(g, 0, true, [1]); // A 1
    play(g, 1, true, [2]); // A 1, B 1: both lead
    const st = play(g, 2, true, [2]); // B 2, A 1
    expect(st.get(1)).toMatchObject({ leader: false, event: "dethroned" });
    expect(st.get(2)).toMatchObject({ leader: true, event: null }); // was already (co-)leader
  });

  it("no last place with fewer than three teams' worth of difference", () => {
    const g = game([[tf(true)]]);
    const st = play(g, 0, true, [1, 2, 3]); // everyone right: all tied
    expect([...st.values()].every((t) => t.leader && !t.last)).toBe(true);
  });
});
