// src/socket/index.js
import { Server } from "socket.io";
import { randomInt } from "node:crypto";
import { socketAuthMiddleWare } from "../middlewares/socketMiddleware.js";
import User from "../models/User.js";
import mongoose from "mongoose";
import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import CaroRoom from "../models/CaroRoom.js";
import { areUsersBlocked } from "../middlewares/friendMiddleware.js";
import { CARO_BOARD_SIZE, findCaroWinningLine } from "../utils/caroGame.js";

let io;

//  Dùng Map để lưu những người đang online: { userId: Set(socketId1, socketId2) }
const onlineUsers = new Map();
const activeCalls = new Map();
const CALL_RING_TIMEOUT_MS = 2 * 60 * 1000;
const CARO_ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const CARO_GAME_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const CARO_COUNTDOWN_MS = 3 * 1000;
const CARO_TURN_TIME_MS = 15 * 1000;
const caroTurnTimers = new Map();
const caroQuickMatchQueue = new Map();

const memberCache = new Map(); // conversationId -> { at, members: [{ id, status }] }
const MEMBER_TTL = 30_000;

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
    const sockets = await io.in(roomId).fetchSockets();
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
    io.to(roomId).emit("caro:state", state);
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

const saveCallHistory = async (call, status) => {
    const conversation = await Conversation.findById(call.roomName);
    if (!conversation) {
        console.warn(`Không tìm thấy cuộc trò chuyện để lưu lịch sử cuộc gọi ${call.callId}.`);
        return;
    }

    const duration = status === "completed" && call.acceptedAt
        ? Math.floor((Date.now() - call.acceptedAt) / 1000)
        : 0;
    const meta = {
        action: "call_history",
        callId: call.callId,
        status,
        duration,
        callType: "video",
    };
    const message = await Message.create({
        conversationId: conversation._id,
        senderId: call.callerId,
        content: "",
        type: "system",
        meta,
    });
    await message.populate("senderId", "displayName avatarUrl");

    const callerStr = call.callerId.toString();
    const $set = {
        lastMessage: {
            _id: message._id.toString(),
            content: "",
            meta,
            senderId: call.callerId,
            createdAt: message.createdAt,
            type: "system",
        },
        lastMessageAt: message.createdAt,
        seenBy: [call.callerId],
        [`unreadCounts.${callerStr}`]: 0,
    };

    const $inc = {};
    conversation.participants.forEach((participant) => {
        if (participant.status === "declined") return;
        const participantId = participant.userId.toString();
        if (participantId !== callerStr) $inc[`unreadCounts.${participantId}`] = 1;
    });

    const update = { $set };
    if (Object.keys($inc).length) update.$inc = $inc;
    await Conversation.updateOne({ _id: conversation._id }, update);

    conversation.participants.forEach((participant) => {
        if (participant.status !== "declined") {
            io.to(participant.userId.toString()).emit("new_message", message);
        }
    });
};

const finishCall = async (callId, status) => {
    const call = activeCalls.get(callId);
    if (!call) return;

    activeCalls.delete(callId);
    clearTimeout(call.timeout);

    const payload = { callId, roomName: call.roomName, status };
    const recipients = new Set([call.callerId.toString(), ...call.targetUserIds]);
    recipients.forEach((recipientId) => {
        io.to(recipientId).emit(status === "missed" ? "call_timeout" : "call_ended", payload);
    });

    try {
        await saveCallHistory(call, status);
    } catch (error) {
        console.error(`Không thể lưu lịch sử cuộc gọi ${callId}:`, error);
    }
};

const getMembers = async (conversationId) => {
    const hit = memberCache.get(conversationId);
    if (hit && Date.now() - hit.at < MEMBER_TTL) return hit.members;

    const conv = await Conversation.findById(conversationId).select("participants").lean();
    if (!conv) return null;

    const members = conv.participants.map((p) => ({
        id: p.userId.toString(),
        status: p.status || "accepted",
    }));
    memberCache.set(conversationId, { at: Date.now(), members });
    return members;
};

export const invalidateMembers = (conversationId) => {
    memberCache.delete(conversationId.toString());
};

export const initSocket = (httpServer) => {
    io = new Server(httpServer, {
        cors: {
            origin: [
                "http://localhost:5173",
                "https://localhost:5173",
                "http://192.168.1.154:5173",
                "https://192.168.1.154:5173",
                process.env.CLIENT_URL,
            ], // Nhớ check lại IP
            credentials: true,
            methods: ["GET", "POST"],
        },
    });

    io.use(socketAuthMiddleWare);

    io.on("connection", (socket) => {
        const user = socket.user;
        const userId = user._id.toString();




        if (!onlineUsers.has(userId)) {
            onlineUsers.set(userId, new Set());
        }
        onlineUsers.get(userId).add(socket.id);


        socket.join(userId);

        socket.emit("online-users", Array.from(onlineUsers.keys()));

        io.emit("user_online", userId);

        socket.on("call_user", async ({ callId, targetUserIds, roomName }) => {
            try {
                if (
                    typeof callId !== "string" ||
                    !callId ||
                    callId.length > 128 ||
                    !mongoose.isValidObjectId(roomName) ||
                    !Array.isArray(targetUserIds)
                ) {
                    socket.emit("call_failed", { callId });
                    return;
                }
                const conversation = await Conversation.findById(roomName).select("type participants").lean();
                if (!conversation || activeCalls.has(callId)) {
                    socket.emit("call_failed", { callId });
                    return;
                }
                const participantIds = conversation.participants
                    .filter((participant) => participant.status !== "declined")
                    .map((participant) => participant.userId.toString());
                const normalizedTargets = [...new Set(targetUserIds.map((id) => id?.toString()))];
                if (
                    !participantIds.includes(userId) ||
                    normalizedTargets.length === 0 ||
                    normalizedTargets.includes(userId) ||
                    normalizedTargets.some((targetId) => !participantIds.includes(targetId))
                ) {
                    socket.emit("call_failed", { callId });
                    return;
                }
                if (conversation.type === "direct") {
                    const other = conversation.participants.find(
                        (participant) => participant.userId.toString() !== userId
                    );
                    if (
                        !other ||
                        !normalizedTargets.includes(other.userId.toString()) ||
                        await areUsersBlocked(userId, other.userId)
                    ) {
                        socket.emit("call_failed", { callId });
                        return;
                    }
                }

                const call = {
                    callId,
                    roomName,
                    conversationType: conversation.type,
                    callerId: user._id,
                    targetUserIds: normalizedTargets,
                    acceptedAt: null,
                    acceptedBy: null,
                    acceptedUserIds: new Set(),
                    rejectedUserIds: new Set(),
                    startedAt: Date.now(),
                    timeout: null,
                };
                call.timeout = setTimeout(() => {
                    const activeCall = activeCalls.get(callId);
                    if (!activeCall) return;
                    if (activeCall.conversationType !== "group" || !activeCall.acceptedAt) {
                        void finishCall(callId, "missed");
                        return;
                    }

                    const payload = { callId, roomName: activeCall.roomName };
                    activeCall.targetUserIds.forEach((targetId) => {
                        if (
                            activeCall.acceptedUserIds.has(targetId) ||
                            activeCall.rejectedUserIds.has(targetId)
                        ) return;
                        activeCall.rejectedUserIds.add(targetId);
                        io.to(targetId).emit("call_timeout", payload);
                    });
                    activeCall.timeout = null;
                }, CALL_RING_TIMEOUT_MS);
                activeCalls.set(callId, call);

                const caller = {
                    _id: user._id.toString(),
                    displayName: user.displayName,
                    avatarUrl: user.avatarUrl,
                };
                normalizedTargets.forEach((id) => {
                    io.to(id).emit("incoming_call", {
                        callId,
                        roomName,
                        caller,
                        startedAt: call.startedAt,
                    });
                });
            } catch (error) {
                console.error("Lỗi xử lý yêu cầu gọi:", error);
                socket.emit("call_failed", { callId });
            }
        });


        socket.on("accept_call", ({ callId }) => {
            const call = activeCalls.get(callId);
            if (!call || !call.targetUserIds.includes(userId)) {
                socket.emit("call_failed", { callId });
                return;
            }
            if (call.conversationType === "group") {
                if (call.rejectedUserIds.has(userId)) {
                    socket.emit("call_ended", {
                        callId,
                        roomName: call.roomName,
                        status: "rejected",
                    });
                    return;
                }

                call.acceptedUserIds.add(userId);
                if (!call.acceptedAt) call.acceptedAt = Date.now();
                const payload = { callId, roomName: call.roomName };
                io.to(call.callerId.toString()).emit("call_accepted", payload);
                io.to(userId).emit("call_accepted", payload);
                return;
            }
            if (call.acceptedAt) {
                if (call.acceptedBy === userId) {
                    socket.emit("call_accepted", { callId, roomName: call.roomName });
                } else {
                    socket.emit("call_ended", {
                        callId,
                        roomName: call.roomName,
                        status: "answered_elsewhere",
                    });
                }
                return;
            }

            clearTimeout(call.timeout);
            call.acceptedAt = Date.now();
            call.acceptedBy = userId;
            const payload = {
                callId,
                roomName: call.roomName,
            };
            io.to(call.callerId.toString()).emit("call_accepted", payload);
            io.to(userId).emit("call_accepted", payload);
            call.targetUserIds
                .filter((targetId) => targetId !== userId)
                .forEach((targetId) => {
                    io.to(targetId).emit("call_ended", {
                        callId,
                        roomName: call.roomName,
                        status: "answered_elsewhere",
                    });
                });
        });


        socket.on("reject_call", ({ callId }) => {
            const call = activeCalls.get(callId);
            if (!call || (
                call.callerId.toString() !== userId &&
                !call.targetUserIds.includes(userId)
            )) return;

            if (call.conversationType === "group") {
                if (call.callerId.toString() === userId) {
                    void finishCall(callId, call.acceptedAt ? "completed" : "cancelled");
                    return;
                }

                if (call.acceptedUserIds.has(userId)) {
                    call.acceptedUserIds.delete(userId);
                    call.rejectedUserIds.add(userId);
                    return;
                }

                call.rejectedUserIds.add(userId);
                socket.emit("call_ended", {
                    callId,
                    roomName: call.roomName,
                    status: "rejected",
                });
                if (
                    !call.acceptedAt &&
                    call.targetUserIds.every((targetId) => call.rejectedUserIds.has(targetId))
                ) {
                    void finishCall(callId, "rejected");
                }
                return;
            }

            const status = call.acceptedAt
                ? "completed"
                : call.callerId.toString() === userId
                    ? "cancelled"
                    : "rejected";
            void finishCall(callId, status);
        });


        socket.on("typing", async ({ conversationId, isTyping }) => {
            try {
                if (!mongoose.isValidObjectId(conversationId)) return;

                const members = await getMembers(conversationId);
                const me = members?.find((m) => m.id === userId);
                if (!me || me.status !== "accepted") return;

                // Chỉ báo cho người đã chấp nhận cuộc trò chuyện
                members.forEach((m) => {
                    if (m.id === userId || m.status !== "accepted") return;
                    io.to(m.id).emit("typing", {
                        conversationId,
                        userId,
                        displayName: user.displayName,
                        avatarUrl: user.avatarUrl,
                        isTyping: !!isTyping,
                    });
                });
            } catch (err) {
                console.error("Lỗi typing:", err);
            }
        });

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
                    $nor: [
                        { hostId: userId },
                        { inviteeId: userId },
                    ],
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
                        io.to(userId).emit("caro:room_ready", state);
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
                io.to(opponent.userId).emit("caro:room_ready", state);
                io.to(userId).emit("caro:room_ready", state);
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
                    io.to(roomId).emit("caro:room_cancelled", serializeCaroRoom(room));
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
                                    io.to(roomId).emit("caro:random_opponent_left", {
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

        socket.on("disconnect", async () => {


            const userSockets = onlineUsers.get(userId);
            if (userSockets) {
                userSockets.delete(socket.id);

                if (userSockets.size === 0) {
                    onlineUsers.delete(userId);
                    await User.findByIdAndUpdate(userId, { lastActiveAt: new Date() });
                    io.emit("user_offline", { userId, lastActiveAt: new Date() }); // Báo cho mọi người
                }
            }
        });
    });

    return io;
};

export const getIO = () => io;

// 🆕 Hàm lấy danh sách những người đang online (để Frontend gọi lúc mới load)
export const getOnlineUsers = () => Array.from(onlineUsers.keys());