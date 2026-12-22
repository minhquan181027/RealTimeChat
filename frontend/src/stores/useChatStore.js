// src/stores/useChatStore.js
import { chatService } from '@/services/chatService';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useAuthStore } from './useAuthStore';
import { toast } from "sonner";
import i18n from "@/i18n";

const typingTimers = {};

export const useChatStore = create(
    persist(
        (set, get) => ({
            conversations: [],
            messages: {},      // { conversationId: [msg1, msg2] }
            cursors: {},       // { conversationId: cursor }
            activeConversationId: null,
            conLoading: false,
            messageLoading: false,
            sending: {},       // { conversationId: boolean }
            typing: {},

            // ==================== ACTIVE ====================
            setActiveConversationId: (id) => set({ activeConversationId: id }),

            // ==================== RESET ====================
            reset: () => {
                set({
                    conversations: [],
                    messages: {},
                    cursors: {},
                    activeConversationId: null,
                    conLoading: false,
                    messageLoading: false,
                    sending: {},
                    typing: {},
                });
            },

            // ==================== FETCH CONVERSATIONS ====================
            fetchConversations: async () => {
                if (get().conLoading) return;

                try {
                    set({ conLoading: true });
                    const { conversations } = await chatService.fetchConversations();
                    set({ conversations, conLoading: false });
                } catch (error) {
                    console.error("Lỗi xảy ra khi fetch Conversation:", error);
                    set({ conLoading: false });
                }
            },

            applyConversationTheme: ({ conversationId, themeId }) => {
                set((state) => ({
                    conversations: state.conversations.map((conversation) =>
                        conversation._id?.toString() === conversationId?.toString()
                            ? { ...conversation, themeId }
                            : conversation
                    ),
                }));
            },

            setConversationTheme: async (conversationId, themeId) => {
                try {
                    const { conversation } = await chatService.setConversationTheme(conversationId, themeId);
                    get().applyConversationTheme({
                        conversationId: conversation._id,
                        themeId: conversation.themeId,
                    });
                    return true;
                } catch (error) {
                    toast.error(error.response?.data?.message || i18n.t("theme.updateFailed"));
                    return false;
                }
            },

            // ==================== FETCH MESSAGES ====================
            fetchMessages: async (conversationId, cursor = null) => {
                if (!cursor && get().cursors[conversationId] !== undefined) return;

                try {
                    set({ messageLoading: true });
                    const { messages, nextCursor } =
                        await chatService.fetchMessages(conversationId, cursor);

                    set((state) => ({
                        messages: cursor
                            ? {
                                ...state.messages,
                                [conversationId]: [
                                    ...messages,
                                    ...(state.messages[conversationId] || []),
                                ],
                            }
                            : {
                                ...state.messages,
                                [conversationId]: messages,
                            },
                        cursors: {
                            ...state.cursors,
                            [conversationId]: nextCursor ?? null,
                        },
                        messageLoading: false,
                    }));
                } catch (error) {
                    console.error("Lỗi xảy ra khi fetch Messages:", error);
                    set({ messageLoading: false });
                }
            },
            // ========================TRANSLATION============================
            applyTranslation: ({ conversationId, messageId, lang, text, sourceLang }) => {
                set((s) => {
                    const list = s.messages[conversationId];
                    if (!list) return s;
                    return {
                        messages: {
                            ...s.messages,
                            [conversationId]: list.map((m) =>
                                m._id?.toString() === messageId
                                    ? { ...m, sourceLang, translations: { ...(m.translations || {}), [lang]: text } }
                                    : m
                            ),
                        },
                    };
                });
            },
            applyReaction: ({ conversationId, messageId, reactions }) => {
                set((s) => ({
                    messages: {
                        ...s.messages,
                        [conversationId]: (s.messages[conversationId] || []).map((m) =>
                            m._id?.toString() === messageId ? { ...m, reactions } : m
                        ),
                    },
                }));
            },
            applyRecall: ({ conversationId, messageId, recalledAt }) => {
                set((s) => {
                    const conversations = s.conversations.map((c) =>
                        c._id?.toString() === conversationId && c.lastMessage?._id?.toString() === messageId
                            ? {
                                ...c,
                                lastMessage: { ...c.lastMessage, content: i18n.t("chatWindow.recalled"), recalledAt },
                            }
                            : c
                    );
                    return {
                        conversations,
                        messages: {
                            ...s.messages,
                            [conversationId]: (s.messages[conversationId] || []).map((m) =>
                                m._id?.toString() === messageId
                                    ? { ...m, recalledAt, imgURL: undefined, audioURL: undefined, gifProvider: undefined, gifId: undefined }
                                    : m
                            ),
                        },
                    };
                });
            },
            recallMessage: async (messageId) => {
                const normalizedId = messageId?.toString();
                if (!normalizedId || normalizedId.startsWith("temp-")) return false;
                try {
                    const message = await chatService.recallMessage(messageId);
                    get().applyRecall({
                        conversationId: message.conversationId.toString(),
                        messageId: message._id.toString(),
                        recalledAt: message.recalledAt,
                    });
                    return true;
                } catch (error) {
                    toast.error(error.response?.data?.message || i18n.t("chatWindow.recallFailed"));
                    return false;
                }
            },
            reactToMessage: async (messageId, emoji) => {
                try {
                    await chatService.reactToMessage(messageId, emoji);
                    return true;
                } catch (error) {
                    toast.error(error.response?.data?.message || i18n.t("chatWindow.reactionFailed"));
                    return false;
                }
            },
            translateMessage: async (messageId) => {
                try {
                    return await chatService.translateMessage(messageId);
                } catch (error) {
                    toast.error(error.response?.data?.message || i18n.t("chatWindow.translateFailed"));
                    return null;
                }
            },
            // ==================== HELPERS (private) ====================
            _replaceMessage: (conversationId, tempId, realMsg) => {
                set((s) => {
                    const currentMessages = s.messages[conversationId] || [];
                    const isExist = currentMessages.some((m) => m._id?.toString() === realMsg._id?.toString());

                    return {
                        messages: {
                            ...s.messages,
                            [conversationId]: isExist
                                ? currentMessages.filter((m) => m._id?.toString() !== tempId?.toString())
                                : currentMessages.map((m) => (m._id?.toString() === tempId?.toString() ? realMsg : m)),
                        },
                    };
                });
            },



            _setMyStatus: (conversationId, status) => {
                set((s) => {
                    const target = s.conversations.find(
                        (c) => c._id?.toString() === conversationId?.toString()
                    );
                    if (!target || target.myStatus === status) return s;
                    return {
                        conversations:
                            status === "declined"
                                ? s.conversations.filter((c) => c !== target)
                                : s.conversations.map((c) => (c === target ? { ...c, myStatus: status } : c)),
                    };
                });
            },

            _bumpConversation: (conversationId, message, senderUserId) => {
                set((s) => {
                    const updated = s.conversations.map((c) => {
                        if (c._id?.toString() !== conversationId?.toString()) return c;
                        return {
                            ...c,
                            lastMessageAt: message.createdAt,
                            lastMessage: {
                                _id: message._id,
                                content: message.content,
                                meta: message.meta,
                                type: message.type,
                                senderId: senderUserId,
                                createdAt: message.createdAt,
                            },
                            // Gửi tin mới -> Chỉ người gửi đã xem
                            seenBy: [senderUserId?.toString()],
                        };
                    });
                    updated.sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));
                    return { conversations: updated };
                });
            },

            updateUserLastActiveAt: (userId, lastActiveAt) => {
                set((state) => ({
                    conversations: state.conversations.map((c) => ({
                        ...c,
                        participants: c.participants.map((p) => {
                            const pId = p._id || p.userId?._id;
                            if (pId?.toString() === userId?.toString()) {
                                return { ...p, lastActiveAt };
                            }
                            return p;
                        })
                    }))
                }));
            },

            _syncConversationLastMessage: (conversationId) => {
                const list = get().messages[conversationId] || [];
                const realList = list.filter((m) => !m._pending && !m._failed);
                const last = realList[realList.length - 1];
                if (!last) return;
                const senderId = last.senderId?._id ?? last.senderId;
                get()._bumpConversation(conversationId, last, senderId);
            },

            // ==================== START DIRECT CHAT (chat nháp -> tin đầu tiên) ====================
            startDirectChat: async ({ recipientId, content, audioFile, audioDuration, gifProvider, gifId }) => {
                const trimmed = content?.trim() ?? "";
                if (!recipientId || (!trimmed && !gifId && !audioFile)) return null;
                if (get().sending["draft"]) return null;

                set((s) => ({ sending: { ...s.sending, draft: true } }));
                let uploadedAudioURL;
                try {
                    uploadedAudioURL = audioFile ? await chatService.uploadAudio(audioFile) : undefined;
                    const msg = await chatService.sendFirstMessage({
                        recipientId,
                        content: trimmed,
                        audioURL: uploadedAudioURL,
                        audioDuration,
                        gifProvider,
                        gifId,
                    });
                    await get().fetchConversations();
                    return msg.conversationId?.toString() ?? null;
                } catch (err) {
                    console.error("Gửi tin đầu tiên thất bại:", err);
                    if (audioFile) {
                        if (uploadedAudioURL) {
                            try {
                                await chatService.cleanupUploadedMedia(uploadedAudioURL, "audio");
                            } catch (cleanupError) {
                                if (cleanupError.response?.status !== 409) {
                                    console.error("Không thể dọn ghi âm upload thất bại:", cleanupError);
                                    toast.error(i18n.t("chatWindow.mediaCleanupFailed"));
                                }
                            }
                        }
                        toast.error(err.response?.data?.message || i18n.t("chatWindow.audioSendFailed"));
                    }
                    return null;
                } finally {
                    set((s) => ({ sending: { ...s.sending, draft: false } }));
                }
            },

            setTyping: ({ conversationId, userId, displayName, avatarUrl, isTyping }) => {
                const key = `${conversationId}:${userId}`;
                clearTimeout(typingTimers[key]);

                set((s) => {
                    const cur = { ...(s.typing[conversationId] || {}) };
                    if (isTyping) cur[userId] = { displayName, avatarUrl };
                    else delete cur[userId];
                    return { typing: { ...s.typing, [conversationId]: cur } };
                });

                // Phòng khi mất sự kiện "dừng": tự tắt sau 5 giây
                if (isTyping) {
                    typingTimers[key] = setTimeout(
                        () => get().setTyping({ conversationId, userId, isTyping: false }),
                        5000
                    );
                }
            },

            // ==================== SEND MESSAGE ====================
            sendMessage: async ({ conversationId, type, content, imgURL, gifProvider, gifId, senderUser }) => {
                if (!conversationId || !senderUser) return;
                const trimmed = content?.trim() ?? "";
                if (!trimmed && !imgURL && !gifId) return;
                if (get().sending[conversationId]) return;

                const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                const tempMsg = {
                    _id: tempId,
                    conversationId,
                    senderId: senderUser,
                    content: trimmed,
                    imgURL: imgURL ?? null,
                    gifProvider: gifProvider ?? null,
                    gifId: gifId ?? null,
                    type: gifId ? "gif" : imgURL ? "image" : "text",
                    createdAt: new Date().toISOString(),
                    _pending: true,
                    _failed: false,
                };

                // 1) Optimistic UI
                set((s) => ({
                    messages: {
                        ...s.messages,
                        [conversationId]: [...(s.messages[conversationId] || []), tempMsg],
                    },
                    sending: { ...s.sending, [conversationId]: true },
                }));
                get()._bumpConversation(conversationId, tempMsg, senderUser._id);
                get()._setMyStatus(conversationId, "accepted"); // trả lời -> lên chính thức

                // 2) Gọi API
                try {
                    const realMsg = await chatService.sendMessage({
                        conversationId,
                        type,
                        content: trimmed,
                        imgURL,
                        gifProvider,
                        gifId,
                    });
                    const merged = { ...realMsg, senderId: senderUser, _pending: false, _failed: false };

                    // Chỉ thay thế tin nhắn, không gọi lại _bumpConversation để tránh đè mất seenBy từ Socket
                    get()._replaceMessage(conversationId, tempId, merged);
                } catch (err) {
                    console.error("Gửi tin nhắn thất bại:", err);
                    set((s) => ({
                        messages: {
                            ...s.messages,
                            [conversationId]: (s.messages[conversationId] || []).map((m) =>
                                m._id === tempId ? { ...m, _pending: false, _failed: true } : m
                            ),
                        },
                    }));
                    get()._syncConversationLastMessage(conversationId);
                } finally {
                    set((s) => ({ sending: { ...s.sending, [conversationId]: false } }));
                }
            },

            // ==================== RECEIVE MESSAGE (REALTIME) ====================
            receiveMessage: (message) => {
                const { conversationId, senderId } = message;
                const currentUser = useAuthStore.getState().user;
                const currentUserId = currentUser?._id?.toString();
                const isMyMessage = senderId?._id?.toString() === currentUserId;
                const activeId = get().activeConversationId?.toString();
                const isChatOpen = activeId === conversationId?.toString();
                get().setTyping({
                    conversationId,
                    userId: senderId?._id?.toString() || senderId?.toString(),
                    isTyping: false,
                });
                // Cuộc trò chuyện mới chưa có trong store (người lạ nhắn lần đầu, bị thêm vào nhóm)
                const exists = get().conversations.some((c) => c._id?.toString() === conversationId?.toString());
                if (!exists) {
                    get().fetchConversations();
                    return;
                }

                set((state) => {
                    const currentMessages = state.messages[conversationId] || [];
                    if (currentMessages.some((m) => m._id?.toString() === message._id?.toString())) return state;

                    const newMessages = {
                        ...state.messages,
                        [conversationId]: [...currentMessages, message],
                    };

                    const updatedConversations = state.conversations.map((c) => {
                        if (c._id?.toString() !== conversationId?.toString()) return c;

                        const currentUnread = c.unreadCounts?.[currentUserId] || 0;
                        const newUnread = (!isMyMessage && !isChatOpen) ? currentUnread + 1 : 0;

                        return {
                            ...c,
                            lastMessageAt: message.createdAt,
                            lastMessage: {
                                _id: message._id,
                                content: message.content,
                                type: message.type,
                                meta: message.meta,
                                senderId: message.senderId,
                                createdAt: message.createdAt,
                            },
                            // Khi có tin nhắn mới, reset seenBy về người gửi
                            seenBy: [senderId?._id?.toString() || senderId?.toString()],
                            unreadCounts: {
                                ...c.unreadCounts,
                                [currentUserId]: newUnread
                            }
                        };
                    }).sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));

                    return { messages: newMessages, conversations: updatedConversations };
                });

                if (isChatOpen && !isMyMessage) {
                    get().markChatAsRead(conversationId);
                }
            },

            updateConversationSeen: (conversationId, seenBy) => {
                set((state) => ({
                    conversations: state.conversations.map((c) =>
                        c._id?.toString() === conversationId?.toString()
                            ? { ...c, seenBy: seenBy.map(id => id.toString()) }
                            : c
                    )
                }));
            },

            updateCaroInviteStatus: (roomId, status) => {
                set((state) => {
                    const messages = Object.fromEntries(
                        Object.entries(state.messages).map(([conversationId, conversationMessages]) => [
                            conversationId,
                            conversationMessages.map((message) =>
                                message.meta?.action === "caro_invite" &&
                                    message.meta.roomId === roomId
                                    ? { ...message, meta: { ...message.meta, status } }
                                    : message
                            ),
                        ])
                    );
                    const conversations = state.conversations.map((conversation) => {
                        const lastMessage = conversation.lastMessage;
                        if (
                            lastMessage?.meta?.action !== "caro_invite" ||
                            lastMessage.meta.roomId !== roomId
                        ) return conversation;

                        return {
                            ...conversation,
                            lastMessage: {
                                ...lastMessage,
                                meta: { ...lastMessage.meta, status },
                            },
                        };
                    });

                    return { messages, conversations };
                });
            },

            markChatAsRead: async (conversationId) => {
                const currentUserId = useAuthStore.getState().user?._id?.toString();
                if (!currentUserId) return;
                const conv = get().conversations.find((c) => c._id?.toString() === conversationId?.toString());
                if (conv?.myStatus === "pending") return; // chưa chấp nhận thì không báo đã xem

                set((state) => ({
                    conversations: state.conversations.map((c) => {
                        if (c._id?.toString() !== conversationId?.toString()) return c;

                        const currentSeen = c.seenBy?.map(id => id.toString()) || [];
                        const newSeenBy = currentSeen.includes(currentUserId)
                            ? currentSeen
                            : [...currentSeen, currentUserId];

                        return {
                            ...c,
                            seenBy: newSeenBy,
                            unreadCounts: { ...c.unreadCounts, [currentUserId]: 0 }
                        };
                    })
                }));

                try {
                    await chatService.markAsRead(conversationId);
                } catch (error) {
                    console.error("Lỗi markAsRead:", error);
                }
            },

            acceptConversation: async (conversationId) => {
                try {
                    await chatService.acceptConversation(conversationId);
                    get()._setMyStatus(conversationId, "accepted");
                    return true;
                } catch (error) {
                    console.error("Lỗi accept:", error);
                    return false;
                }
            },

            declineConversation: async (conversationId) => {
                try {
                    await chatService.declineConversation(conversationId);
                    get()._setMyStatus(conversationId, "declined");
                    return true;
                } catch (error) {
                    console.error("Lỗi decline:", error);
                    return false;
                }
            },

            removeConversation: (conversationId) => {
                set((s) => {
                    const messages = { ...s.messages };
                    const cursors = { ...s.cursors };
                    const typing = { ...s.typing };
                    delete messages[conversationId];
                    delete cursors[conversationId];
                    delete typing[conversationId];
                    return {
                        conversations: s.conversations.filter((c) => c._id?.toString() !== conversationId?.toString()),
                        messages,
                        cursors,
                        typing,
                    };
                });
            },

            leaveGroup: async (conversationId, newAdminId) => {
                try {
                    await chatService.leaveGroup(conversationId, newAdminId);
                    get().removeConversation(conversationId);
                    return true;
                } catch (error) {
                    toast.error(error.response?.data?.message || i18n.t("groupInfo.leaveFailed"));
                    return false;
                }
            },

            removeGroupMember: async (conversationId, memberId) => {
                try {
                    const { conversation } = await chatService.removeGroupMember(conversationId, memberId);
                    set((state) => ({
                        conversations: state.conversations.map((item) =>
                            item._id?.toString() === conversationId?.toString() ? conversation : item
                        ),
                    }));
                    toast.success(i18n.t("groupInfo.memberRemoved"));
                    return true;
                } catch (error) {
                    toast.error(error.response?.data?.message || i18n.t("groupInfo.removeFailed"));
                    return false;
                }
            },

            setGroupDeputyAdmin: async (conversationId, memberId) => {
                try {
                    const { conversation } = await chatService.setGroupDeputyAdmin(conversationId, memberId);
                    set((state) => ({
                        conversations: state.conversations.map((item) =>
                            item._id?.toString() === conversationId?.toString() ? conversation : item
                        ),
                    }));
                    toast.success(i18n.t(memberId ? "groupInfo.deputyAssigned" : "groupInfo.deputyRemoved"));
                    return true;
                } catch (error) {
                    toast.error(error.response?.data?.message || i18n.t("groupInfo.deputyUpdateFailed"));
                    return false;
                }
            },

            // ==================== RETRY FAILED MESSAGE ====================
            retryMessage: async ({ conversationId, tempId, type, senderUser }) => {
                if (!conversationId || !senderUser) return;
                if (get().sending[conversationId]) return;

                const list = get().messages[conversationId] || [];
                const temp = list.find((m) => m._id === tempId);
                if (!temp) return;

                set((s) => ({
                    messages: {
                        ...s.messages,
                        [conversationId]: (s.messages[conversationId] || []).map((m) =>
                            m._id === tempId ? { ...m, _pending: true, _failed: false } : m
                        ),
                    },
                    sending: { ...s.sending, [conversationId]: true },
                }));

                let cleanupURL;
                let cleanupMediaType;
                try {
                    let imgURL = temp.imgURL;
                    let audioURL = temp.uploadedAudioURL;
                    if (temp.type === "image") {
                        cleanupMediaType = "image";
                        imgURL = temp.uploadedImageURL;
                        if (!imgURL) {
                            if (!temp.imageFile) throw new Error("Tệp ảnh không còn khả dụng");
                            imgURL = await chatService.uploadImage(temp.imageFile);
                        }
                        cleanupURL = imgURL;
                    } else if (temp.type === "audio" && !audioURL) {
                        cleanupMediaType = "audio";
                        if (!temp.audioFile) throw new Error("Tệp ghi âm không còn khả dụng");
                        audioURL = await chatService.uploadAudio(temp.audioFile);
                        cleanupURL = audioURL;
                    } else if (temp.type === "audio") {
                        cleanupMediaType = "audio";
                        cleanupURL = audioURL;
                    }
                    const realMsg = await chatService.sendMessage({
                        conversationId,
                        type,
                        content: temp.content,
                        imgURL,
                        audioURL,
                        audioDuration: temp.audioDuration,
                        gifProvider: temp.gifProvider,
                        gifId: temp.gifId,
                    });
                    const merged = { ...realMsg, senderId: senderUser, _pending: false, _failed: false };
                    get()._replaceMessage(conversationId, tempId, merged);
                    get()._bumpConversation(conversationId, merged, senderUser._id);
                    if (temp.audioURL?.startsWith("blob:")) URL.revokeObjectURL(temp.audioURL);
                    if (temp.imgURL?.startsWith("blob:")) URL.revokeObjectURL(temp.imgURL);
                } catch (err) {
                    console.error("Gửi lại tin nhắn thất bại:", err);
                    let retainedUploadURL = cleanupURL;
                    if (cleanupURL && cleanupMediaType) {
                        try {
                            await chatService.cleanupUploadedMedia(cleanupURL, cleanupMediaType);
                            retainedUploadURL = undefined;
                        } catch (cleanupError) {
                            if (cleanupError.response?.status !== 409) {
                                console.error("Không thể dọn media upload thất bại:", cleanupError);
                                toast.error(i18n.t("chatWindow.mediaCleanupFailed"));
                            }
                        }
                    }
                    set((s) => ({
                        messages: {
                            ...s.messages,
                            [conversationId]: (s.messages[conversationId] || []).map((m) =>
                                m._id === tempId
                                    ? {
                                        ...m,
                                        _pending: false,
                                        _failed: true,
                                        uploadedImageURL: cleanupMediaType === "image" ? retainedUploadURL : m.uploadedImageURL,
                                        uploadedAudioURL: cleanupMediaType === "audio" ? retainedUploadURL : m.uploadedAudioURL,
                                    }
                                    : m
                            ),
                        },
                    }));
                    toast.error(err.response?.data?.message || i18n.t(
                        temp.type === "audio" ? "chatWindow.audioSendFailed" : "chatWindow.imageSendFailed"
                    ));
                } finally {
                    set((s) => ({ sending: { ...s.sending, [conversationId]: false } }));
                }
            },

            // ==================== SEND IMAGE MESSAGE ====================
            sendImageMessage: async ({ conversationId, type, file, senderUser }) => {
                if (!conversationId || !senderUser || !file) return;
                if (get().sending[conversationId]) return;

                const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                const localUrl = URL.createObjectURL(file);

                const tempMsg = {
                    _id: tempId,
                    conversationId,
                    senderId: senderUser,
                    content: "",
                    imgURL: localUrl,
                    imageFile: file,
                    type: "image",
                    createdAt: new Date().toISOString(),
                    _pending: true,
                    _failed: false,
                };

                set((s) => ({
                    messages: {
                        ...s.messages,
                        [conversationId]: [...(s.messages[conversationId] || []), tempMsg],
                    },
                    sending: { ...s.sending, [conversationId]: true },
                }));
                get()._bumpConversation(conversationId, tempMsg, senderUser._id);
                get()._setMyStatus(conversationId, "accepted"); // trả lời -> lên chính thức


                let uploadedImageURL;
                try {
                    uploadedImageURL = await chatService.uploadImage(file);
                    set((s) => ({
                        messages: {
                            ...s.messages,
                            [conversationId]: (s.messages[conversationId] || []).map((m) =>
                                m._id === tempId ? { ...m, uploadedImageURL } : m
                            ),
                        },
                    }));

                    const realMsg = await chatService.sendMessage({
                        conversationId,
                        type,
                        content: "",
                        imgURL: uploadedImageURL,
                    });

                    const merged = { ...realMsg, senderId: senderUser, _pending: false, _failed: false };

                    get()._replaceMessage(conversationId, tempId, merged);

                    URL.revokeObjectURL(localUrl);
                } catch (err) {
                    console.error("Gửi ảnh thất bại:", err.response?.data || err);
                    let retainedUploadURL = uploadedImageURL;
                    if (uploadedImageURL) {
                        try {
                            await chatService.cleanupUploadedMedia(uploadedImageURL, "image");
                            retainedUploadURL = undefined;
                        } catch (cleanupError) {
                            if (cleanupError.response?.status !== 409) {
                                console.error("Không thể dọn ảnh upload thất bại:", cleanupError);
                                toast.error(i18n.t("chatWindow.mediaCleanupFailed"));
                            }
                        }
                    }
                    set((s) => ({
                        messages: {
                            ...s.messages,
                            [conversationId]: (s.messages[conversationId] || []).map((m) =>
                                m._id === tempId
                                    ? { ...m, _pending: false, _failed: true, uploadedImageURL: retainedUploadURL }
                                    : m
                            ),
                        },
                    }));
                    toast.error(err.response?.data?.message || i18n.t("chatWindow.imageSendFailed"));
                    get()._syncConversationLastMessage(conversationId);
                } finally {
                    set((s) => ({ sending: { ...s.sending, [conversationId]: false } }));
                }
            },

            sendAudioMessage: async ({ conversationId, type, file, audioDuration, senderUser }) => {
                if (!conversationId || !senderUser || !file) return;
                if (get().sending[conversationId]) return;

                const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                const localUrl = URL.createObjectURL(file);
                const tempMsg = {
                    _id: tempId,
                    conversationId,
                    senderId: senderUser,
                    content: "",
                    audioURL: localUrl,
                    audioFile: file,
                    audioDuration,
                    type: "audio",
                    createdAt: new Date().toISOString(),
                    _pending: true,
                    _failed: false,
                };

                set((s) => ({
                    messages: {
                        ...s.messages,
                        [conversationId]: [...(s.messages[conversationId] || []), tempMsg],
                    },
                    sending: { ...s.sending, [conversationId]: true },
                }));
                get()._bumpConversation(conversationId, tempMsg, senderUser._id);
                get()._setMyStatus(conversationId, "accepted");

                let uploadedAudioURL;
                try {
                    uploadedAudioURL = await chatService.uploadAudio(file);
                    set((s) => ({
                        messages: {
                            ...s.messages,
                            [conversationId]: (s.messages[conversationId] || []).map((m) =>
                                m._id === tempId ? { ...m, uploadedAudioURL } : m
                            ),
                        },
                    }));

                    const realMsg = await chatService.sendMessage({
                        conversationId,
                        type,
                        content: "",
                        audioURL: uploadedAudioURL,
                        audioDuration,
                    });
                    const merged = { ...realMsg, senderId: senderUser, _pending: false, _failed: false };
                    get()._replaceMessage(conversationId, tempId, merged);
                    URL.revokeObjectURL(localUrl);
                } catch (error) {
                    console.error("Gửi ghi âm thất bại:", error.response?.data || error);
                    let retainedUploadURL = uploadedAudioURL;
                    if (uploadedAudioURL) {
                        try {
                            await chatService.cleanupUploadedMedia(uploadedAudioURL, "audio");
                            retainedUploadURL = undefined;
                        } catch (cleanupError) {
                            if (cleanupError.response?.status !== 409) {
                                console.error("Không thể dọn ghi âm upload thất bại:", cleanupError);
                                toast.error(i18n.t("chatWindow.mediaCleanupFailed"));
                            }
                        }
                    }
                    set((s) => ({
                        messages: {
                            ...s.messages,
                            [conversationId]: (s.messages[conversationId] || []).map((m) =>
                                m._id === tempId
                                    ? { ...m, _pending: false, _failed: true, uploadedAudioURL: retainedUploadURL }
                                    : m
                            ),
                        },
                    }));
                    toast.error(error.response?.data?.message || i18n.t("chatWindow.audioSendFailed"));
                    get()._syncConversationLastMessage(conversationId);
                } finally {
                    set((s) => ({ sending: { ...s.sending, [conversationId]: false } }));
                }
            },
        }),
        {
            name: "chat-storage",
            partialize: (state) => ({ conversations: state.conversations }),
        }
    )
);