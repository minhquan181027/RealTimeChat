import { randomInt } from "node:crypto";
import mongoose from "mongoose";
import CaroRoom from "../models/CaroRoom.js";
import { CARO_BOARD_SIZE, findCaroWinningLine } from "../utils/caroGame.js";
import { getIO } from "./io.js";
import {
    caroQuickMatchQueue,
    caroTurnTimers,
    CARO_COUNTDOWN_MS,
    CARO_GAME_RETENTION_MS,
    CARO_ROOM_TTL_MS,
    CARO_TURN_TIME_MS,
} from "./state.js";

const serializeCaroRoom = (room) => ({
    _id: room._id.toString(),
    status: room.status,
    roomCode: room.roomCode || "",
    matchType: room.matchType || "private",
    board: room.board,
    turn: room.turn,
    startsAt: room.startsAt,
    turnDeadlineAt: room.turnDeadlineAt || null,
    rematchHostRequested: room.rematchHostRequested || false,
    rematchInviteeRequested: room.rematchInviteeRequested || false,
    vacantMark: room.vacantMark || null,
    leftPlayerName: room.leftPlayerName || null,
    inviteExpiresAt: room.inviteExpiresAt || (room.status === "invited" ? room.expiresAt : null),
    winnerId: room.winnerId?.toString() || null,
    isDraw: room.isDraw,
    moveCount: room.moveCount,
    host: room.hostId?._id
        ? {
            _id: room.hostId._id.toString(),
            displayName: room.hostId.displayName,
            avatarUrl: room.hostId.avatarUrl,
        }
        : { _id: room.hostId.toString() },
    invitee: room.inviteeId?._id
        ? {
            _id: room.inviteeId._id.toString(),
            displayName: room.inviteeId.displayName,
            avatarUrl: room.inviteeId.avatarUrl,
        }
        : room.inviteeId
            ? { _id: room.inviteeId.toString() }
            : null,
});

const populateCaroRoom = (query) =>
    query.populate("hostId", "displayName avatarUrl")
        .populate("inviteeId", "displayName avatarUrl");

const getCaroPresence = async (roomId, room, excludingSocketId = null) => {
    const sockets = await getIO().in(roomId).fetchSockets();
    const isConnected = (participantId) =>
        Boolean(participantId) && sockets.some((candidate) =>
            candidate.id !== excludingSocketId && candidate.rooms.has(participantId)
        );
    const hostId = room.hostId?._id?.toString() || room.hostId?.toString();
    const inviteeId = room.inviteeId?._id?.toString() || room.inviteeId?.toString();
    return {
        host: isConnected(hostId),
        invitee: isConnected(inviteeId),
    };
};

export const emitCaroRoomState = async (roomId, room, excludingSocketId = null) => {
    if (!room) return null;

    const populatedRoom = room.hostId?.displayName
        ? room
        : await populateCaroRoom(CaroRoom.findById(room._id));
    if (!populatedRoom) return;

    const state = {
        ...serializeCaroRoom(populatedRoom),
        readyPlayers: await getCaroPresence(roomId, populatedRoom, excludingSocketId),
        serverNow: Date.now(),
    };
    getIO().to(roomId).emit("caro:state", state);
    return state;
};

const timeoutCaroTurn = async (roomId) => {
    const room = await CaroRoom.findById(roomId);
    if (!room || room.status !== "playing" || !room.turnDeadlineAt) return;
    if (room.turnDeadlineAt.getTime() > Date.now()) {
        scheduleCaroTurnTimeout(roomId, room.turnDeadlineAt);
        return;
    }

    const loserMark = room.turn;
    const winnerId = loserMark === "X" ? room.inviteeId : room.hostId;
    if (!winnerId) return;

    const finishedRoom = await CaroRoom.findOneAndUpdate(
        { _id: roomId, status: "playing", turn: loserMark, turnDeadlineAt: room.turnDeadlineAt },
        {
            $set: {
                status: "finished",
                winnerId,
                turnDeadlineAt: null,
                finishedAt: new Date(),
                expiresAt: new Date(Date.now() + CARO_GAME_RETENTION_MS),
            },
        },
        { new: true }
    );
    if (finishedRoom) {
        await emitCaroRoomState(roomId, await populateCaroRoom(CaroRoom.findById(roomId)));
    }
};

const scheduleCaroTurnTimeout = (roomId, deadline) => {
    const existing = caroTurnTimers.get(roomId);
    if (existing) clearTimeout(existing);
    const delay = Math.max(0, deadline.getTime() - Date.now());
    const timer = setTimeout(() => {
        caroTurnTimers.delete(roomId);
        timeoutCaroTurn(roomId).catch((error) =>
            console.error("Lỗi xử lý hết thời gian caro:", error)
        );
    }, delay);
    caroTurnTimers.set(roomId, timer);
};

export const registerCaroHandlers = (socket, user) => {
    const userId = user._id.toString();

    socket.on("caro:quick_match_join", async (acknowledge) => {
        try {
            if (caroQuickMatchQueue.has(userId)) {
                acknowledge?.({ ok: true, waiting: true });
                return;
            }

            const vacantRoom = await CaroRoom.findOne({
                matchType: "random",
                status: "waiting",
                vacantMark: { $in: ["X", "O"] },
                expiresAt: { $gt: new Date() },
                $nor: [{ hostId: userId }, { inviteeId: userId }],
            });
            if (vacantRoom) {
                const startsAt = new Date(Date.now() + CARO_COUNTDOWN_MS);
                const turnDeadlineAt = new Date(startsAt.getTime() + CARO_TURN_TIME_MS);
                const replacementMark = vacantRoom.vacantMark;
                const vacancyUpdate = replacementMark === "X"
                    ? { hostId: userId }
                    : { inviteeId: userId };
                const matchedRoom = await CaroRoom.findOneAndUpdate(
                    {
                        _id: vacantRoom._id,
                        status: "waiting",
                        vacantMark: replacementMark,
                    },
                    {
                        $set: {
                            ...vacancyUpdate,
                            status: "playing",
                            board: Array(CARO_BOARD_SIZE * CARO_BOARD_SIZE).fill(null),
                            turn: "X",
                            startsAt,
                            turnDeadlineAt,
                            vacantMark: null,
                            leftPlayerName: null,
                            rematchHostRequested: false,
                            rematchInviteeRequested: false,
                            winnerId: null,
                            isDraw: false,
                            moveCount: 0,
                            expiresAt: new Date(Date.now() + CARO_ROOM_TTL_MS),
                        },
                    },
                    { new: true }
                );
                if (matchedRoom) {
                    const roomId = matchedRoom._id.toString();
                    socket.join(roomId);
                    const populatedRoom = await populateCaroRoom(CaroRoom.findById(matchedRoom._id));
                    const state = await emitCaroRoomState(roomId, populatedRoom);
                    scheduleCaroTurnTimeout(roomId, turnDeadlineAt);
                    socket.emit("caro:quick_match_matched", state);
                    getIO().to(userId).emit("caro:room_ready", state);
                    acknowledge?.({ ok: true, matched: true, room: state });
                    return;
                }
            }

            const opponent = [...caroQuickMatchQueue.values()].find(
                (entry) => entry.userId !== userId && entry.socket.connected
            );
            if (!opponent || opponent.userId === userId) {
                caroQuickMatchQueue.set(userId, { userId, socket });
                acknowledge?.({ ok: true, waiting: true });
                return;
            }

            caroQuickMatchQueue.delete(opponent.userId);

            let roomCode;
            for (let attempt = 0; attempt < 5; attempt += 1) {
                const code = randomInt(100000, 1000000).toString();
                if (!(await CaroRoom.exists({ roomCode: code }))) {
                    roomCode = code;
                    break;
                }
            }
            if (!roomCode) {
                acknowledge?.({ ok: false, message: "Không thể tạo phòng ghép trận." });
                return;
            }

            const startsAt = new Date(Date.now() + CARO_COUNTDOWN_MS);
            const turnDeadlineAt = new Date(startsAt.getTime() + CARO_TURN_TIME_MS);
            const room = await CaroRoom.create({
                hostId: opponent.userId,
                inviteeId: userId,
                roomCode,
                matchType: "random",
                status: "playing",
                board: Array(CARO_BOARD_SIZE * CARO_BOARD_SIZE).fill(null),
                turn: "X",
                startsAt,
                turnDeadlineAt,
                expiresAt: new Date(Date.now() + CARO_ROOM_TTL_MS),
            });

            const roomId = room._id.toString();
            opponent.socket.join(roomId);
            socket.join(roomId);
            const populatedRoom = await populateCaroRoom(CaroRoom.findById(room._id));
            const state = await emitCaroRoomState(roomId, populatedRoom);
            scheduleCaroTurnTimeout(roomId, turnDeadlineAt);

            opponent.socket.emit("caro:quick_match_matched", state);
            socket.emit("caro:quick_match_matched", state);
            getIO().to(opponent.userId).emit("caro:room_ready", state);
            getIO().to(userId).emit("caro:room_ready", state);
            acknowledge?.({ ok: true, matched: true, room: state });
        } catch (error) {
            console.error("Lỗi ghép trận caro:", error);
            acknowledge?.({ ok: false, message: "Không thể ghép trận." });
        }
    });

    socket.on("caro:quick_match_cancel", (acknowledge) => {
        caroQuickMatchQueue.delete(userId);
        acknowledge?.({ ok: true });
    });

    socket.on("caro:join", async ({ roomId } = {}, acknowledge) => {
        try {
            if (!mongoose.isValidObjectId(roomId)) {
                acknowledge?.({ ok: false, message: "Phòng chơi không hợp lệ." });
                return;
            }

            const room = await populateCaroRoom(CaroRoom.findById(roomId));
            if (!room || !["waiting", "invited", "playing", "finished"].includes(room.status)) {
                acknowledge?.({ ok: false, message: "Phòng chơi không còn hoạt động." });
                return;
            }

            const isHost = room.hostId._id.toString() === userId;
            const isInvitee = room.inviteeId?._id?.toString() === userId;
            if (!isHost && !isInvitee) {
                acknowledge?.({ ok: false, message: "Bạn không thuộc phòng chơi này." });
                return;
            }
            if (room.status === "invited" && !isHost) {
                acknowledge?.({ ok: false, message: "Hãy chấp nhận lời mời trước khi vào phòng." });
                return;
            }

            socket.join(room._id.toString());
            const state = await emitCaroRoomState(room._id.toString(), room);
            if (room.status === "playing" && room.turnDeadlineAt) {
                scheduleCaroTurnTimeout(room._id.toString(), room.turnDeadlineAt);
            }
            acknowledge?.({ ok: true, room: state });
        } catch (error) {
            console.error("Lỗi tham gia phòng caro:", error);
            acknowledge?.({ ok: false, message: "Không thể tham gia phòng chơi." });
        }
    });

    socket.on("caro:leave", async ({ roomId } = {}) => {
        if (!mongoose.isValidObjectId(roomId)) return;
        socket.leave(roomId);
        try {
            const room = await CaroRoom.findById(roomId);
            if (room) await emitCaroRoomState(roomId, room);
        } catch (error) {
            console.error("Lỗi cập nhật trạng thái phòng caro:", error);
        }
    });

    socket.on("caro:start", async ({ roomId } = {}, acknowledge) => {
        try {
            if (!mongoose.isValidObjectId(roomId) || !socket.rooms.has(roomId)) {
                acknowledge?.({ ok: false, message: "Hãy tham gia phòng trước khi bắt đầu." });
                return;
            }

            const room = await CaroRoom.findById(roomId);
            if (!room || room.hostId.toString() !== userId) {
                acknowledge?.({ ok: false, message: "Chỉ chủ phòng mới có thể bắt đầu ván chơi." });
                return;
            }
            if (room.status !== "waiting" || !room.inviteeId) {
                acknowledge?.({ ok: false, message: "Đang chờ người chơi khác vào phòng." });
                return;
            }

            const readyPlayers = await getCaroPresence(roomId, room);
            if (!readyPlayers.host || !readyPlayers.invitee) {
                await emitCaroRoomState(roomId, room);
                acknowledge?.({ ok: false, message: "Cả hai người chơi cần ở trong phòng để bắt đầu." });
                return;
            }

            const startsAt = new Date(Date.now() + CARO_COUNTDOWN_MS);
            const turnDeadlineAt = new Date(startsAt.getTime() + CARO_TURN_TIME_MS);
            const startedRoom = await CaroRoom.findOneAndUpdate(
                {
                    _id: roomId,
                    status: "waiting",
                    inviteeId: room.inviteeId,
                },
                {
                    $set: {
                        status: "playing",
                        turn: "X",
                        startsAt,
                        turnDeadlineAt,
                        rematchHostRequested: false,
                        rematchInviteeRequested: false,
                        expiresAt: new Date(Date.now() + CARO_ROOM_TTL_MS),
                    },
                },
                { new: true }
            );

            if (!startedRoom) {
                acknowledge?.({ ok: false, message: "Phòng vừa được bắt đầu ở một thiết bị khác." });
                return;
            }

            const populatedRoom = await populateCaroRoom(CaroRoom.findById(startedRoom._id));
            await emitCaroRoomState(roomId, populatedRoom);
            scheduleCaroTurnTimeout(roomId, turnDeadlineAt);
            acknowledge?.({ ok: true, startsAt });
        } catch (error) {
            console.error("Lỗi bắt đầu ván caro:", error);
            acknowledge?.({ ok: false, message: "Không thể bắt đầu ván chơi." });
        }
    });

    socket.on("caro:move", async ({ roomId, index } = {}, acknowledge) => {
        try {
            if (
                !mongoose.isValidObjectId(roomId) ||
                !Number.isInteger(index) ||
                index < 0 ||
                index >= CARO_BOARD_SIZE * CARO_BOARD_SIZE
            ) {
                acknowledge?.({ ok: false, message: "Nước đi không hợp lệ." });
                return;
            }

            const room = await CaroRoom.findById(roomId);
            if (!room || room.status !== "playing") {
                acknowledge?.({ ok: false, message: "Ván chơi này đã kết thúc." });
                return;
            }
            if (room.startsAt && room.startsAt > new Date()) {
                acknowledge?.({ ok: false, message: "Hãy đợi đếm ngược kết thúc." });
                return;
            }
            if (room.turnDeadlineAt && room.turnDeadlineAt <= new Date()) {
                await timeoutCaroTurn(roomId);
                acknowledge?.({ ok: false, message: "Bạn đã hết 15 giây để suy nghĩ." });
                return;
            }
            if (!socket.rooms.has(roomId)) {
                acknowledge?.({ ok: false, message: "Hãy tham gia phòng trước khi đánh." });
                return;
            }

            const mark = room.hostId.toString() === userId
                ? "X"
                : room.inviteeId.toString() === userId
                    ? "O"
                    : null;
            if (!mark) {
                acknowledge?.({ ok: false, message: "Bạn không thuộc phòng chơi này." });
                return;
            }
            if (room.turn !== mark || room.board[index] !== null) {
                acknowledge?.({ ok: false, message: "Chưa đến lượt bạn hoặc ô này đã được đánh." });
                return;
            }

            const nextBoard = [...room.board];
            nextBoard[index] = mark;
            const row = Math.floor(index / CARO_BOARD_SIZE);
            const column = index % CARO_BOARD_SIZE;
            const winningLine = findCaroWinningLine(nextBoard, row, column, mark);
            const isDraw = !winningLine.length && nextBoard.every(Boolean);
            const isFinished = winningLine.length > 0 || isDraw;
            const nextTurnDeadlineAt = isFinished ? null : new Date(Date.now() + CARO_TURN_TIME_MS);
            const nextRoom = await CaroRoom.findOneAndUpdate(
                {
                    _id: roomId,
                    status: "playing",
                    turn: mark,
                    moveCount: room.moveCount,
                    [`board.${index}`]: null,
                },
                {
                    $set: {
                        [`board.${index}`]: mark,
                        turn: isFinished ? mark : mark === "X" ? "O" : "X",
                        winnerId: winningLine.length ? user._id : null,
                        isDraw,
                        status: isFinished ? "finished" : "playing",
                        turnDeadlineAt: nextTurnDeadlineAt,
                        finishedAt: isFinished ? new Date() : null,
                        expiresAt: isFinished
                            ? new Date(Date.now() + CARO_GAME_RETENTION_MS)
                            : new Date(Date.now() + CARO_ROOM_TTL_MS),
                    },
                    $inc: { moveCount: 1 },
                },
                { new: true }
            );

            if (!nextRoom) {
                acknowledge?.({ ok: false, message: "Bàn cờ vừa được cập nhật. Hãy thử lại." });
                return;
            }

            const populatedRoom = await populateCaroRoom(CaroRoom.findById(nextRoom._id));
            await emitCaroRoomState(roomId, populatedRoom);
            if (nextTurnDeadlineAt) scheduleCaroTurnTimeout(roomId, nextTurnDeadlineAt);
            else {
                const timer = caroTurnTimers.get(roomId);
                if (timer) clearTimeout(timer);
                caroTurnTimers.delete(roomId);
            }
            acknowledge?.({ ok: true });
        } catch (error) {
            console.error("Lỗi xử lý nước đi caro:", error);
            acknowledge?.({ ok: false, message: "Không thể thực hiện nước đi." });
        }
    });

    socket.on("caro:rematch", async ({ roomId, response } = {}, acknowledge) => {
        try {
            if (!mongoose.isValidObjectId(roomId) || !["accept", "decline"].includes(response)) {
                acknowledge?.({ ok: false, message: "Yêu cầu đánh lại không hợp lệ." });
                return;
            }

            const room = await CaroRoom.findById(roomId);
            if (!room || room.status !== "finished") {
                acknowledge?.({ ok: false, message: "Ván chơi chưa kết thúc." });
                return;
            }

            const isHost = room.hostId.toString() === userId;
            const isInvitee = room.inviteeId?.toString() === userId;
            if (!isHost && !isInvitee) {
                acknowledge?.({ ok: false, message: "Bạn không thuộc phòng chơi này." });
                return;
            }

            if (response === "decline") {
                room.status = "cancelled";
                room.turnDeadlineAt = null;
                room.expiresAt = new Date(Date.now() + 5 * 60 * 1000);
                await room.save();
                await emitCaroRoomState(roomId, room);
                getIO().to(roomId).emit("caro:room_cancelled", serializeCaroRoom(room));
                acknowledge?.({ ok: true, cancelled: true });
                return;
            }

            const update = isHost
                ? { rematchHostRequested: true }
                : { rematchInviteeRequested: true };
            const requestedRoom = await CaroRoom.findOneAndUpdate(
                { _id: roomId, status: "finished" },
                { $set: update },
                { new: true }
            );
            if (!requestedRoom) {
                acknowledge?.({ ok: false, message: "Phòng chơi đã đóng." });
                return;
            }

            if (requestedRoom.rematchHostRequested && requestedRoom.rematchInviteeRequested) {
                const startsAt = new Date(Date.now() + CARO_COUNTDOWN_MS);
                const turnDeadlineAt = new Date(startsAt.getTime() + CARO_TURN_TIME_MS);
                const rematchRoom = await CaroRoom.findOneAndUpdate(
                    { _id: roomId, status: "finished" },
                    {
                        $set: {
                            status: "playing",
                            board: Array(CARO_BOARD_SIZE * CARO_BOARD_SIZE).fill(null),
                            turn: "X",
                            winnerId: null,
                            isDraw: false,
                            moveCount: 0,
                            startsAt,
                            turnDeadlineAt,
                            rematchHostRequested: false,
                            rematchInviteeRequested: false,
                            finishedAt: null,
                            expiresAt: new Date(Date.now() + CARO_ROOM_TTL_MS),
                        },
                    },
                    { new: true }
                );
                if (rematchRoom) {
                    await emitCaroRoomState(roomId, await populateCaroRoom(CaroRoom.findById(roomId)));
                    scheduleCaroTurnTimeout(roomId, turnDeadlineAt);
                    acknowledge?.({ ok: true, rematchStarted: true });
                }
            } else {
                await emitCaroRoomState(roomId, await populateCaroRoom(CaroRoom.findById(roomId)));
                acknowledge?.({ ok: true, waitingForOpponent: true });
            }
        } catch (error) {
            console.error("Lỗi xử lý đánh lại caro:", error);
            acknowledge?.({ ok: false, message: "Không thể xử lý đánh lại." });
        }
    });

    socket.on("disconnecting", async () => {
        caroQuickMatchQueue.delete(userId);
        const roomIds = [...socket.rooms].filter(
            (roomId) => roomId !== userId && mongoose.isValidObjectId(roomId)
        );
        for (const roomId of roomIds) {
            try {
                const room = await CaroRoom.findById(roomId);
                if (room) {
                    if (room.matchType === "random" && ["playing", "finished"].includes(room.status)) {
                        const isHost = room.hostId.toString() === userId;
                        const isInvitee = room.inviteeId?.toString() === userId;
                        if (isHost || isInvitee) {
                            const presence = await getCaroPresence(roomId, room, socket.id);
                            const leavingConnected = isHost ? presence.host : presence.invitee;
                            if (!leavingConnected) {
                                room.status = "waiting";
                                room.vacantMark = isHost ? "X" : "O";
                                room.leftPlayerName = user.displayName || null;
                                room.turnDeadlineAt = null;
                                room.startsAt = null;
                                room.board = Array(CARO_BOARD_SIZE * CARO_BOARD_SIZE).fill(null);
                                room.turn = "X";
                                room.winnerId = null;
                                room.isDraw = false;
                                room.moveCount = 0;
                                room.finishedAt = null;
                                room.rematchHostRequested = false;
                                room.rematchInviteeRequested = false;
                                room.expiresAt = new Date(Date.now() + CARO_ROOM_TTL_MS);
                                await room.save();
                                await emitCaroRoomState(roomId, room);
                                getIO().to(roomId).emit("caro:random_opponent_left", {
                                    roomId,
                                    leftPlayerName: user.displayName || null,
                                });
                                continue;
                            }
                        }
                    }
                    await emitCaroRoomState(roomId, room, socket.id);
                }
            } catch (error) {
                console.error("Lỗi cập nhật trạng thái người chơi caro:", error);
            }
        }
    });
};
