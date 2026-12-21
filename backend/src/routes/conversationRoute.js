import express from 'express'
import {
    createConversation,
    getConversations,
    getMessages, markAsRead,
    acceptConversation,
    declineConversation,
    addMembers,
    leaveGroup,
    removeGroupMember,
    setGroupDeputyAdmin,
    summarizeConversation,
    setConversationTheme
} from '../controllers/conversationController.js'


const router = express.Router();

router.post("/", createConversation);
router.get("/", getConversations);
router.get("/:conversationId/messages", getMessages);
router.put("/:conversationId/read", markAsRead);
router.put("/:conversationId/theme", setConversationTheme);
router.put("/:conversationId/accept", acceptConversation);
router.put("/:conversationId/decline", declineConversation);
router.post("/:conversationId/members", addMembers);
router.delete("/:conversationId/members/:memberId", removeGroupMember);
router.put("/:conversationId/deputy-admin", setGroupDeputyAdmin);
router.post("/:conversationId/leave", leaveGroup);
router.post("/:conversationId/summarize", summarizeConversation);
export default router;