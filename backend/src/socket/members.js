import Conversation from "../models/Conversation.js";
import { memberCache, MEMBER_TTL } from "./state.js";

export const getMembers = async (conversationId) => {
    const hit = memberCache.get(conversationId);
    if (hit && Date.now() - hit.at < MEMBER_TTL) return hit.members;

    const conversation = await Conversation.findById(conversationId)
        .select("participants")
        .lean();
    if (!conversation) return null;

    const members = conversation.participants.map((participant) => ({
        id: participant.userId.toString(),
        status: participant.status || "accepted",
    }));
    memberCache.set(conversationId, { at: Date.now(), members });
    return members;
};

export const invalidateMembers = (conversationId) => {
    memberCache.delete(conversationId.toString());
};
