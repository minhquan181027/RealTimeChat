import express from "express";
import { proxyGoogleAvatar } from "../controllers/userController.js";

const router = express.Router();

router.get("/", proxyGoogleAvatar);

export default router;
