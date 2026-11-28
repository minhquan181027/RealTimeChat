import mongoose from "mongoose";

const caroRoomSchema = new mongoose.Schema(
    {
        hostId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        inviteeId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        conversationId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Conversation",
            default: null,
        },
        inviteMessageId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Message",
            default: null,
        },
        roomCode: {
            type: String,
            required: true,
            immutable: true,
        },
        status: {
            type: String,
            enum: ["waiting", "invited", "playing", "finished", "declined", "cancelled", "expired"],
            default: "waiting",
        },
        board: {
            type: [String],
            default: () => Array(225).fill(null),
        },
        turn: {
            type: String,
            enum: ["X", "O"],
            default: "X",
        },
        winnerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        isDraw: {
            type: Boolean,
            default: false,
        },
        moveCount: {
            type: Number,
            default: 0,
        },
        expiresAt: {
            type: Date,
            default: null,
        },
        inviteExpiresAt: {
            type: Date,
            default: null,
        },
        startsAt: {
            type: Date,
            default: null,
        },
        finishedAt: {
            type: Date,
            default: null,
        },
    },
    { timestamps: true }
);

caroRoomSchema.index({ hostId: 1, status: 1 });
caroRoomSchema.index({ inviteeId: 1, status: 1 });
caroRoomSchema.index({ roomCode: 1 }, { unique: true, sparse: true });
caroRoomSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const CaroRoom = mongoose.model("CaroRoom", caroRoomSchema);

export default CaroRoom;
