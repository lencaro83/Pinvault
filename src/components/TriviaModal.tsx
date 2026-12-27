import React, { useState } from 'react';
import { Award, CheckCircle2, HelpCircle, RotateCcw, X, XCircle } from 'lucide-react';

interface TriviaQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

const PIN_TRIVIA_QUESTIONS: TriviaQuestion[] = [
  {
    question: 'In what year did Official Disney Pin Trading officially launch at Walt Disney World?',
    options: ['1995', '1999', '2003', '2006'],
    correctIndex: 1,
    explanation: 'Official Disney Pin Trading launched in October 1999 as part of the Millennium Celebration at Walt Disney World.',
  },
  {
    question: 'Which backstamp feature was added to authentic Disney Parks pins starting in 2023 to deter counterfeits?',
    options: [
      'A glowing enamel rim',
      'A cubic zirconia Mickey-head diamond crystal embedded on the back',
      'A magnetic clutch post',
      'A serial number engraved on the front',
    ],
    correctIndex: 1,
    explanation: 'Disney introduced the embedded Mickey-head cubic zirconia crystal ("pin diamond") on the back of official pins to help collectors spot authentic releases.',
  },
  {
    question: 'What does "Hidden Disney" (formerly Hidden Mickey) mean for a Disney Parks pin?',
    options: [
      'It is sold only online at Disney Store',
      'It features a tiny Mickey icon hidden in the artwork and originally released via Cast Member trading & mystery pouches',
      'It is always a Limited Edition of 100',
      'It has no Disney copyright stamp on the back',
    ],
    correctIndex: 1,
    explanation: 'Hidden Disney pins include a small silver or colored Mickey silhouette in the design and are released through Cast Member pin boards and Hidden Disney mystery pouches.',
  },
  {
    question: 'What is the maximum number of pins you can typically trade with a single Cast Member per day?',
    options: ['1 pin', '2 pins', '5 pins', 'Unlimited pins'],
    correctIndex: 1,
    explanation: 'Official Disney Parks pin trading guidelines allow up to 2 pin trades per Cast Member or pin board per day.',
  },
  {
    question: 'Which of these is a classic warning sign of a scrapper / counterfeit Disney pin?',
    options: [
      'Smooth hard cloisonné enamel level with the metal lines',
      'Crisp Mickey waffle pattern running cleanly to the edge',
      'Dipped or recessed enamel ("paint dips") with rough edges and a messy border around the waffle back',
      'Two sharp nubs flanking the pin post',
    ],
    correctIndex: 2,
    explanation: 'Scrappers often have sunken/dipped soft enamel, muddy colors, sloppy edges, and a thick border cutting off the Mickey waffle pattern on the back.',
  },
  {
    question: 'What is the difference between "Limited Edition (LE)" and "Limited Release (LR)" Disney pins?',
    options: [
      'LE pins have a fixed numbered run (e.g. LE 3,000), while LR pins are sold for a limited time window without a fixed number',
      'LR pins are always rarer than LE pins',
      'LE pins are only for Cast Members',
      'There is no difference between LE and LR',
    ],
    correctIndex: 0,
    explanation: 'Limited Edition pins state an exact production count on the back (like LE 2,500), while Limited Release pins are produced for a limited season or event without a set number.',
  },
  {
    question: 'Which studio store in Burbank, California is famous for ultra-low edition Walt Disney Imagineering (WDI) pins?',
    options: [
      "Mickey's of Glendale",
      'World of Disney',
      'Disney Springs Pin Traders',
      'Emporium Annex',
    ],
    correctIndex: 0,
    explanation: "Mickey's of Glendale (MOG) at Walt Disney Imagineering releases sought-after WDI pins—often LE 200 to LE 300—with a Sorcerer Hat waffle pattern on the back.",
  },
  {
    question: 'Are Loungefly and Pink a la Mode Disney pins eligible for Cast Member park board trading?',
    options: [
      'Only if they are Limited Edition',
      'Yes—licensed metal Disney pins with a ©Disney copyright backstamp are accepted under official rules',
      'No, only Walt Disney World pins are allowed',
      'Only during Pin Drop Tuesdays',
    ],
    correctIndex: 1,
    explanation: 'Official Disney Parks trading rules accept cloisonné/enamel metal pins featuring a ©Disney copyright backstamp, including licensed Loungefly and BoxLunch releases.',
  },
];

interface TriviaModalProps {
  onClose: () => void;
}

export const TriviaModal: React.FC<TriviaModalProps> = ({ onClose }) => {
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);

  const current = PIN_TRIVIA_QUESTIONS[index];
  const answered = selected !== null;

  const handleChoose = (optIdx: number) => {
    if (answered) return;
    setSelected(optIdx);
    if (optIdx === current.correctIndex) {
      setScore((s) => s + 1);
    }
  };

  const handleNext = () => {
    if (index + 1 >= PIN_TRIVIA_QUESTIONS.length) {
      setFinished(true);
    } else {
      setIndex((i) => i + 1);
      setSelected(null);
    }
  };

  const handleRestart = () => {
    setIndex(0);
    setSelected(null);
    setScore(0);
    setFinished(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#040915]/85 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-3xl border border-[#E6BC5C]/30 bg-[#0F1D3D] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#081228] px-5 py-4">
          <div className="flex items-center gap-2">
            <HelpCircle size={18} className="text-[#E6BC5C]" />
            <h2 className="font-display text-base font-bold text-[#FAF6EC]">Disney Pin Trading Trivia</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9EB2D8] hover:bg-white/[0.06] hover:text-white"
            aria-label="Close trivia"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6">
          {finished ? (
            <div className="py-4 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E6BC5C]/35 bg-[#E6BC5C]/15 text-[#E6BC5C]">
                <Award size={28} />
              </div>
              <p className="mt-4 font-mono-data text-3xl font-bold text-[#FAF6EC]">
                {score} / {PIN_TRIVIA_QUESTIONS.length}
              </p>
              <p className="mt-1 font-display text-lg font-bold text-[#E6BC5C]">
                {score >= 7
                  ? 'Master Pin Trader'
                  : score >= 5
                    ? 'Seasoned Park Collector'
                    : 'Rising Pin Explorer'}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-[#B4C4E4]">
                You know your backstamps, Limited Editions, and trading lore. Play again anytime to sharpen your eye for scrappers!
              </p>
              <div className="mt-6 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleRestart}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#E6BC5C] px-5 text-xs font-bold text-[#081228] hover:bg-[#F2CE78]"
                >
                  <RotateCcw size={14} />
                  <span>Play Again</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex min-h-[42px] items-center rounded-xl border border-white/15 bg-[#0B1630] px-5 text-xs font-semibold text-[#FAF6EC] hover:border-[#E6BC5C]/50"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between text-xs text-[#9EB2D8]">
                <span className="font-mono-data">
                  Question {index + 1} of {PIN_TRIVIA_QUESTIONS.length}
                </span>
                <span className="font-mono-data text-[#E6BC5C]">Score: {score}</span>
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-[#E6BC5C] transition-all duration-300"
                  style={{ width: `${((index + (answered ? 1 : 0)) / PIN_TRIVIA_QUESTIONS.length) * 100}%` }}
                />
              </div>

              <h3 className="mt-5 font-display text-lg font-bold leading-snug text-[#FAF6EC]">
                {current.question}
              </h3>

              <div className="mt-4 space-y-2.5">
                {current.options.map((option, i) => {
                  const isCorrect = i === current.correctIndex;
                  const isPicked = i === selected;
                  let cls = 'border-white/12 bg-[#0B1630] text-[#E6EEFA] hover:border-[#E6BC5C]/55';
                  if (answered) {
                    if (isCorrect) {
                      cls = 'border-[#2EAD7A]/70 bg-[#2EAD7A]/15 text-[#9EEAC9]';
                    } else if (isPicked) {
                      cls = 'border-[#DC5353]/70 bg-[#DC5353]/15 text-[#F6B4B4]';
                    } else {
                      cls = 'border-white/[0.06] bg-[#0B1630]/60 text-[#7F94BE]';
                    }
                  }
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={answered}
                      onClick={() => handleChoose(i)}
                      className={`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left text-xs font-medium transition-colors ${cls}`}
                    >
                      <span>{option}</span>
                      {answered && isCorrect && <CheckCircle2 size={16} className="shrink-0 text-[#2EAD7A]" />}
                      {answered && isPicked && !isCorrect && <XCircle size={16} className="shrink-0 text-[#DC5353]" />}
                    </button>
                  );
                })}
              </div>

              {answered && (
                <div className="mt-4 rounded-xl border border-white/10 bg-[#08132B] p-3.5 text-xs leading-relaxed text-[#C7D4EE]">
                  {current.explanation}
                </div>
              )}

              {answered && (
                <button
                  type="button"
                  onClick={handleNext}
                  className="mt-4 min-h-[44px] w-full rounded-xl bg-[#E6BC5C] text-xs font-bold text-[#081228] hover:bg-[#F2CE78]"
                >
                  {index + 1 >= PIN_TRIVIA_QUESTIONS.length ? 'See Final Score' : 'Next Question'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
