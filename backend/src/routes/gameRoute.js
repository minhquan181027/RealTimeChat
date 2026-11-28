import express from "express";
import {
    createCaroInvite,
    createCaroRoom,
    getCaroRoom,
    inviteFriendToCaroRoom,
    joinCaroRoomByCode,
    leaveCaroRoom,
    respondToCaroInvite,
} from "../controllers/gameController.js";

const router = express.Router();

router.post("/caro/rooms", createCaroRoom);
router.post("/caro/rooms/join-by-code", joinCaroRoomByCode);
router.post("/caro/rooms/:roomId/invites", inviteFriendToCaroRoom);
router.post("/caro/rooms/:roomId/leave", leaveCaroRoom);
router.post("/caro/invites", createCaroInvite);
router.post("/caro/invites/:roomId/respond", respondToCaroInvite);
router.get("/caro/rooms/:roomId", getCaroRoom);

export default router;
