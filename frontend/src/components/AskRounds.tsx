import { useState } from "react";
import { Check } from "lucide-react";
import { AskForm } from "./AskForm";
import type { AskAnswer, AskQuestion, AskRoundAnswer } from "../lib/dialogs";

interface AskRoundsProps {
  questions: AskQuestion[];
  onDone: (answer: AskAnswer) => void;
  /** Ends the whole set without answering ("Skip all"). */
  onCancel?: () => void;
  compact?: boolean;
  /** Label of the last round's submit button. */
  submitLabel?: string;
}

/** Joins round answers into the AskAnswer shape (answer is a readable "Q: A" list). */
export function combineRounds(rounds: AskRoundAnswer[]): AskAnswer {
  const cancelled = rounds.every((round) => round.cancelled);
  return {
    answer: rounds.map((round) => `${round.question}: ${round.cancelled ? "(skipped)" : round.answer}`).join("\n"),
    choices: rounds.flatMap((round) => (round.cancelled ? [] : round.choices)),
    cancelled,
    answers: rounds,
  };
}

/**
 * Several questions answered one after another: a step indicator, Back, Skip (this
 * question) and Skip all. Each answer is kept when going back and forth.
 */
export function AskRounds({ questions, onDone, onCancel, compact, submitLabel = "Send answers" }: AskRoundsProps) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<(AskAnswer | undefined)[]>(() => questions.map(() => undefined));
  const current = questions[index];
  const last = index === questions.length - 1;

  const settle = (answer: AskAnswer) => {
    const next = answers.map((item, at) => (at === index ? answer : item));
    setAnswers(next);
    if (!last) {
      setIndex(index + 1);
      return;
    }
    onDone(
      combineRounds(
        questions.map((question, at) => {
          const reply = next[at];
          return { question: question.question, answer: reply?.answer ?? "", choices: reply?.choices ?? [], cancelled: !reply || reply.cancelled };
        }),
      ),
    );
  };

  return (
    <div className={`ask-rounds${compact ? " is-compact" : ""}`}>
      <div className="ask-rounds-head">
        <ol className="ask-rounds-steps" aria-label={`Question ${index + 1} of ${questions.length}`}>
          {questions.map((question, at) => {
            const reply = answers[at];
            const state = at === index ? "is-current" : reply ? (reply.cancelled ? "is-skipped" : "is-done") : "";
            return (
              <li key={at} className={state}>
                <button type="button" onClick={() => (at < index || reply ? setIndex(at) : undefined)} disabled={at > index && !reply} title={question.question} aria-current={at === index ? "step" : undefined}>
                  {reply && !reply.cancelled && at !== index ? <Check size={10} strokeWidth={3} aria-hidden /> : at + 1}
                </button>
              </li>
            );
          })}
        </ol>
        <span className="ask-rounds-count">
          {index + 1} / {questions.length}
        </span>
        {onCancel ? (
          <button type="button" className="ask-rounds-skip-all" onClick={onCancel}>
            Skip all
          </button>
        ) : null}
      </div>
      <p className="ask-question">{current.question}</p>
      <AskForm
        key={index}
        compact={compact}
        hideQuestion
        question={current.question}
        options={current.options}
        multiple={current.multiple}
        allowText={current.allowText !== false || !current.options.length}
        placeholder={current.placeholder}
        initial={answers[index]}
        onAnswer={settle}
        onCancel={() => settle({ answer: "", choices: [], cancelled: true })}
        onBack={index > 0 ? () => setIndex(index - 1) : undefined}
        submitLabel={last ? submitLabel : "Next"}
      />
    </div>
  );
}
