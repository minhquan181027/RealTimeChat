import mongoose from "mongoose";
import { CHAT_THEME_IDS } from "../constants/chatThemes.js";

const participantSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    joinAt: { type: Date, default: Date.now },
    status: { type: String, enum: ["accepted", "pending", "declined"], default: "accepted" },
}, { _id: false });

const groupSchema = new mongoose.Schema({
    name: { type: String, trim: true },
    avatarUrl: { type: String, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    deputyAdmin: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { _id: false });

const lastMessageSchema = new mongoose.Schema({
    _id: { type: String },
    content: { type: String, default: null },
    meta: { type: mongoose.Schema.Types.Mixed },
    senderId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    createdAt: { type: Date, default: null },

    type: { type: String, enum: ["text", "image", "audio", "gif", "video", "file", "system"], default: "text" }
}, { _id: false });

const conversationSchema = new mongoose.Schema({
    type: { type: String, enum: ["direct", "group"], required: true },
    themeId: { type: String, enum: CHAT_THEME_IDS, default: "default" },
    participants: { type: [participantSchema], required: true },
    group: { type: groupSchema },
    lastMessageAt: { type: Date },
    seenBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    lastMessage: { type: lastMessageSchema, default: null },
    unreadCounts: { type: Map, of: Number, default: {} }
}, { timestamps: true });

conversationSchema.index({ "participants.userId": 1, lastMessageAt: -1 });

const Conversation = mongoose.model("Conversation", conversationSchema);

export default Conversation;