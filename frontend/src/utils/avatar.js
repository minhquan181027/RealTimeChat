const GOOGLE_AVATAR_HOST = "lh3.googleusercontent.com";

export const resolveAvatarUrl = (url) => {
    if (!url) return url;

    try {
        const parsed = new URL(url);
        if (parsed.protocol !== "https:" || parsed.hostname !== GOOGLE_AVATAR_HOST) {
            return url;
        }
    } catch {
        return url;
    }

    const apiBaseUrl = (import.meta.env.VITE_API_URL || "/api").replace(/\/+$/, "");
    return `${apiBaseUrl}/user/avatar?url=${encodeURIComponent(url)}`;
};
