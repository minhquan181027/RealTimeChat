import { useState } from "react";
import { ArrowLeft, Circle, RotateCcw, Trophy, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

const BOARD_SIZE = 15;
const DIRECTIONS = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
];

const createBoard = () => Array(BOARD_SIZE * BOARD_SIZE).fill(null);

const findWinningLine = (board, row, column, mark) => {
    for (const [rowStep, columnStep] of DIRECTIONS) {
        const line = [[row, column]];

        for (const direction of [-1, 1]) {
            let nextRow = row + rowStep * direction;
            let nextColumn = column + columnStep * direction;

            while (
                nextRow >= 0 &&
                nextRow < BOARD_SIZE &&
                nextColumn >= 0 &&
                nextColumn < BOARD_SIZE &&
                board[nextRow * BOARD_SIZE + nextColumn] === mark
            ) {
                line.push([nextRow, nextColumn]);
                nextRow += rowStep * direction;
                nextColumn += columnStep * direction;
            }
        }

        if (line.length >= 5) return line;
    }

    return [];
};

const CaroGame = ({ onBack }) => {
    const { t } = useTranslation();
    const [board, setBoard] = useState(createBoard);
    const [turn, setTurn] = useState("X");
    const [winner, setWinner] = useState(null);
    const [winningLine, setWinningLine] = useState([]);
    const [isDraw, setIsDraw] = useState(false);

    const resetGame = () => {
        setBoard(createBoard());
        setTurn("X");
        setWinner(null);
        setWinningLine([]);
        setIsDraw(false);
    };

    const playAt = (index) => {
        if (board[index] || winner || isDraw) return;

        const nextBoard = [...board];
        nextBoard[index] = turn;
        setBoard(nextBoard);

        const row = Math.floor(index / BOARD_SIZE);
        const column = index % BOARD_SIZE;
        const line = findWinningLine(nextBoard, row, column, turn);

        if (line.length) {
            setWinner(turn);
            setWinningLine(line.map(([lineRow, lineColumn]) => lineRow * BOARD_SIZE + lineColumn));
        } else if (nextBoard.every(Boolean)) {
            setIsDraw(true);
        } else {
            setTurn(turn === "X" ? "O" : "X");
        }
    };

    const status = winner
        ? t("games.winner", { mark: winner })
        : isDraw
            ? t("games.draw")
            : turn === "X"
                ? t("games.yourTurn")
                : t("games.opponentTurn");

    return (
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-8">
            <header className="flex flex-wrap items-center justify-between gap-3">
                <Button variant="ghost" className="gap-2" onClick={onBack}>
                    <ArrowLeft />
                    {t("games.backToLobby")}
                </Button>
                <Button variant="outline" className="gap-2" onClick={resetGame}>
                    <RotateCcw />
                    {t("games.newGame")}
                </Button>
            </header>

            <div className="mx-auto grid w-full max-w-4xl gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
                <section className="min-w-0">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h1 className="text-2xl font-bold">{t("games.caro")}</h1>
                            <p className="mt-1 text-sm text-muted-foreground">{t("games.localOnly")}</p>
                        </div>
                        <div
                            role="status"
                            className="flex items-center gap-2 rounded-full border bg-card px-3 py-2 text-sm font-medium"
                        >
                            {winner ? <Trophy className="size-4 text-amber-500" /> : <span className="size-2 rounded-full bg-primary" />}
                            {status}
                        </div>
                    </div>

                    <div className="mx-auto w-full max-w-[min(100%,560px)] overflow-hidden rounded-xl border border-amber-950/20 bg-amber-100 shadow-sm dark:border-amber-100/20 dark:bg-amber-950/40">
                        <div
                            role="grid"
                            aria-label={t("games.caro")}
                            className="grid aspect-square"
                            style={{
                                gridTemplateColumns: `repeat(${BOARD_SIZE}, minmax(0, 1fr))`,
                                gridTemplateRows: `repeat(${BOARD_SIZE}, minmax(0, 1fr))`,
                            }}
                        >
                            {board.map((mark, index) => {
                                const row = Math.floor(index / BOARD_SIZE);
                                const column = index % BOARD_SIZE;
                                const highlighted = winningLine.includes(index);

                                return (
                                    <button
                                        key={index}
                                        type="button"
                                        role="gridcell"
                                        aria-label={t("games.boardLabel", { row: row + 1, column: column + 1 })}
                                        aria-disabled={Boolean(mark || winner || isDraw)}
                                        onClick={() => playAt(index)}
                                        className={`flex min-h-0 min-w-0 items-center justify-center border-b border-r border-amber-950/15 transition-colors dark:border-amber-100/15 ${
                                            highlighted
                                                ? "bg-amber-300/80 dark:bg-amber-500/30"
                                                : "hover:bg-amber-200/80 dark:hover:bg-amber-800/50"
                                        }`}
                                    >
                                        {mark === "X" && <X className="size-[72%] text-primary" strokeWidth={3} />}
                                        {mark === "O" && <Circle className="size-[62%] text-violet-500" strokeWidth={3} />}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </section>

                <aside className="flex flex-col gap-4">
                    <div className="rounded-2xl border bg-card p-4">
                        <h2 className="mb-3 text-sm font-semibold">{t("games.twoPlayers")}</h2>
                        <div className="flex items-center gap-3 rounded-xl bg-muted/50 p-3">
                            <div className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                                <X className="size-5" />
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium">{t("games.you")}</p>
                                <p className="text-xs text-muted-foreground">X</p>
                            </div>
                            {turn === "X" && !winner && !isDraw && <span className="size-2 rounded-full bg-emerald-500" />}
                        </div>
                        <div className="my-2 text-center text-xs font-medium text-muted-foreground">VS</div>
                        <div className="flex items-center gap-3 rounded-xl bg-muted/50 p-3">
                            <div className="flex size-10 items-center justify-center rounded-full bg-violet-500/10 text-violet-500">
                                <Circle className="size-5" />
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium">{t("games.opponent")}</p>
                                <p className="text-xs text-muted-foreground">O</p>
                            </div>
                            {turn === "O" && !winner && !isDraw && <span className="size-2 rounded-full bg-emerald-500" />}
                        </div>
                    </div>

                    {(winner || isDraw) && (
                        <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
                            <p className="text-sm font-semibold">{status}</p>
                            <Button className="mt-3 w-full gap-2" onClick={resetGame}>
                                <RotateCcw />
                                {t("games.newGame")}
                            </Button>
                        </div>
                    )}
                </aside>
            </div>
        </div>
    );
};

export default CaroGame;
