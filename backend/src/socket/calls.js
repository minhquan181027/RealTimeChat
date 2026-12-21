import mongoose from "mongoose";
import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import { areUsersBlocked } from "../middlewares/friendMiddleware.js";
import { getIO } from "./io.js";
import { activeCalls, CALL_RING_TIMEOUT_MS } from "./state.js";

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
            getIO().to(participant.userId.toString()).emit("new_message", message);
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
        getIO().to(recipientId).emit(status === "missed" ? "call_timeout" : "call_ended", payload);
    });

    try {
        await saveCallHistory(call, status);
    } catch (error) {
        console.error(`Không thể lưu lịch sử cuộc gọi ${callId}:`, error);
    }
};

export const registerCallHandlers = (socket, user) => {
    const userId = user._id.toString();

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
                    getIO().to(targetId).emit("call_timeout", payload);
                });
                activeCall.timeout = null;
            }, CALL_RING_TIMEOUT_MS);
            activeCalls.set(callId, call);

            const caller = {
                _id: user._id.toString(),
                displayName: user.displayName,
                avatarUrl: user.avatarUrl,
            };
            normalizedTargets.forEach((targetId) => {
                getIO().to(targetId).emit("incoming_call", {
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
            getIO().to(call.callerId.toString()).emit("call_accepted", payload);
            getIO().to(userId).emit("call_accepted", payload);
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
        const payload = { callId, roomName: call.roomName };
        getIO().to(call.callerId.toString()).emit("call_accepted", payload);
        getIO().to(userId).emit("call_accepted", payload);
        call.targetUserIds
            .filter((targetId) => targetId !== userId)
            .forEach((targetId) => {
                getIO().to(targetId).emit("call_ended", {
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
};
