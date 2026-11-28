import api from "@/lib/axios";

export const gameService = {
    createCaroRoom: async () => {
        const response = await api.post("/game/caro/rooms");
        return response.data;
    },

    joinCaroRoomByCode: async (roomCode) => {
        const response = await api.post("/game/caro/rooms/join-by-code", { roomCode });
        return response.data;
    },

    inviteFriendToCaroRoom: async (roomId, friendId) => {
        const response = await api.post(`/game/caro/rooms/${roomId}/invites`, { friendId });
        return response.data;
    },

    createCaroInvite: async (friendId) => {
        const response = await api.post("/game/caro/invites", { friendId });
        return response.data;
    },

    respondToCaroInvite: async (roomId, response) => {
        const result = await api.post(`/game/caro/invites/${roomId}/respond`, { response });
        return result.data;
    },

    getCaroRoom: async (roomId) => {
        const response = await api.get(`/game/caro/rooms/${roomId}`);
        return response.data;
    },

    leaveCaroRoom: async (roomId) => {
        const response = await api.post(`/game/caro/rooms/${roomId}/leave`);
        return response.data;
    },
};
