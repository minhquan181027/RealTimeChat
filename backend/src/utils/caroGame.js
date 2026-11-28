export const CARO_BOARD_SIZE = 15;
export const CARO_WIN_LENGTH = 5;

const DIRECTIONS = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
];

export const findCaroWinningLine = (board, row, column, mark) => {
    for (const [rowStep, columnStep] of DIRECTIONS) {
        const line = [[row, column]];

        for (const direction of [-1, 1]) {
            let nextRow = row + rowStep * direction;
            let nextColumn = column + columnStep * direction;

            while (
                nextRow >= 0 &&
                nextRow < CARO_BOARD_SIZE &&
                nextColumn >= 0 &&
                nextColumn < CARO_BOARD_SIZE &&
                board[nextRow * CARO_BOARD_SIZE + nextColumn] === mark
            ) {
                line.push([nextRow, nextColumn]);
                nextRow += rowStep * direction;
                nextColumn += columnStep * direction;
            }
        }

        if (line.length >= CARO_WIN_LENGTH) return line;
    }

    return [];
};
