import { Server } from "socket.io";
import User from "../models/User.js";
import { socketAuthMiddleWare } from "../middlewares/socketMiddleware.js";
import { setIO } from "./io.js";
import { registerCallHandlers } from "./calls.js";
import { registerTypingHandler } from "./typing.js";
import { registerCaroHandlers } from "./caro.js";
import { onlineUsers } from "./state.js";

export { emitCaroRoomState } from "./caro.js";
export { invalidateMembers } from "./members.js";
export { getIO } from "./io.js";

export const initSocket = (httpServer) => {
    const io = new Server(httpServer, {
        cors: {
            origin: [
                "http://localhost:5173",
                "https://localhost:5173",
                "http://192.168.1.154:5173",
                "https://192.168.1.154:5173",
                process.env.CLIENT_URL,
            ],
            credentials: true,
            methods: ["GET", "POST"],
        },
    });
    setIO(io);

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

        registerCallHandlers(socket, user);
        registerTypingHandler(socket, user);
        registerCaroHandlers(socket, user);

        socket.on("disconnect", async () => {
            const userSockets = onlineUsers.get(userId);
            if (!userSockets) return;

            userSockets.delete(socket.id);
            if (userSockets.size > 0) return;

            onlineUsers.delete(userId);
            const lastActiveAt = new Date();
            await User.findByIdAndUpdate(userId, { lastActiveAt });
            io.emit("user_offline", { userId, lastActiveAt });
        });
    });

    return io;
};

export const getOnlineUsers = () => Array.from(onlineUsers.keys());
