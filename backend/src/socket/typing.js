import mongoose from "mongoose";
import { getIO } from "./io.js";
import { getMembers } from "./members.js";

export const registerTypingHandler = (socket, user) => {
    const userId = user._id.toString();

    socket.on("typing", async ({ conversationId, isTyping }) => {
        try {
            if (!mongoose.isValidObjectId(conversationId)) return;

            const members = await getMembers(conversationId);
            const me = members?.find((member) => member.id === userId);
            if (!me || me.status !== "accepted") return;

            members.forEach((member) => {
                if (member.id === userId || member.status !== "accepted") return;
                getIO().to(member.id).emit("typing", {
                    conversationId,
                    userId,
                    displayName: user.displayName,
                    avatarUrl: user.avatarUrl,
                    isTyping: !!isTyping,
                });
            });
        } catch (error) {
            console.error("Lỗi typing:", error);
        }
    });
};
