import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import CaroRoom from "../src/models/CaroRoom.js";
import { CARO_BOARD_SIZE, findCaroWinningLine } from "../src/utils/caroGame.js";

const createBoard = () => Array(CARO_BOARD_SIZE * CARO_BOARD_SIZE).fill(null);

test("detects five horizontal marks at a board edge", () => {
    const board = createBoard();
    const row = 0;
    for (let column = 0; column < 5; column += 1) {
        board[row * CARO_BOARD_SIZE + column] = "X";
    }

    assert.equal(findCaroWinningLine(board, row, 4, "X").length, 5);
});

test("detects diagonal runs in either direction", () => {
    const board = createBoard();
    for (let offset = 0; offset < 5; offset += 1) {
        board[(10 - offset) * CARO_BOARD_SIZE + (5 + offset)] = "O";
    }

    assert.equal(findCaroWinningLine(board, 6, 9, "O").length, 5);
});

test("does not report a win for fewer than five consecutive marks", () => {
    const board = createBoard();
    for (let column = 3; column < 7; column += 1) {
        board[7 * CARO_BOARD_SIZE + column] = "X";
    }

    assert.deepEqual(findCaroWinningLine(board, 7, 6, "X"), []);
});

test("supports a persistent waiting room before a friend is invited", async () => {
    const room = new CaroRoom({
        hostId: new mongoose.Types.ObjectId(),
        roomCode: "123456",
        expiresAt: new Date(Date.now() + 60_000),
    });

    assert.equal(room.status, "waiting");
    assert.equal(room.inviteeId, null);
    assert.equal(room.board.length, CARO_BOARD_SIZE * CARO_BOARD_SIZE);
    await room.validate();
});
