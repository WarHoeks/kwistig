import { useTranslation } from "react-i18next";
import type { AnswerValue, MediaPlayback, PublicItem, PublicMedia, PublicTeam, TvView } from "@kwistig/shared";
import { CountdownBar, CountdownNumber } from "../../components/Countdown";
import { FitBox } from "../../components/FitBox";
import { Markdown } from "../../components/Markdown";
import { TvMediaPanel, useRevealProgress } from "../../components/media/TvMedia";
import { TeamPhoto } from "../../components/TeamPhoto";
import { YouTubePlayer } from "../../components/media/YouTubePlayer";
import { TeamAvatar } from "../../components/TeamAvatar";
import { formatScore, OPTION_COLORS, OPTION_LETTERS, useQuizText } from "../../lib/text";

type Question = Extract<PublicItem, { kind: "question" }>;

/** Sends TV playback reports (ended/error) to the server. */
export type SendTv = (intent: { type: "mediaEnded"; seq: number } | { type: "mediaError"; seq: number; code: string }) => void;

/** Renders a media item, mounting the YouTube player for video media. */
function MediaSlot({
  media,
  playback,
  progress,
  sendTv,
  className,
  headline,
}: {
  media: PublicMedia;
  playback: MediaPlayback | null;
  progress: number;
  sendTv: SendTv;
  className: string;
  headline?: string;
}) {
  const { t } = useTranslation();
  const shown = media.type === "news" && headline ? { ...media, headline } : media;
  if (media.type === "spotify") {
    // Never any track info on the TV: just the equaliser, and a clear message on errors.
    return (
      <div className={`relative ${className}`} data-testid="tv-spotify" data-status={playback?.status ?? "idle"}>
        <TvMediaPanel media={media} progress={progress} className="h-full w-full" />
        {playback?.status === "error" && (
          <div className="absolute inset-0 flex items-center justify-center rounded-[32px] bg-black/85 px-16 text-center text-[44px] text-red-200">
            {t(`spotify.errors.${playback.error}`, { defaultValue: t("tv.mediaError") })}
          </div>
        )}
      </div>
    );
  }
  return (
    <TvMediaPanel
      media={shown}
      progress={progress}
      className={className}
      playerSlot={
        media.type === "youtube" ? (
          <YouTubePlayer
            media={media}
            playback={playback}
            onEnded={(seq) => sendTv({ type: "mediaEnded", seq })}
            onError={(seq, code) => sendTv({ type: "mediaError", seq, code })}
          />
        ) : undefined
      }
    />
  );
}

export function SlideView({ view, sendTv }: { view: TvView; sendTv: SendTv }) {
  const text = useQuizText(view.quizLang);
  const item = view.item as Extract<PublicItem, { kind: "slide" }>;
  const bg = item.background;
  const style = bg ? ("color" in bg ? { background: bg.color } : { backgroundImage: `linear-gradient(rgba(13,11,31,.55),rgba(13,11,31,.75)), url("${bg.image}")`, backgroundSize: "cover", backgroundPosition: "center" }) : undefined;
  return (
    <div className="flex h-full items-center gap-16 px-32" style={style}>
      <div className="flex min-w-0 flex-1 flex-col items-center text-center">
        <p className="text-[36px] font-semibold uppercase tracking-[0.2em] text-gold-300/80">{text(item.roundTitle)}</p>
        <h1 className="mt-6 font-display text-[128px] leading-[1.05]">{text(item.title)}</h1>
        {item.body && <Markdown text={text(item.body)} className="mt-10 max-w-[1500px] text-[52px] leading-snug text-ink-200 [&_strong]:text-white" />}
        {item.countdownSec && <p className="mt-12 text-[48px] text-gold-300">⏱ {Math.round(item.countdownSec / 60)} min</p>}
      </div>
      {item.media && (
        <MediaSlot media={item.media} playback={view.media} progress={1} sendTv={sendTv} className="h-[720px] w-[900px] shrink-0" />
      )}
    </div>
  );
}

export function QuestionView({ view, clockOffset, sendTv }: { view: TvView; clockOffset: number; sendTv: SendTv }) {
  const { t, i18n } = useTranslation();
  const text = useQuizText(view.quizLang);
  const q = view.item as Question;
  const reveal = view.reveal;
  const answering = view.step === "answering";
  const progress = useRevealProgress(view.step, view.timer, clockOffset, view.buzz);

  // The continuation clip ("what happens next") replaces the question media once it's loaded.
  const cont = view.continuation;
  const useReveal = !!cont && view.media?.slot === "reveal";
  const media = useReveal ? cont : q.media;
  const playback = view.media && view.media.slot === (useReveal ? "reveal" : "question") ? view.media : null;
  // "before": the clip or image fills the screen until it ends or the host opens the question.
  const before = q.media?.play === "before" && view.step === "shown" && view.media?.status !== "ended";
  // Continuation before the answer: after the lock, the clip fills the screen. If the host
  // reveals while it still plays, it stays full screen until it ends (no restart).
  const continuationFirst =
    useReveal &&
    cont?.play === "before" &&
    (view.step === "locked" || (view.step === "revealed" && (view.media?.status === "playing" || view.media?.status === "paused")));

  if ((before && q.media) || (continuationFirst && cont)) {
    return (
      <div className="flex h-full flex-col px-20 pb-10 pt-14">
        <Header view={view} q={q} clockOffset={clockOffset} />
        <MediaSlot media={continuationFirst ? cont! : q.media!} playback={playback} progress={1} sendTv={sendTv} className="mt-10 min-h-0 flex-1" />
      </div>
    );
  }

  // First-answer question: the team that answered first, and the option it picked.
  const firstTeam = view.first ? view.teams.find((tm) => tm.id === view.first!.teamId) : undefined;
  const firstValue = view.first?.value;
  const picked =
    firstTeam && firstValue !== null && firstValue !== undefined
      ? { index: typeof firstValue === "boolean" ? (firstValue ? 0 : 1) : Number(firstValue), color: firstTeam.color }
      : null;

  const answers = (
    <>
      {q.answerType === "multiple_choice" && q.options && (
        <Options options={q.options.map(text)} correct={reveal ? (reveal.correct as number) : null} picked={picked} compact={!!media} />
      )}
      {q.answerType === "true_false" && (
        <Options options={[t("tv.true"), t("tv.false")]} correct={reveal ? (reveal.correct ? 0 : 1) : null} picked={picked} compact={!!media} />
      )}
      {(q.answerType === "open" || q.answerType === "number") && reveal && (
        <div className="inline-block animate-[pop_400ms_ease-out] rounded-[40px] bg-emerald-500 px-16 py-10 text-ink-950">
          <p className="text-[36px] font-semibold uppercase tracking-[0.15em]">{t("tv.answer")}</p>
          <p className={`font-display leading-none ${media ? "text-[84px]" : "text-[110px]"}`}>
            {formatAnswer(reveal.correct, i18n.language)}
            {q.unit ? ` ${text(q.unit)}` : ""}
          </p>
        </div>
      )}
      {(q.answerType === "open" || q.answerType === "number") && !reveal && (
        <p className="text-[52px] text-ink-200">
          {view.step === "answering" ? t("tv.answerOnPhone") : view.step === "locked" ? t("tv.locked") : ""}
        </p>
      )}
      {q.answerType === "buzzer" && !reveal && <BuzzerPanel view={view} />}
      {q.answerType === "buzzer" && reveal?.answerText && (
        <div className="inline-block animate-[pop_400ms_ease-out] rounded-[40px] bg-emerald-500 px-16 py-10 text-ink-950">
          <p className="text-[36px] font-semibold uppercase tracking-[0.15em]">{t("tv.answer")}</p>
          <p className="font-display text-[110px] leading-none">{text(reveal.answerText)}</p>
        </div>
      )}
      {reveal?.explanation && <p className="mt-10 max-w-[1600px] text-[44px] leading-snug text-ink-200">{text(reveal.explanation)}</p>}
    </>
  );

  // Refit the answers when what they show changes (not on every timer tick).
  const fitKey = [q.cursor, view.step, !!media, reveal ? 1 : 0, view.buzz?.current ?? "", view.quizLang].join("|");

  return (
    <div className="flex h-full flex-col px-20 pb-10 pt-14">
      <Header view={view} q={q} clockOffset={clockOffset} />

      <h1
        className={`mt-8 font-display leading-[1.1] ${media ? (text(q.prompt).length > 70 ? "text-[60px]" : "text-[76px]") : text(q.prompt).length > 90 ? "text-[76px]" : "text-[96px]"}`}
      >
        {text(q.prompt)}
      </h1>

      {media ? (
        <div className="mt-8 flex min-h-0 flex-1 gap-12">
          <MediaSlot
            media={media}
            playback={playback}
            progress={progress}
            sendTv={sendTv}
            className="h-full w-[1000px] shrink-0"
            {...(reveal?.headline ? { headline: reveal.headline } : {})}
          />
          <FitBox fitKey={fitKey} className="-mx-7 -mt-5 min-w-0 flex-1">
            {answers}
          </FitBox>
        </div>
      ) : (
        <FitBox fitKey={fitKey} className="-mx-7 mt-7 flex-1">
          {answers}
        </FitBox>
      )}

      <div className="mt-6 flex items-center gap-6">
        <TeamRow view={view} />
        {firstTeam && <AnsweredFirst team={firstTeam} />}
      </div>
      {answering && <CountdownBar timer={view.timer} clockOffset={clockOffset} className="mt-6 h-5" />}
    </div>
  );
}

function Header({ view, q, clockOffset }: { view: TvView; q: Question; clockOffset: number }) {
  const { t } = useTranslation();
  const text = useQuizText(view.quizLang);
  return (
    <div className="flex items-center gap-8 text-[36px] font-semibold text-ink-200">
      <span className="uppercase tracking-[0.15em] text-gold-300/90">{text(q.roundTitle)}</span>
      {q.firstAnswer && view.step === "answering" && (
        <span className="rounded-full bg-gold-400 px-6 py-1 text-ink-950" data-testid="tv-first-answer-hint">
          ⚡ {t("tv.firstAnswerCounts")}
          {q.wrongPenalty ? ` · ${t("tv.wrongCosts", { points: q.wrongPenalty })}` : ""}
        </span>
      )}
      <span className="ml-auto">{t("tv.question", { n: q.questionNumber, total: q.questionCount })}</span>
      <span className="rounded-full bg-white/10 px-6 py-1">{t("tv.points", { count: q.points })}</span>
      {view.step === "answering" && view.timer && (
        <CountdownNumber timer={view.timer} clockOffset={clockOffset} className="w-[110px] text-right text-[64px] font-bold text-white" />
      )}
    </div>
  );
}

function formatAnswer(v: AnswerValue, lang: string): string {
  if (typeof v === "number") return new Intl.NumberFormat(lang === "en" ? "en-GB" : "nl-NL").format(v);
  return String(v);
}

/** First-answer question, once closed: the team that answered first, next to the team row. */
function AnsweredFirst({ team }: { team: PublicTeam }) {
  const { t } = useTranslation();
  return (
    <div
      className="ml-auto flex shrink-0 animate-[pop_350ms_ease-out] items-center gap-4 rounded-full py-2 pl-2 pr-8"
      style={{ background: team.color }}
      data-testid="tv-answered-first"
    >
      <TeamAvatar team={team} size={64} rounded="rounded-full" />
      <span className="text-[28px] font-semibold uppercase tracking-[0.12em] text-ink-950/80">{t("tv.answeredFirst")}</span>
      <span className="max-w-[420px] truncate font-display text-[44px] leading-none text-ink-950">{team.name}</span>
    </div>
  );
}

/** Answer options; `compact` stacks them in one column next to media. `picked` rings the first team's choice in its colour. */
function Options({
  options,
  correct,
  picked = null,
  compact = false,
}: {
  options: string[];
  correct: number | null;
  picked?: { index: number; color: string } | null;
  compact?: boolean;
}) {
  const cols = compact ? 1 : options.length <= 4 ? 2 : 3;
  return (
    <ul className={`grid ${compact ? "gap-5" : "gap-8"}`} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {options.map((label, i) => {
        const isCorrect = correct === i;
        const dim = correct !== null && !isCorrect;
        return (
          <li
            key={i}
            className={`flex items-center rounded-[32px] transition-all duration-500 ${compact ? "gap-6 px-8 py-5" : "gap-8 px-10 py-8"} ${
              isCorrect ? "scale-[1.03] ring-8 ring-white" : ""
            } ${dim ? "opacity-25" : ""}`}
            style={{ background: OPTION_COLORS[i], ...(picked?.index === i ? { outline: `8px solid ${picked.color}`, outlineOffset: "4px" } : {}) }}
            data-picked={picked?.index === i ? "true" : undefined}
          >
            <span
              className={`flex shrink-0 items-center justify-center rounded-2xl bg-ink-950/25 font-display text-white ${
                compact ? "h-[76px] w-[76px] text-[48px]" : "h-[96px] w-[96px] text-[64px]"
              }`}
            >
              {OPTION_LETTERS[i]}
            </span>
            <span className={`min-w-0 hyphens-auto [hyphenate-limit-chars:18] font-bold leading-tight text-ink-950 [overflow-wrap:anywhere] ${compact ? "text-[44px]" : "text-[56px]"}`}>{label}</span>
            {isCorrect && <span className="ml-auto shrink-0 text-[72px]">✓</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** Buzzer: open for everyone, or one team's turn (large, with its photo). */
function BuzzerPanel({ view }: { view: TvView }) {
  const { t } = useTranslation();
  const b = view.buzz;
  const team = b?.current ? view.teams.find((tm) => tm.id === b.current) : undefined;
  if (team) {
    return (
      <div className="flex animate-[pop_350ms_ease-out] items-center gap-10 rounded-[40px] px-12 py-8" style={{ background: team.color }} data-testid="tv-buzzed">
        <TeamAvatar team={team} size={200} rounded="rounded-[32px]" />
        <div>
          <p className="text-[40px] font-semibold uppercase tracking-[0.15em] text-ink-950/80">{t("tv.buzzedFirst")}</p>
          <p className="font-display text-[100px] leading-none text-ink-950">{team.name}</p>
        </div>
      </div>
    );
  }
  return (
    <p className="text-[64px] font-bold text-gold-300">
      {view.step === "answering" ? `🔔 ${t("tv.buzzNow")}` : view.step === "locked" ? t("tv.locked") : ""}
    </p>
  );
}

/** Team chips: light up when a team has answered; show right/wrong and points at reveal. */
function TeamRow({ view }: { view: TvView }) {
  const { i18n } = useTranslation();
  const answered = new Set(view.answered);
  // In a first-answer question the other teams never got to answer: neither right nor wrong.
  const firstAnswer = view.item?.kind === "question" && !!view.item.firstAnswer;
  const results = new Map(view.reveal?.results.filter((r) => !firstAnswer || r.value !== null).map((r) => [r.teamId, r]));
  const lockedOut = new Set(view.buzz?.lockedOut ?? []);
  // Standings effects only after a reveal, never while a question is running.
  const standings = view.step === "revealed" ? new Map(view.standings?.teams.map((s) => [s.teamId, s])) : null;
  return (
    <ul className="flex flex-wrap gap-4">
      {view.teams.map((team) => {
        const r = results.get(team.id);
        const has = answered.has(team.id);
        const state = r
          ? r.verdict === "correct"
            ? "right"
            : r.verdict === "half"
              ? "half"
              : "wrong"
          : lockedOut.has(team.id)
            ? "wrong"
            : has
              ? "in"
              : "out";
        return (
          <li
            key={team.id}
            className={`flex items-center gap-4 rounded-full py-2 pl-2 pr-7 text-[34px] font-semibold transition-all duration-300 ${
              state === "out" ? "bg-white/5 text-ink-400 opacity-60" : ""
            } ${state === "in" ? "bg-white/15" : ""} ${state === "right" ? "bg-emerald-500 text-ink-950" : ""} ${
              state === "half" ? "bg-amber-400 text-ink-950" : ""
            } ${state === "wrong" ? "bg-red-500/80" : ""}`}
            data-testid={`tv-team-${team.id}`}
            data-state={state}
          >
            {standings ? (
              <TeamPhoto team={team} standing={standings.get(team.id)} seq={view.standings?.seq ?? 0} size={64} rounded="rounded-full" />
            ) : (
              <TeamAvatar team={team} size={64} rounded="rounded-full" />
            )}
            <span className="max-w-[320px] truncate">{team.name}</span>
            {r && r.points > 0 && <span>+{formatScore(r.points, i18n.language)}</span>}
            {r && r.points < 0 && <span>−{formatScore(-r.points, i18n.language)}</span>}
            {state === "in" && <span aria-hidden>✓</span>}
          </li>
        );
      })}
    </ul>
  );
}
