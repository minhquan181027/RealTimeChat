// src/stores/useSocketStore.js
import { create } from 'zustand';
import { io } from 'socket.io-client';
import { useAuthStore } from './useAuthStore';
import { useChatStore } from './useChatStore';
import { useFriendStore } from './useFriendStore';
import { useCallStore } from './useCallStore';
import { toast } from "sonner";
import i18n from "@/i18n";

const baseURL = import.meta.env.VITE_SOCKET_URL;

export const useSocketStore = create((set, get) => ({
    socket: null,
    onlineUsers: [], // Lưu danh sách ID những người đang online

    connectSocket: () => {
        const accessToken = useAuthStore.getState().accessToken;

        if (!accessToken) {
            console.warn('Chưa có accessToken, không thể kết nối socket');
            return;
        }

        const existingSocket = get().socket;
        if (existingSocket?.connected) return;

        if (existingSocket) existingSocket.disconnect();

        const socket = io(baseURL, {
            auth: { token: accessToken },
            transports: ['websocket'],
            autoConnect: true,
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
        });

        set({ socket });

        socket.on("connect", () => {
            console.log("🟢 Đã kết nối với socket:", socket.id);
        });

        socket.on("connect_error", (error) => {
            console.error("Socket connection error:", error.message);
        });

        // 🆕 1. Lấy danh sách online ban đầu (Backend gửi ngay khi vừa kết nối)
        // Backend cần gửi: socket.emit("online-users", getOnlineUsers());
        socket.on("online-users", (userIds) => {
            set({ onlineUsers: userIds });
        });

        socket.on("user_online", (userId) => {
            set((state) => {
                // Nếu đã có trong mảng thì bỏ qua, tránh trùng lặp
                if (state.onlineUsers.includes(userId)) return state;
                return { onlineUsers: [...state.onlineUsers, userId] };
            });
        });

        socket.on("user_offline", (data) => {

            const offlineUserId = typeof data === "string" ? data : data.userId;
            const lastActive = typeof data === "object" ? data.lastActiveAt : new Date();

            set((state) => ({
                onlineUsers: state.onlineUsers.filter((id) => id !== offlineUserId)
            }));


            useChatStore.getState().updateUserLastActiveAt(offlineUserId, lastActive);
        });

        socket.on("conversation_seen", (data) => {
            useChatStore.getState().updateConversationSeen(data.conversationId, data.seenBy);
        });

        socket.on("conversation_removed", ({ conversationId }) => {
            useChatStore.getState().removeConversation(conversationId);
        });
        socket.on("typing", (data) => {
            useChatStore.getState().setTyping(data);
        });

        socket.on("caro:invite_updated", ({ roomId, status }) => {
            useChatStore.getState().updateCaroInviteStatus(roomId, status);
        });

        socket.on("message_translated", (data) => {
            useChatStore.getState().applyTranslation(data);
        });

        socket.on("message_reaction", (data) => {
            useChatStore.getState().applyReaction(data);
        });

        socket.on("message_recalled", (data) => {
            useChatStore.getState().applyRecall(data);
        });

        socket.on("friend_request_new", () => {
            useFriendStore.getState().fetchRequests();
        });
        socket.on("friend_requests_updated", () => {
            useFriendStore.getState().fetchRequests();
        });

        socket.on("friend_accepted", () => {
            useFriendStore.getState().fetchFriends();
            useFriendStore.getState().fetchRequests();
        });

        socket.on("friend_removed", ({ userId }) => {
            useFriendStore.getState().dropFriend(userId);
        });
        socket.on("block_status_changed", ({ userId }) => {
            useFriendStore.getState().fetchBlockStatus(userId);
        });

        socket.on("conversation_new", () => {
            useChatStore.getState().fetchConversations();
        });

        socket.on("conversation_status", ({ conversationId, status }) => {
            useChatStore.getState()._setMyStatus(conversationId, status);
        });

        socket.on("conversation_theme", ({ conversationId, themeId }) => {
            useChatStore.getState().applyConversationTheme({ conversationId, themeId });
        });

        socket.on("disconnect", () => {
            console.log("🔴 Mất kết nối socket");
            set({ onlineUsers: [] });
        });

        socket.on("new_message", (message) => {
            // Gọi hàm trong ChatStore để cập nhật UI
            useChatStore.getState().receiveMessage(message);

            // (Tùy chọn) Phát âm thanh thông báo nếu không phải là tin của mình
            const currentUser = useAuthStore.getState().user;
            if (message.senderId._id !== currentUser._id) {
                new Audio('/notification.mp3').play().catch(() => { });
            }
        });

        socket.on("incoming_call", (data) => {
            useCallStore.getState().receiveIncomingCall(data);
        });

        socket.on("call_accepted", ({ callId }) => {
            if (useCallStore.getState().callState?.callId === callId) {
                useCallStore.getState().acceptCall();
            }
        });

        socket.on("call_ended", ({ callId }) => {
            useCallStore.getState().endCall(callId);
        });

        socket.on("call_timeout", ({ callId }) => {
            useCallStore.getState().endCall(callId);
        });

        socket.on("call_failed", ({ callId }) => {
            const callState = useCallStore.getState().callState;
            if (callId && callState?.callId === callId) {
                useCallStore.getState().endCall(callId);
                toast.error(i18n.t("call.failed"));
            }
        });

    },

    updateSocketToken: (newToken) => {
        const socket = get().socket;

        if (!socket) return;

        socket.auth = {
            token: newToken,
        };

        if (socket.connected) {
            socket.disconnect();
            socket.connect();
        }
    },

    disconnectSocket: () => {
        const socket = get().socket;
        if (socket) {
            socket.removeAllListeners();
            socket.disconnect();
        }
        set({ socket: null, onlineUsers: [] });
    },
}));