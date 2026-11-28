import { randomInt } from "node:crypto";
import mongoose from "mongoose";
import CaroRoom from "../models/CaroRoom.js";
import Conversation from "../models/Conversation.js";
import Friend from "../models/Friend.js";
import Message from "../models/Message.js";
import User from "../models/User.js";
import { areUsersBlocked } from "../middlewares/friendMiddleware.js";
import { applyNewMessage, emitNewMessage } from "./messageController.js";
import { emitCaroRoomState, getIO } from "../socket/index.js";

const INVITE_TTL_MS = 10 * 60 * 1000;
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;

const areFriends = async (userA, userB) => {
    const [first, second] = [userA.toString(), userB.toString()].sort();
    return Friend.exists({ userA: first, userB: second });
};

const serializeRoom = (room) => ({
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
    expiresAt: room.expiresAt,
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

const populateRoom = (roomQuery) =>
    roomQuery.populate("hostId", "displayName avatarUrl")
        .populate("inviteeId", "displayName avatarUrl");

const emitInviteStatus = (room, status) => {
    const io = getIO();
    const userIdOf = (user) => user?._id?.toString() || user?.toString();
    const payload = {
        roomId: room._id.toString(),
        status,
        conversationId: room.conversationId?.toString(),
    };
    [room.hostId, room.inviteeId].filter(Boolean).forEach((id) => {
        const participantId = userIdOf(id);
        if (participantId) io.to(participantId).emit("caro:invite_updated", payload);
    });
};

const createRoomCode = async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = randomInt(100000, 1000000).toString();
        if (!(await CaroRoom.exists({ roomCode: code }))) return code;
    }

    throw new Error("Không thể tạo mã phòng caro duy nhất.");
};

const getOrCreateDirectConversation = async (userId, friendId) => {
    let conversation = await Conversation.findOne({
        type: "direct",
        "participants.userId": { $all: [userId, friendId] },
    });

    if (!conversation) {
        conversation = await Conversation.create({
            type: "direct",
            participants: [
                { userId, status: "accepted" },
                { userId: friendId, status: "accepted" },
            ],
            lastMessageAt: new Date(),
            unreadCounts: new Map(),
        });
    }

    return conversation;
};

export const createCaroRoom = async (req, res) => {
    try {
        const room = await CaroRoom.create({
            hostId: req.user._id,
            roomCode: await createRoomCode(),
            status: "waiting",
            expiresAt: new Date(Date.now() + ROOM_TTL_MS),
        });

        return res.status(201).json({
            room: serializeRoom(await populateRoom(CaroRoom.findById(room._id))),
        });
    } catch (error) {
        console.error("Lỗi tạo phòng chờ caro:", error);
        return res.status(500).json({ message: "Không thể tạo phòng chơi." });
    }
};

export const joinCaroRoomByCode = async (req, res) => {
    try {
        const code = typeof req.body.roomCode === "string" ? req.body.roomCode.trim() : "";
        const userId = req.user._id;
        if (!/^\d{6}$/.test(code)) {
            return res.status(400).json({ message: "Mã phòng phải gồm 6 chữ số." });
        }

        const room = await CaroRoom.findOne({ roomCode: code });
        if (!room) {
            return res.status(404).json({ message: "Phòng không tồn tại hoặc đã đóng." });
        }
        const isHost = room.hostId.toString() === userId.toString();
        const isInvitee = room.inviteeId?.toString() === userId.toString();
        if (
            (isHost && ["waiting", "invited", "playing", "finished"].includes(room.status)) ||
            (isInvitee && ["waiting", "playing", "finished"].includes(room.status))
        ) {
            return res.status(200).json({
                room: serializeRoom(await populateRoom(CaroRoom.findById(room._id))),
            });
        }
        if (room.status !== "waiting" || room.inviteeId) {
            return res.status(404).json({ message: "Phòng không tồn tại hoặc đã có người chơi." });
        }
        if (room.hostId.toString() === userId.toString()) {
            return res.status(400).json({ message: "Bạn không thể vào phòng của chính mình." });
        }
        if (!(await areFriends(room.hostId, userId))) {
            return res.status(403).json({ message: "Chỉ bạn bè của chủ phòng mới có thể tham gia." });
        }
        if (await areUsersBlocked(room.hostId, userId)) {
            return res.status(403).json({ message: "Không thể tham gia phòng của người dùng này." });
        }

        const updatedRoom = await populateRoom(
            CaroRoom.findOneAndUpdate(
                {
                    _id: room._id,
                    status: "waiting",
                    inviteeId: null,
                    expiresAt: { $gt: new Date() },
                },
                {
                    $set: {
                        inviteeId: userId,
                        expiresAt: new Date(Date.now() + ROOM_TTL_MS),
                    },
                },
                { new: true }
            )
        );
        if (!updatedRoom) {
            return res.status(409).json({ message: "Phòng vừa có người khác tham gia." });
        }

        const payload = serializeRoom(updatedRoom);
        const io = getIO();
        await emitCaroRoomState(updatedRoom._id.toString(), updatedRoom);
        [updatedRoom.hostId._id, updatedRoom.inviteeId._id].forEach((id) =>
            io.to(id.toString()).emit("caro:room_ready", payload)
        );
        return res.status(200).json({ room: payload });
    } catch (error) {
        console.error("Lỗi tham gia phòng caro bằng mã:", error);
        return res.status(500).json({ message: "Không thể tham gia phòng chơi." });
    }
};

export const inviteFriendToCaroRoom = async (req, res) => {
    let reservedRoom;
    let message;

    try {
        const { roomId } = req.params;
        const { friendId } = req.body;
        const userId = req.user._id;

        if (
            !mongoose.isValidObjectId(roomId) ||
            !mongoose.isValidObjectId(friendId) ||
            friendId.toString() === userId.toString()
        ) {
            return res.status(400).json({ message: "Phòng hoặc người bạn được mời không hợp lệ." });
        }
        if (!(await areFriends(userId, friendId))) {
            return res.status(403).json({ message: "Chỉ có thể mời bạn bè chơi." });
        }
        if (await areUsersBlocked(userId, friendId)) {
            return res.status(403).json({ message: "Không thể mời người dùng này." });
        }

        const expiredInvite = await CaroRoom.findOneAndUpdate(
            {
                _id: roomId,
                hostId: userId,
                status: "invited",
                $or: [
                    { inviteExpiresAt: { $lte: new Date() } },
                    { inviteExpiresAt: null, expiresAt: { $lte: new Date() } },
                ],
            },
            {
                $set: {
                    status: "waiting",
                    inviteeId: null,
                    inviteExpiresAt: null,
                    expiresAt: new Date(Date.now() + ROOM_TTL_MS),
                },
            },
            { new: false }
        );
        if (expiredInvite) {
            await Message.updateOne(
                { _id: expiredInvite.inviteMessageId },
                { $set: { "meta.status": "expired" } }
            );
            await Conversation.updateOne(
                {
                    _id: expiredInvite.conversationId,
                    "lastMessage._id": expiredInvite.inviteMessageId?.toString(),
                },
                { $set: { "lastMessage.meta.status": "expired" } }
            );
            emitInviteStatus(expiredInvite, "expired");
            await emitCaroRoomState(roomId, expiredInvite);
        }

        const availableRoom = await CaroRoom.findOne({
            _id: roomId,
            hostId: userId,
            status: "waiting",
            inviteeId: null,
            expiresAt: { $gt: new Date() },
        }).select("_id");
        if (!availableRoom) {
            return res.status(409).json({ message: "Phòng đã có người được mời hoặc không còn hoạt động." });
        }

        const conversation = await getOrCreateDirectConversation(userId, friendId);
        reservedRoom = await CaroRoom.findOneAndUpdate(
            {
                _id: roomId,
                hostId: userId,
                status: "waiting",
                inviteeId: null,
                expiresAt: { $gt: new Date() },
            },
            {
                $set: {
                    status: "invited",
                    inviteeId: friendId,
                    conversationId: conversation._id,
                    inviteExpiresAt: new Date(Date.now() + INVITE_TTL_MS),
                    expiresAt: new Date(Date.now() + ROOM_TTL_MS),
                },
            },
            { new: true }
        );

        if (!reservedRoom) {
            return res.status(409).json({ message: "Phòng đã có người được mời hoặc không còn hoạt động." });
        }

        const invitee = await User.findById(friendId).select("displayName").lean();
        message = await Message.create({
            conversationId: conversation._id,
            senderId: userId,
            content: "",
            type: "system",
            meta: {
                action: "caro_invite",
                game: "caro",
                roomId: reservedRoom._id.toString(),
                status: "pending",
                expiresAt: reservedRoom.inviteExpiresAt,
                inviteeName: invitee?.displayName || "",
            },
        });

        reservedRoom.inviteMessageId = message._id;
        await reservedRoom.save();
        await applyNewMessage(conversation, message, userId);
        await message.populate("senderId", "displayName avatarUrl");
        emitNewMessage(conversation, message);

        const room = serializeRoom(await populateRoom(CaroRoom.findById(reservedRoom._id)));
        await emitCaroRoomState(reservedRoom._id.toString(), reservedRoom);
        return res.status(201).json({ room, message });
    } catch (error) {
        if (reservedRoom) {
            await CaroRoom.updateOne(
                { _id: reservedRoom._id, status: "invited", inviteeId: req.body.friendId },
                {
                    $set: {
                        status: "waiting",
                        inviteeId: null,
                        conversationId: null,
                        inviteMessageId: null,
                        inviteExpiresAt: null,
                    },
                }
            ).catch((cleanupError) => {
                console.error("Không thể khôi phục phòng caro sau lỗi mời:", cleanupError);
            });
        }
        if (message) {
            await Message.updateOne(
                { _id: message._id },
                { $set: { "meta.status": "cancelled" } }
            ).catch((cleanupError) => {
                console.error("Không thể cập nhật lời mời caro lỗi:", cleanupError);
            });
        }
        console.error("Lỗi mời bạn vào phòng caro:", error);
        return res.status(500).json({ message: "Không thể gửi lời mời chơi." });
    }
};

export const createCaroInvite = async (req, res) => {
    let room;
    let message;

    try {
        const { friendId } = req.body;
        const userId = req.user._id;

        if (!mongoose.isValidObjectId(friendId) || friendId.toString() === userId.toString()) {
            return res.status(400).json({ message: "Người bạn được mời không hợp lệ." });
        }
        if (!(await areFriends(userId, friendId))) {
            return res.status(403).json({ message: "Chỉ có thể mời bạn bè chơi." });
        }
        if (await areUsersBlocked(userId, friendId)) {
            return res.status(403).json({ message: "Không thể mời người dùng này." });
        }

        const conversation = await getOrCreateDirectConversation(userId, friendId);
        const inviteExpiresAt = new Date(Date.now() + INVITE_TTL_MS);

        room = await CaroRoom.create({
            hostId: userId,
            inviteeId: friendId,
            conversationId: conversation._id,
            roomCode: await createRoomCode(),
            status: "invited",
            inviteExpiresAt,
            expiresAt: new Date(Date.now() + ROOM_TTL_MS),
        });
        const invitee = await User.findById(friendId).select("displayName").lean();

        message = await Message.create({
            conversationId: conversation._id,
            senderId: userId,
            content: "",
            type: "system",
            meta: {
                action: "caro_invite",
                game: "caro",
                roomId: room._id.toString(),
                status: "pending",
                expiresAt: inviteExpiresAt,
                inviteeName: invitee?.displayName || "",
            },
        });

        room.inviteMessageId = message._id;
        await room.save();

        await applyNewMessage(conversation, message, userId);
        await message.populate("senderId", "displayName avatarUrl");
        emitNewMessage(conversation, message);

        return res.status(201).json({
            room: serializeRoom(await populateRoom(CaroRoom.findById(room._id))),
            message,
        });
    } catch (error) {
        if (room) {
            await CaroRoom.updateOne(
                { _id: room._id, status: "invited" },
                { $set: { status: "cancelled" } }
            ).catch((cleanupError) => {
                console.error("Không thể hủy phòng caro tạo lỗi:", cleanupError);
            });
            if (message) {
                await Message.updateOne(
                    { _id: message._id },
                    { $set: { "meta.status": "cancelled" } }
                ).catch((cleanupError) => {
                    console.error("Không thể cập nhật lời mời caro lỗi:", cleanupError);
                });
            }
        }
        console.error("Lỗi tạo lời mời chơi caro:", error);
        return res.status(500).json({ message: "Không thể tạo lời mời chơi." });
    }
};

export const respondToCaroInvite = async (req, res) => {
    try {
        const { roomId } = req.params;
        const { response } = req.body;
        const userId = req.user._id;

        if (!mongoose.isValidObjectId(roomId) || !["accept", "decline"].includes(response)) {
            return res.status(400).json({ message: "Yêu cầu lời mời không hợp lệ." });
        }

        const room = await CaroRoom.findById(roomId);
        if (!room) return res.status(404).json({ message: "Không tìm thấy phòng chơi." });
        if (!room.inviteeId || room.inviteeId.toString() !== userId.toString()) {
            return res.status(403).json({ message: "Lời mời này không dành cho bạn." });
        }
        if (response === "accept" && (
            !(await areFriends(room.hostId, userId)) ||
            await areUsersBlocked(room.hostId, userId)
        )) {
            return res.status(403).json({ message: "Không thể tham gia ván chơi với người dùng này." });
        }
        if (room.status !== "invited") {
            return res.status(409).json({ message: "Lời mời này không còn hiệu lực." });
        }

        const inviteExpiresAt = room.inviteExpiresAt || room.expiresAt;
        if (inviteExpiresAt <= new Date()) {
            await CaroRoom.updateOne(
                { _id: roomId, status: "invited", inviteeId: userId },
                {
                    $set: {
                        status: "waiting",
                        inviteeId: null,
                        inviteExpiresAt: null,
                        expiresAt: new Date(Date.now() + ROOM_TTL_MS),
                    },
                }
            );
            await Message.updateOne(
                { _id: room.inviteMessageId },
                { $set: { "meta.status": "expired" } }
            );
            await Conversation.updateOne(
                { _id: room.conversationId, "lastMessage._id": room.inviteMessageId.toString() },
                { $set: { "lastMessage.meta.status": "expired" } }
            );
            emitInviteStatus(room, "expired");
            const refreshedRoom = await populateRoom(CaroRoom.findById(roomId));
            await emitCaroRoomState(roomId, refreshedRoom);
            return res.status(410).json({ message: "Lời mời chơi đã hết hạn." });
        }

        const now = new Date();
        const status = response === "accept" ? "accepted" : "declined";
        const filter = {
            _id: roomId,
            inviteeId: userId,
            status: "invited",
            ...(room.inviteExpiresAt
                ? { inviteExpiresAt: { $gt: now } }
                : { expiresAt: { $gt: now } }),
        };

        const updatedRoom = await populateRoom(
            CaroRoom.findOneAndUpdate(
                filter,
                {
                    $set: {
                        status: "waiting",
                        inviteeId: response === "accept" ? userId : null,
                        inviteExpiresAt: null,
                        expiresAt: new Date(Date.now() + ROOM_TTL_MS),
                        ...(response === "accept" ? { turn: "X", startsAt: null } : {}),
                    },
                },
                { new: true }
            )
        );

        if (!updatedRoom) {
            return res.status(409).json({ message: "Lời mời vừa được xử lý hoặc đã hết hạn." });
        }

        await Message.updateOne({ _id: room.inviteMessageId }, { $set: { "meta.status": status } });
        await Conversation.updateOne(
            {
                _id: room.conversationId,
                "lastMessage._id": room.inviteMessageId.toString(),
            },
            { $set: { "lastMessage.meta.status": status } }
        );

        emitInviteStatus(room, status);
        const serializedRoom = serializeRoom(updatedRoom);
        if (response === "accept") {
            const io = getIO();
            await emitCaroRoomState(updatedRoom._id.toString(), updatedRoom);
            [updatedRoom.hostId._id, updatedRoom.inviteeId._id].forEach((id) =>
                io.to(id.toString()).emit("caro:room_ready", serializedRoom)
            );
        } else {
            const refreshedRoom = await populateRoom(CaroRoom.findById(roomId));
            await emitCaroRoomState(roomId, refreshedRoom);
        }

        return res.status(200).json({
            status,
            room: response === "accept" ? serializedRoom : undefined,
        });
    } catch (error) {
        console.error("Lỗi phản hồi lời mời chơi caro:", error);
        return res.status(500).json({ message: "Không thể xử lý lời mời chơi." });
    }
};

export const getCaroRoom = async (req, res) => {
    try {
        const { roomId } = req.params;
        if (!mongoose.isValidObjectId(roomId)) {
            return res.status(400).json({ message: "Phòng chơi không hợp lệ." });
        }

        const room = await populateRoom(CaroRoom.findById(roomId));
        if (!room) return res.status(404).json({ message: "Không tìm thấy phòng chơi." });

        const userId = req.user._id.toString();
        const isHost = room.hostId._id.toString() === userId;
        const isPlayer = [room.hostId._id, room.inviteeId?._id]
            .filter(Boolean)
            .some((participantId) => participantId.toString() === userId);
        if (!isPlayer) {
            return res.status(403).json({ message: "Bạn không thuộc phòng chơi này." });
        }
        if (!["waiting", "invited", "playing", "finished"].includes(room.status)) {
            return res.status(409).json({ message: "Phòng chơi chưa bắt đầu hoặc đã đóng." });
        }
        if (room.status === "invited" && !isHost) {
            return res.status(409).json({ message: "Hãy chấp nhận lời mời trước khi vào phòng." });
        }

        return res.status(200).json({ room: serializeRoom(room) });
    } catch (error) {
        console.error("Lỗi tải phòng caro:", error);
        return res.status(500).json({ message: "Không thể tải phòng chơi." });
    }
};

export const leaveCaroRoom = async (req, res) => {
    try {
        const { roomId } = req.params;
        if (!mongoose.isValidObjectId(roomId)) {
            return res.status(400).json({ message: "Phòng chơi không hợp lệ." });
        }

        const room = await CaroRoom.findById(roomId);
        if (!room) return res.status(404).json({ message: "Không tìm thấy phòng chơi." });
        const userId = req.user._id.toString();
        const isHost = room.hostId.toString() === userId;
        const isInvitee = room.inviteeId?.toString() === userId;
        if (!isHost && !isInvitee) {
            return res.status(403).json({ message: "Bạn không thuộc phòng chơi này." });
        }

        if (room.matchType === "random" && room.status === "waiting" && room.vacantMark) {
            room.status = "cancelled";
            room.turnDeadlineAt = null;
            room.expiresAt = new Date(Date.now() + 5 * 60 * 1000);
            await room.save();
            await emitCaroRoomState(roomId, await populateRoom(CaroRoom.findById(roomId)));
            getIO().to(roomId).emit("caro:room_cancelled", serializeRoom(await populateRoom(CaroRoom.findById(roomId))));
        } else if (room.status === "waiting" || room.status === "invited") {
            const previousInviteeId = room.inviteeId;
            if (!room.roomCode) room.roomCode = await createRoomCode();
            if (isHost) {
                room.status = "cancelled";
                room.expiresAt = new Date(Date.now() + 5 * 60 * 1000);
            } else {
                room.status = "waiting";
                room.inviteeId = null;
                room.inviteExpiresAt = null;
                room.expiresAt = new Date(Date.now() + ROOM_TTL_MS);
            }
            await room.save();

            if (room.inviteMessageId) {
                await Message.updateOne(
                    { _id: room.inviteMessageId },
                    { $set: { "meta.status": "cancelled" } }
                );
                await Conversation.updateOne(
                    {
                        _id: room.conversationId,
                        "lastMessage._id": room.inviteMessageId.toString(),
                    },
                    { $set: { "lastMessage.meta.status": "cancelled" } }
                );
                emitInviteStatus({
                    _id: room._id,
                    hostId: room.hostId,
                    inviteeId: previousInviteeId,
                    conversationId: room.conversationId,
                }, "cancelled");
            }

            const refreshedRoom = await populateRoom(CaroRoom.findById(roomId));
            const payload = serializeRoom(refreshedRoom);
            await emitCaroRoomState(roomId, refreshedRoom);
            if (isHost && refreshedRoom.inviteeId?._id) {
                getIO().to(refreshedRoom.inviteeId._id.toString()).emit("caro:room_cancelled", payload);
            }
        } else if (room.matchType === "random" && ["playing", "finished"].includes(room.status)) {
            room.status = "waiting";
            room.vacantMark = isHost ? "X" : "O";
            room.leftPlayerName = req.user.displayName || null;
            room.turnDeadlineAt = null;
            room.startsAt = null;
            room.board = Array(225).fill(null);
            room.turn = "X";
            room.winnerId = null;
            room.isDraw = false;
            room.moveCount = 0;
            room.finishedAt = null;
            room.rematchHostRequested = false;
            room.rematchInviteeRequested = false;
            room.expiresAt = new Date(Date.now() + ROOM_TTL_MS);
            await room.save();

            const refreshedRoom = await populateRoom(CaroRoom.findById(roomId));
            await emitCaroRoomState(roomId, refreshedRoom);
            getIO().to(roomId).emit("caro:random_opponent_left", {
                roomId,
                leftPlayerName: req.user.displayName || null,
            });
        } else if (["playing", "finished"].includes(room.status)) {
            room.status = "cancelled";
            room.turnDeadlineAt = null;
            room.expiresAt = new Date(Date.now() + 5 * 60 * 1000);
            await room.save();

            const refreshedRoom = await populateRoom(CaroRoom.findById(roomId));
            await emitCaroRoomState(roomId, refreshedRoom);
            getIO().to(roomId).emit("caro:room_cancelled", serializeRoom(refreshedRoom));
        }

        return res.status(200).json({ status: room.status });
    } catch (error) {
        console.error("Lỗi rời phòng caro:", error);
        return res.status(500).json({ message: "Không thể rời phòng chơi." });
    }
};
